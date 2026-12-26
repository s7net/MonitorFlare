import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Empty, Loader, Select } from '@cloudflare/kumo';
import { ArrowRightIcon, ArrowsClockwiseIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { COL, LIVE_SECONDS, NODE_VERSION, average, isPercent, type Column, type NodeInfo, type Point } from '../../../src/shared/node-metrics';
import { api, canEdit, errorMessage, poll } from '../api';
import { formatTime, timeAgo } from '../components/common';
import { locale, num } from '../format';
import { isFa, t } from '../i18n';
import { TINT, status, type Node } from './NodesSection';
import { ConfirmButton, useToast } from './ui';

// --- Numbers ---

const decimal = (n: number, digits: number) => n.toLocaleString(locale, { maximumFractionDigits: digits });
export const pct = (n: number) => `${decimal(n, n < 10 ? 1 : 0)}${isFa ? '٪' : '%'}`;
const UNITS = isFa ? ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['B', 'KB', 'MB', 'GB', 'TB'];
function bytes(n: number) {
  const i = n < 1 ? 0 : Math.min(UNITS.length - 1, Math.floor(Math.log2(n) / 10));
  const value = n / 1024 ** i;
  return `${decimal(value, i && value < 10 ? 1 : 0)} ${UNITS[i]}`;
}
const plain = (n: number) => decimal(n, n < 10 ? 2 : 0);
const millis = (n: number) => `${plain(n)} ${isFa ? 'میلی‌ثانیه' : 'ms'}`;
const degrees = (n: number) => `${decimal(n, 0)}°C`;
const hertz = (n: number) => `${decimal(n / 1000, 2)} GHz`;
function uptime(seconds: number) {
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60);
  return days ? (isFa ? `${num(days)} روز` : `${days} days`) : hours ? (isFa ? `${num(hours)} ساعت` : `${hours} h`) : isFa ? `${num(minutes)} دقیقه` : `${minutes} min`;
}

// --- Charts ---

/** 0 is the live view: what arrived since the page was opened, up to the last sixty readings. */
const RANGES: [hours: number, label: string][] = [[0, 'Live'], [1, '1 hour'], [6, '6 hours'], [24, '24 hours'], [168, '7 days'], [720, '30 days']];
const STEPS = 240;
const width = (hours: number) => Math.max(1, Math.ceil((hours * 60) / STEPS));

/** At most STEPS points: one for each stretch. */
function thin(points: Point[], hours: number): Point[] {
  const size = width(hours);
  const groups = new Map<number, Point[]>();
  for (const p of points) {
    const key = Math.floor(p[0] / size);
    const group = groups.get(key);
    if (group) group.push(p); else groups.set(key, [p]);
  }
  return [...groups].map(([key, list]) => average(key * size, list));
}

/** Round steps for an axis of three lines, like 0, 50, 100 and never 0, 23.5, 47. */
function axis(highest: number, base: number): { top: number; step: number } {
  if (!highest) return { top: 1, step: 1 };
  const rough = highest / 2, unit = base ** Math.floor(Math.log(rough) / Math.log(base));
  const steps = base === 1024 ? [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024] : [1, 2, 2.5, 5, 10];
  const step = unit * steps.find((s) => s * unit >= rough * 0.999)!;
  return { step, top: Math.ceil(highest / step - 0.001) * step };
}

const CALM = 'var(--g-calm)', FLARE = 'var(--g-flare)', RED = 'var(--g-red)';
const COLORS = [FLARE, 'var(--g-steel)', 'var(--g-teal)', CALM];
const EVERY = [1, 2, 5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 7200];

/** Round local times, at most about six of them. */
function times(from: number, to: number) {
  const every = EVERY.find((e) => (to - from) / e <= 6) ?? 7200;
  const zone = new Date(to * 60_000).getTimezoneOffset();
  const list = [];
  for (let m = Math.ceil((from - zone) / every) * every + zone; m <= to; m += every) list.push(m);
  return { every, list };
}

interface Series { label: string; column: Column }
interface Frame { points: Point[]; from: number; to: number; gap: number; at: number | null; onAt: (minute: number | null) => void }
const W = 1000, H = 100;
const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });

/** One panel of the grid. `stack` puts the series on top of each other; `detail` adds the averages and peaks. All panels share the moment under the pointer. */
function Chart({ frame, title, series, format, stack, full, detail }: { frame: Frame; title: string; series: Series[]; format: (n: number) => string; stack?: boolean; full?: boolean; detail: boolean }) {
  const { from, to, gap, at, onAt } = frame;
  const [over, setOver] = useState(false);
  // An older version of the program does not send every number.
  const points = useMemo(() => frame.points.filter((p) => series.every((s) => p[COL[s.column]] !== undefined)), [frame.points]);
  const rows = useMemo(() => points.map((p) => {
    let sum = 0;
    return series.map((s) => { const v = p[COL[s.column]]; sum += v; return stack ? sum : v; });
  }), [points]);
  const highest = Math.max(...rows.flat(), 0);
  // `full` is 0 to 100. Otherwise the axis follows the numbers, but not so closely that noise near zero looks like a mountain.
  const { top, step } = full ? { top: 100, step: 50 } : axis(highest && Math.max(highest, format === pct ? 2 : format === bytes ? 4 : 0.04), format === bytes ? 1024 : 10);
  const levels = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const { every, list: moments } = times(from, to);
  const x = (minute: number) => ((minute - from) / (to - from || 1)) * W;
  // Drawn once per reading: the pointer moves over all panels at a time.
  const drawing = useMemo(() => {
    const y = (v: number) => H - (Math.min(v, top) / top) * H;
    // A stretch without readings stays empty instead of being joined.
    const runs: number[][] = [];
    points.forEach((p, n) => { if (n && p[0] - points[n - 1][0] <= gap) runs[runs.length - 1].push(n); else runs.push([n]); });
    const along = (run: number[], v: (n: number) => number) => run.map((n) => `${x(points[n][0]).toFixed(1)},${y(v(n)).toFixed(2)}`).join('L');
    return <>
      {levels.map((v) => <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="var(--g-grid)" vectorEffect="non-scaling-stroke" />)}
      {series.map((s, i) => <path key={'area' + s.column} fill={COLORS[i]} opacity={stack ? 0.3 : series.length > 1 ? 0.07 : 0.14}
        d={runs.map((run) => `M${along(run, (n) => rows[n][i])}L${along([...run].reverse(), (n) => (stack && i ? rows[n][i - 1] : 0))}Z`).join('')} />)}
      {series.map((s, i) => <path key={s.column} fill="none" stroke={COLORS[i]} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
        d={runs.map((run) => `M${along(run.length > 1 ? run : [run[0], run[0]], (n) => rows[n][i])}`).join('')} />)}
    </>;
  }, [points, from, to, top]);

  const near = at === null || !points.length ? -1 : points.reduce((best, p, n) => (Math.abs(p[0] - at) < Math.abs(points[best][0] - at) ? n : best), 0);
  const left = near < 0 ? 0 : (x(points[near][0]) / W) * 100;
  const swatch = (i: number) => <span aria-hidden className="h-1 w-3.5 shrink-0 rounded-full" style={{ background: COLORS[i] }} />;
  const values = (s: Series) => points.map((p) => p[COL[s.column]]);
  return (
    <figure className="mf-panel">
      <figcaption className="text-[15px] font-medium">{title}</figcaption>
      <div dir="ltr" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 pt-3 text-[13px] text-kumo-subtle">
        <div aria-hidden className="relative h-40 text-end leading-none">
          {/* Out of sight, in the flow: gives the column the width of its longest label. */}
          {levels.map((v) => <bdi key={v} className="invisible block h-0 whitespace-nowrap">{format(v)}</bdi>)}
          {levels.map((v) => <bdi key={'at' + v} className="absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${100 - (v / top) * 100}%` }}>{format(v)}</bdi>)}
        </div>
        <div className="relative h-40 min-w-0 cursor-crosshair touch-pan-y" onPointerLeave={() => { setOver(false); onAt(null); }}
          onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); setOver(true); onAt(from + ((e.clientX - box.left) / box.width) * (to - from)); }}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={title} className="size-full overflow-visible">{drawing}</svg>
          {near >= 0 && <>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-kumo-contrast/50" style={{ left: `${left}%` }} />
            {series.map((s, i) => <span key={s.column} aria-hidden className="pointer-events-none absolute size-2 -translate-1/2 rounded-full border border-kumo-base" style={{ background: COLORS[i], left: `${left}%`, top: `${100 - (Math.min(rows[near][i], top) / top) * 100}%` }} />)}
            {over && (
              <div dir={isFa ? 'rtl' : 'ltr'} className="pointer-events-none absolute top-1 z-10 grid gap-1 rounded-lg border border-kumo-line bg-(--g-tip) px-2.5 py-2 text-sm whitespace-nowrap text-kumo-default shadow-lg" style={left > 50 ? { right: `calc(${100 - left}% + 10px)` } : { left: `calc(${left}% + 10px)` }}>
                <span className="text-kumo-subtle">{formatTime(points[near][0] * 60_000)}</span>
                {series.map((s, i) => <span key={s.column} className="flex items-center gap-2">{swatch(i)}{s.label}<span className="ms-auto ps-4 font-medium">{format(points[near][COL[s.column]])}</span></span>)}
              </div>
            )}
          </>}
        </div>
        <span />
        <div aria-hidden className="relative h-6">
          {moments.map((m) => { const at = (x(m) / W) * 100; return at > 3 && at < 97 && <bdi key={m} className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap" style={{ left: `${at}%` }}>{(every >= 1440 ? day : clock).format(m * 60_000)}</bdi>; })}
        </div>
      </div>
      {points.length > 0 && (detail ? (
        <table className="w-full table-fixed text-sm">
          <thead><tr>{['', 'Now', 'Average', 'Highest'].map((h, i) => <th key={h} className={`bg-transparent! pb-1 text-[13px]! font-normal text-kumo-subtle! ${i ? 'text-end' : 'w-2/5'}`}>{h && t(h)}</th>)}</tr></thead>
          <tbody>{series.map((s, i) => { const v = values(s); return (
            <tr key={s.column}><th scope="row" className="bg-transparent! py-0.5 text-start text-sm! font-normal"><span className="flex items-center gap-2">{swatch(i)}<span className="min-w-0 truncate" title={s.label}>{s.label}</span></span></th>
              <td className="py-0.5 text-end font-medium">{format(v.at(-1)!)}</td>
              {[v.reduce((a, b) => a + b, 0) / v.length, Math.max(...v)].map((n, k) => <td key={k} className="py-0.5 text-end text-kumo-subtle">{format(n)}</td>)}</tr>); })}</tbody>
        </table>
      ) : (
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">{series.map((s, i) => <li key={s.column} className="flex items-center gap-2">{swatch(i)}<span className="text-kumo-subtle">{s.label}</span><span className="font-medium">{format(values(s).at(-1)!)}</span></li>)}</ul>
      ))}
    </figure>
  );
}

const level = (value: number, limit: number) => (value >= limit ? RED : value >= limit * 0.8 ? FLARE : CALM);

/** One number at the top of the page, with a bar when it has a limit. */
const Tile = ({ title, value, note, bar, limit }: { title: string; value: string; note: string; bar?: number; limit?: number }) => (
  <div className="grid min-w-0 content-between gap-3 bg-kumo-base p-4">
    <div className="grid gap-1"><h3 className="text-sm text-kumo-subtle">{title}</h3>
      <span className="text-2xl font-semibold whitespace-nowrap" style={{ color: bar !== undefined && bar >= limit! * 0.8 ? level(bar, limit!) : undefined }}>{value}</span></div>
    <div className="grid gap-2">{bar !== undefined && <Bar value={bar} limit={limit} />}<span className="truncate text-[13px] text-kumo-subtle">{note}</span></div>
  </div>
);

// --- Page ---

/** A list among the charts. `wide` takes the whole row of the grid. */
const Block = ({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) => (
  <section className={`mf-panel ${wide ? 'col-span-full' : ''}`}><h3 className="text-[15px] font-medium">{title}</h3><div className="grid min-w-0 content-start gap-4 pt-2">{children}</div></section>
);
/** The first column is the name. */
const Table = ({ head, rows }: { head: string[]; rows: [ReactNode, ...ReactNode[]][] }) => (
  <div dir="ltr" className="overflow-x-auto" tabIndex={0}>
    <table className="w-full text-[15px]">
      <thead><tr className="text-[13px]">{head.map((h, i) => <th key={h} className={`bg-transparent! pb-2 font-normal whitespace-nowrap text-kumo-subtle! ${i ? 'ps-4 text-right' : 'text-left'}`}>{t(h)}</th>)}</tr></thead>
      <tbody>
        {rows.map(([name, ...values], n) => (
          <tr key={n} className="border-t border-kumo-line">
            <th scope="row" className="bg-transparent! py-2 text-left text-[15px]! font-normal whitespace-nowrap">{name}</th>
            {values.map((v, i) => <td key={i} dir={isFa ? 'rtl' : 'ltr'} className="py-2 pl-4 text-right whitespace-nowrap">{v}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
const Code = ({ children }: { children: ReactNode }) => <bdi dir="ltr" className="font-mono">{children}</bdi>;
const PORTS: Record<number, string> = {
  21: 'FTP', 22: 'SSH', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 143: 'IMAP', 443: 'HTTPS', 465: 'SMTPS', 587: 'SMTP', 993: 'IMAPS', 995: 'POP3S', 2375: 'Docker', 3306: 'MySQL',
  5432: 'PostgreSQL', 5672: 'RabbitMQ', 6379: 'Redis', 8080: 'HTTP', 8443: 'HTTPS', 9090: 'Prometheus', 9200: 'Elasticsearch', 11211: 'Memcached', 27017: 'MongoDB',
};
const COMMANDS = [['status', 'Is it running, and its last messages'], ['update', 'Install the newest version'], ['test', 'Check the connection to this panel'], ['logs', 'Follow its messages'], ['restart', 'Start it again'], ['uninstall', 'Remove it from the server']];
const TABS: [id: string, title: string][] = [['overview', 'Overview'], ['cpu', 'CPU'], ['memory', 'Memory'], ['disk', 'Disk'], ['network', 'Network'], ['programs', 'Services and processes'], ['kernel', 'System kernel'], ['system', 'System']];
const Notice = ({ children }: { children: ReactNode }) => <p role="status" className="mf-panel block! px-4! py-3! text-sm leading-7">{children}</p>;

const Bar = ({ value, limit = 90 }: { value: number; limit?: number }) => (
  <span aria-hidden className="block h-1.5 overflow-hidden rounded-[2px] bg-(--g-track)"><span className="block h-full" style={{ width: `${Math.min(100, value)}%`, background: level(value, limit) }} /></span>
);

export function NodeDashboard({ id, onClose, onEdit, onToken, onRemove }: { id: string; onClose: () => void; onEdit: (n: Node) => void; onToken: (n: Node) => Promise<void>; onRemove: (n: Node) => Promise<void> }) {
  const toast = useToast();
  const page = useRef<HTMLDivElement>(null);
  const [hours, setHours] = useState(6);
  const [tab, setTab] = useState('overview');
  const [every, setEvery] = useState(() => LIVE_SECONDS.find((s) => String(s) === localStorage.getItem('mf-node-every')) ?? 1);
  // Raised by the refresh button: both questions are asked again at once.
  const [turn, setTurn] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<{ node: Node; points: Point[]; hours: number; now: number } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => { page.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);
  // Under half an hour of readings: the server is new, or was silent for longer than this range.
  const have = data?.points.length ? data.now - data.points[0][0] : 0;
  const fresh = Boolean(data?.node.seenAt) && have < 30;
  useEffect(() => {
    let live = true;
    const stop = poll(async () => {
      try {
        const got = await api<{ node: Node; points: Point[] }>(`/api/admin/nodes/${id}?hours=${hours || 1}`);
        if (live) setData({ ...got, hours, now: Math.floor(Date.now() / 60_000) });
      } catch (err) {
        if (!live) return;
        toast.error(errorMessage(err));
        // An address of a server that was removed.
        if ((err as { status?: number }).status === 404) onClose();
      } finally { if (live) setRefreshing(false); }
    }, fresh ? 15_000 : 60_000);
    return () => { live = false; stop(); };
  }, [id, hours, toast, fresh, turn]);
  // A reading every few seconds while the page is open and in front, up to the last sixty but never less than five minutes.
  const [live, setLive] = useState<{ info: Partial<NodeInfo>; points: Point[] }>({ info: {}, points: [] });
  const [canLive, setCanLive] = useState(false);
  const span = Math.max(5, every);
  const seen = Boolean(data?.node.seenAt);
  useEffect(() => {
    if (!seen) return;
    let open = true, busy = false;
    const stop = poll(async () => {
      if (busy) return;
      busy = true;
      try {
        const got = await api<{ supported: boolean; at?: number; info?: NodeInfo; point?: Point }>(`/api/admin/nodes/${id}/live?every=${every}`);
        if (!open) return;
        setCanLive(got.supported);
        if (!got.supported) return stop();
        if (!got.at) return;
        const time = got.at / 60;
        setLive((l) => (time <= (l.points.at(-1)?.[0] ?? 0) + 0.005 ? l : { info: got.info!, points: [...l.points.filter((p) => p[0] > time - span), [time, ...got.point!.slice(1)]] }));
      } catch { /* The stored numbers stay, and the next turn tries again. */ } finally { busy = false; }
    }, every * 1000);
    return () => { open = false; stop(); };
  }, [id, seen, every, turn]);
  // Leaving the page, or only its tab, tells the server to stop sending.
  useEffect(() => {
    if (!canLive) return;
    const leave = () => { void fetch(`/api/admin/nodes/${id}/live?every=0`, { keepalive: true }).catch(() => {}); };
    const hidden = () => { if (document.hidden) leave(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); leave(); };
  }, [id, canLive]);
  const points = useMemo(() => (data ? thin(data.points.filter((p) => p[0] >= data.now - data.hours * 60), data.hours) : []), [data]);

  if (!data) return <div ref={page} className="grid place-items-center py-24"><Loader /></div>;
  const { node, now } = data;
  const newest = live.points.at(-1);
  // Numbers of the last seconds, unless the server stopped sending them.
  const isLive = Boolean(newest && Date.now() / 60_000 - newest[0] < Math.max(0.5, every / 24));
  const info = isLive ? { ...node.info, ...live.info } : node.info;
  const last = isLive ? newest! : node.last;
  // The mf-node command came with 0.3.
  const hasCommand = Boolean(info.v) && !/^0\.[12]\./.test(info.v!);
  const watching = hours === 0;
  const shown = watching ? live.points : isLive ? [...points, newest!] : points;
  const to = watching ? newest?.[0] ?? now : Math.max(now, isLive ? newest![0] : 0);
  // A new server's charts, and the live ones, begin with the first reading.
  const frame: Frame = watching ? { points: shown, from: Math.max(to - span, Math.min(shown[0]?.[0] ?? 0, to - 1)), to, gap: Math.max(0.2, every / 12), at, onAt: setAt }
    : { points: shown, from: Math.max(now - data.hours * 60, (points[0]?.[0] ?? 0) - width(data.hours)), to, gap: width(data.hours) * 3, at, onAt: setAt };
  const s = (column: Column, label: string): Series => ({ column, label: t(label) });
  const chart = (title: string, format: (n: number) => string, series: Series[], stack = false, full = isPercent(COL[series[0].column])) => (
    // Directly here and not inside Chart, so an empty chart takes no place in the grid.
    shown.some((p) => p[COL[series.at(-1)!.column]] !== undefined) && <Chart key={title} frame={frame} title={t(title)} format={format} series={series} stack={stack} full={full} detail={tab !== 'overview'} />
  );
  /** Not every server has a sensor or uses its swap. */
  const any = (...columns: Column[]) => shown.some((p) => columns.some((c) => p[COL[c]] > 0));

  const now_ = (column: Column) => last?.[COL[column]] ?? 0;
  const facts: [string, ReactNode][] = [
    ['Host name', info.host], ['Operating system', info.os], ['Kernel', info.kernel], ['Processor', info.cpu || info.arch], ['Address', node.address || node.ip], ['Node version', info.v],
    ['Processor speed', now_('speed') ? hertz(now_('speed')) : ''], ['Restart needed for updates', info.restart === undefined ? '' : t(info.restart ? 'Yes' : 'No')],
  ];
  return (
    <div ref={page} className="mf-dash grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button icon={<ArrowRightIcon className="ltr:-scale-x-100" />} onClick={onClose}>{t('Back to servers')}</Button>
          <div className="flex flex-wrap gap-2">
            {canEdit('services') && <>
              <Button icon={<PencilSimpleIcon />} onClick={() => onEdit(node)}>{t('Edit')}</Button>
              <ConfirmButton size="base" variant="secondary" title={t('Make a new command?')} confirmLabel={t('Make command')} onConfirm={() => onToken(node)}
                description={t('The current one stops working. Until you run the new command on the server, its numbers do not arrive.')}>{t('New command')}</ConfirmButton>
              <ConfirmButton size="base" title={t('Remove this server?')} confirmLabel={t('Remove')} onConfirm={() => onRemove(node)} icon={<TrashIcon />} label={t('Remove server')}
                description={t('Its history is deleted and the program on the server stops by itself. This cannot be undone.')}>{t('Remove')}</ConfirmButton>
            </>}
            <Button shape="square" title={t('Refresh now')} aria-label={t('Refresh now')} onClick={() => { setRefreshing(true); setTurn(turn + 1); }}
              icon={<ArrowsClockwiseIcon className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} />} />
            {canLive && (
              <Select aria-label={t('Time between live numbers')} value={String(every)} items={Object.fromEntries(LIVE_SECONDS.map((s) => [String(s), isFa ? `${num(s)} ثانیه` : `${s} s`]))}
                onValueChange={(v) => { setEvery(Number(v)); setLive({ info: {}, points: [] }); localStorage.setItem('mf-node-every', String(v)); }} />
            )}
          </div>
        </div>
        {/* The name decides the side: English on the left, Persian on the right, and the state across from it. */}
        <div dir="auto" className={`flex items-center justify-between gap-4 rounded-xl border p-4 sm:p-6 ${TINT[status(node).dot] ?? 'border-kumo-line'}`}>
          <div className="grid min-w-0 gap-1">
            <h1 className="text-2xl leading-snug font-semibold break-words sm:text-4xl">{node.name}</h1>
            {isLive && <span className="text-sm text-kumo-subtle"><bdi dir={isFa ? 'rtl' : 'ltr'}>{isFa ? `زنده، هر ${num(every)} ثانیه` : `Live, every ${every} s`}</bdi></span>}
          </div>
          <span dir={isFa ? 'rtl' : 'ltr'} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-kumo-base/70 px-3 text-sm font-semibold whitespace-nowrap sm:h-11 sm:gap-2.5 sm:px-5 sm:text-base">
            <span aria-hidden className={`size-3 rounded-full ${status(node).dot}`} />{t(status(node).label)}
          </span>
        </div>
        {node.closed && node.state !== 'down' && (
          <Notice>
            {isFa ? <>به پورت <bdi dir="ltr">{node.port}</bdi> سرور نرسیدیم. آن را در فایروال سرور و پنل شرکت هاستینگ باز کنید. تا آن موقع سرور خودش عددها را می‌فرستد.</>
              : <>Port {node.port} of the server could not be reached. Open it in the server’s firewall and in your provider’s panel. Until then the server sends its numbers itself.</>}
          </Notice>
        )}
        {fresh && node.state !== 'down' && (
          <Notice>
            <strong className="block font-semibold">{t('This server was just connected, so there is not much data yet')}</strong>
            {last ? (isFa ? `تا حالا ${num(Math.max(1, have))} دقیقه داده جمع شده است. نمودارها کم‌کم پر می‌شوند؛ کمی بعد دوباره سر بزنید.` : `There are ${Math.max(1, have)} minutes of data so far. The charts fill up little by little; come back in a while.`)
              : t('The first numbers arrive within about two minutes and show here by themselves. The charts fill up little by little after that.')}
          </Notice>
        )}
        {info.v && info.v !== NODE_VERSION && (
          <Notice>
            {t('There is a newer version of the program. To update, run this on the server:')} <code dir="ltr" className="rounded bg-kumo-fill px-1.5 py-0.5 text-[13px] break-all select-all">{hasCommand ? 'mf-node update' : `curl -fsSL ${location.origin}/node.sh | sh`}</code>
          </Notice>
        )}
      </div>

      {!node.seenAt ? <Empty title={t('Waiting for the server')} description={t('Run the command on the server. If you no longer have it, make a new one.')} /> : <>
        {last && (
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-kumo-line bg-kumo-line md:grid-cols-3 xl:grid-cols-6">
            {([['cpu', 'CPU', info.cores ? (isFa ? `${num(info.cores)} هسته` : `${info.cores} cores`) : ''], ['mem', 'Memory', info.mem ? (isFa ? `از ${bytes(info.mem)}` : `of ${bytes(info.mem)}`) : ''],
              ['disk', 'Fullest disk', info.disks?.length ? (isFa ? `${num(info.disks.length)} دیسک` : `${info.disks.length} mounted`) : '']] as const)
              // Off is 0; the colors then change at 90.
              .map(([column, title, note], i) => <Tile key={column} title={t(title)} value={pct(now_(column))} note={note} bar={now_(column)} limit={node.limits[i] || 90} />)}
            <Tile title={t('Load')} value={plain(now_('load1'))} note={t('Last minute')} />
            <Tile title={t('Network')} value={bytes(now_('received') + now_('sent'))} note={t('In and out, per second')} />
            <Tile title={t('Up for')} value={info.up ? uptime(info.up) : '–'} note={isFa ? `آخرین گزارش ${timeAgo(node.seenAt * 1000)}` : `Last report ${timeAgo(node.seenAt * 1000)}`} />
          </div>
        )}

        <div className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-kumo-line bg-kumo-base/95 pt-2 backdrop-blur-md">
          <div role="tablist" aria-label={t('Sections')} className="flex min-w-0 gap-5 overflow-x-auto [scrollbar-width:none]">
            {TABS.map(([key, title]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => { setAt(null); setTab(key); }}
                className="-mb-px h-11 shrink-0 cursor-pointer border-0 border-b-2 border-transparent bg-transparent p-0 text-[15px] whitespace-nowrap text-kumo-subtle transition-colors hover:text-kumo-default focus-visible:outline-2 aria-selected:border-(--g-flare) aria-selected:font-medium aria-selected:text-kumo-default">{t(title)}</button>
            ))}
          </div>
          {tab !== 'system' && (
            <div role="group" aria-label={t('Time range')} className="mb-2 flex rounded-lg bg-(--g-track) p-1 max-sm:w-full">
              {RANGES.filter(([h]) => h || canLive).map(([h, label]) => (
                <button key={h} type="button" aria-pressed={hours === h} onClick={() => { setAt(null); setHours(h); }}
                  className="h-8 cursor-pointer rounded-md border-0 bg-transparent px-3 text-sm whitespace-nowrap text-kumo-subtle transition-colors hover:text-kumo-default focus-visible:outline-2 aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse max-sm:flex-1 max-sm:px-0.5 max-sm:text-[13px]">{t(label)}</button>
              ))}
            </div>
          )}
        </div>

        {watching && !shown.length && tab !== 'system' && <p role="status" className="flex items-center gap-3 text-sm text-kumo-subtle"><Loader size="sm" />{t('Asking the server for live numbers. The first ones take up to ten seconds.')}</p>}
        <div role="tabpanel" className="grid grid-cols-[minmax(0,1fr)] gap-4 *:min-w-0 lg:grid-cols-2 min-[110rem]:grid-cols-3">
        {tab === 'overview' && <>
          {chart('CPU', pct, [s('cpu', 'Used')])}
          {chart('Memory', pct, [s('mem', 'Used'), s('cache', 'Cache, freed when needed')], true)}
          {chart('Traffic per second', bytes, [s('received', 'Received'), s('sent', 'Sent')])}
          {chart('Read and written per second', bytes, [s('read', 'Read'), s('written', 'Written')])}
          {chart('Load', plain, [s('load1', '1 minute'), s('load5', '5 minutes'), s('load15', '15 minutes')])}
          {chart('Space used', pct, [s('disk', 'Fullest disk')])}
        </>}
        {tab === 'cpu' && <>
          {chart('What uses it', pct, [s('user', 'Programs'), s('system', 'System'), s('wait', 'Waiting for disk'), s('steal', 'Taken by the host')], true)}
          {chart('Average and peak of each minute', pct, [s('cpu', 'Average'), s('peak', 'Peak')])}
          {chart('Load', plain, [s('load1', '1 minute'), s('load5', '5 minutes'), s('load15', '15 minutes')])}
          {chart('Time programs waited for a resource', pct, [s('cpuPressure', 'For CPU'), s('memoryPressure', 'For memory'), s('diskPressure', 'For disk')], false, false)}
          {any('temperature') && chart('Processor temperature', degrees, [s('temperature', 'Temperature')], false, true)}
          {any('speed') && chart('Processor speed', hertz, [s('speed', 'Average of the cores')])}
          {info.busy && info.busy.length > 0 && (
            <Block title={t('Cores')}>
              <ol className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-x-5 gap-y-3 text-[15px]">
                {info.busy.map((v, i) => <li key={i} className="grid gap-1.5"><span className="flex justify-between"><span className="text-kumo-subtle">{num(i + 1)}</span><span>{pct(v)}</span></span><Bar value={v} /></li>)}
              </ol>
            </Block>
          )}
        </>}
        {tab === 'memory' && <>
          {chart('Used and cache', pct, [s('mem', 'Used'), s('cache', 'Cache, freed when needed')], true)}
          {chart('Promised to programs', pct, [s('committed', 'Of memory and swap')])}
          {chart('Kernel and shared memory', pct, [s('slab', 'Kernel'), s('shared', 'Shared by programs')], false, false)}
          {chart('Waiting to be written to disk', bytes, [s('dirty', 'Unwritten')])}
          {info.swap ? chart('Swap', pct, [s('swap', 'Swap')]) : null}
          {any('swapIn', 'swapOut') && chart('Swap traffic per second', bytes, [s('swapIn', 'From swap'), s('swapOut', 'To swap')])}
          {any('faults') && chart('Pages read from disk per second', plain, [s('faults', 'Pages')])}
          {any('killed') && chart('Programs ended because memory was full', plain, [s('killed', 'Programs')])}
        </>}
        {tab === 'disk' && <>
          {chart('Read and written per second', bytes, [s('read', 'Read'), s('written', 'Written')])}
          {chart('Operations per second', plain, [s('reads', 'Reads'), s('writes', 'Writes')])}
          {chart('Time the disk was busy', pct, [s('busy', 'Busiest disk')])}
          {chart('How long each operation takes', millis, [s('latency', 'Slowest disk')])}
          {chart('Space used', pct, [s('disk', 'Fullest disk')])}
          {info.disks && info.disks.length > 0 && (
            <Block title={t('Disks')}>
              <ul className="grid gap-5 text-[15px]">
                {info.disks.map(([mount, total, used, inodes, kind]) => (
                  <li key={mount} dir="ltr" className="grid gap-1.5">
                    <span className="flex justify-between gap-3"><bdi dir="ltr" className="min-w-0 truncate font-mono">{mount}{kind && <span className="text-kumo-subtle"> {kind}</span>}</bdi><span className="shrink-0">{pct(total ? (used / total) * 100 : 0)}</span></span>
                    <Bar value={total ? (used / total) * 100 : 0} />
                    <span className="flex flex-wrap justify-between gap-x-3 text-[13px] text-kumo-subtle"><span dir={isFa ? 'rtl' : 'ltr'}>{isFa ? `${bytes(used)} از ${bytes(total)}` : `${bytes(used)} of ${bytes(total)}`}</span><span dir={isFa ? 'rtl' : 'ltr'}>{t('File count limit')}: {pct(inodes)}</span></span>
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {info.io && info.io.length > 0 && (
            <Block wide title={t('Each disk')}>
              <Table head={['Name', 'Read', 'Written', 'Operations', 'Delay', 'Busy']} rows={info.io.map(([name, read, written, reads, writes, latency, busy]) => [<Code>{name}</Code>, bytes(read), bytes(written), plain(reads + writes), millis(latency), pct(busy)])} />
            </Block>
          )}
        </>}
        {tab === 'network' && <>
          {chart('Traffic per second', bytes, [s('received', 'Received'), s('sent', 'Sent')])}
          {chart('Packets per second', plain, [s('packetsIn', 'Received'), s('packetsOut', 'Sent')])}
          {chart('Open TCP connections', plain, [s('connections', 'Connections')])}
          {chart('New TCP connections per second', plain, [s('opened', 'New')])}
          {chart('Closed connections still held', plain, [s('waiting', 'TIME_WAIT')])}
          {chart('TCP packets sent again per second', plain, [s('retransmits', 'Packets')])}
          {chart('UDP packets per second', plain, [s('udp', 'Packets')])}
          {chart('Failed and dropped packets, per minute', plain, [s('errors', 'Packets')])}
          {info.cards && info.cards.length > 0 && (
            <Block wide title={t('Network cards')}>
              <Table head={['Name', 'Received', 'Sent', 'Failed', 'Total received', 'Total sent', 'Link speed']}
                rows={info.cards.map(([name, up, speed, received, sent, , , errors, totalIn, totalOut]) => [<Code>{name}</Code>, bytes(received), bytes(sent), plain(errors), bytes(totalIn), bytes(totalOut), !up ? t('Off') : speed ? <bdi dir="ltr">{speed >= 1000 ? `${speed / 1000} Gb/s` : `${speed} Mb/s`}</bdi> : t('On')])} />
            </Block>
          )}
          {info.ports && info.ports.length > 0 && (
            <Block title={t('Ports that programs listen on')}>
              {([[1, 'Reachable from outside, unless a firewall blocks them'], [0, 'Only from the server itself']] as const).map(([open, label]) => {
                const list = info.ports!.filter((p) => p[1] === open);
                return list.length > 0 && (
                  <div key={open} className="grid gap-2">
                    <p className="text-sm text-kumo-subtle">{t(label)}</p>
                    <ul dir="ltr" className="flex flex-wrap gap-2 text-[15px]">{list.map(([port]) => <li key={port} className="rounded-md border border-kumo-line bg-(--g-track) px-2 py-1 font-mono">{port}{PORTS[port] && <span className="text-kumo-subtle"> {PORTS[port]}</span>}</li>)}</ul>
                  </div>
                );
              })}
            </Block>
          )}
        </>}
        {tab === 'programs' && <>
          {chart('Number of processes', plain, [s('processes', 'Processes')])}
          {chart('Number of threads', plain, [s('threads', 'Threads')])}
          {chart('Running and waiting processes', plain, [s('running', 'Running or waiting for CPU'), s('blocked', 'Waiting for disk')])}
          {info.units && info.units.length > 0 && (
            <Block title={t('Services and containers')}>
              <Table head={['Name', 'CPU', 'Memory']} rows={info.units.map(([name, cpu, memory]) => [<Code>{name}</Code>, pct(cpu), bytes(memory)])} />
            </Block>
          )}
          {info.top && info.top.length > 0 && (
            <Block title={t('Largest and busiest')}>
              <Table head={['Name', 'CPU', 'Memory', 'Threads']} rows={info.top.map(([name, count, cpu, memory, threads]) => [<><Code>{name}</Code>{count > 1 && <span className="text-kumo-subtle"> ×{num(count)}</span>}</>, pct(cpu), bytes(memory), threads ? num(threads) : '–'])} />
            </Block>
          )}
        </>}
        {tab === 'kernel' && <>
          {chart('Switches between programs per second', plain, [s('switches', 'Switches')])}
          {chart('Interrupts per second', plain, [s('interrupts', 'Interrupts')])}
          {chart('New processes per second', plain, [s('forks', 'New')])}
          {chart('Open files', plain, [s('files', 'Files')])}
        </>}
        {tab === 'system' && <>
          <Block title={t('Details')}>
            <dl className="divide-y divide-kumo-line text-[15px]">
              {facts.filter(([, value]) => value).map(([label, value]) => <div key={label} className="flex justify-between gap-6 py-2.5 first:pt-0"><dt className="shrink-0 text-kumo-subtle">{t(label)}</dt><dd className="min-w-0 text-end break-words"><bdi dir="ltr">{value}</bdi></dd></div>)}
            </dl>
          </Block>
          {hasCommand && (
            <Block title={t('Commands on the server')}>
              <dl className="grid gap-x-12 gap-y-3 text-[15px]">
                {COMMANDS.map(([command, what]) => <div key={command} dir="ltr" className="flex items-center justify-between gap-4"><dt><code dir="ltr" className="rounded-md bg-(--g-track) px-2 py-1 whitespace-nowrap select-all">mf-node {command}</code></dt><dd className="text-right text-kumo-subtle">{t(what)}</dd></div>)}
              </dl>
            </Block>
          )}
        </>}
        </div>
      </>}
    </div>
  );
}
