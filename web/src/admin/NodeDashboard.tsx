import { Children, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Empty, Loader } from '@cloudflare/kumo';
import { ArrowRightIcon, CaretDownIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { COL, NODE_VERSION, average, isPercent, type Column, type Point } from '../../../src/shared/node-metrics';
import { api, canEdit, errorMessage, poll } from '../api';
import { timeAgo } from '../components/common';
import { locale, num } from '../format';
import { isFa, t } from '../i18n';
import { Status, type Node } from './NodesSection';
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

const RANGES: [hours: number, label: string][] = [[1, '1 hour'], [6, '6 hours'], [24, '24 hours'], [168, '7 days'], [720, '30 days']];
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
const COLORS = [CALM, FLARE, 'var(--g-steel)', 'var(--g-teal)'];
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
interface Frame { points: Point[]; from: number; to: number; gap: number; at: number | null; /** The reading under the pointer. */ here?: Point; onAt: (minute: number | null) => void }
const W = 1000, H = 100;
const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });

/** A row's drawing with its axes. `stack` puts the series on top of each other. The numbers are in the row itself. */
function Chart({ frame, title, series, format, stack, full }: { frame: Frame; title: string; series: Series[]; format: (n: number) => string; stack?: boolean; full?: boolean }) {
  const { from, to, gap, at, onAt } = frame;
  const size = gap / 3;
  // Over time side by side: columns, like the uptime bars of the status page. Several at once: lines.
  const columns = stack || series.length === 1;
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
  const x = (minute: number) => ((minute - from) / (to - from)) * W;
  // Drawn once per reading: the pointer moves over all rows of the page at a time.
  const drawing = useMemo(() => {
    const y = (v: number) => H - (Math.min(v, top) / top) * H;
    const place = (n: number, v: number) => `${x(points[n][0]).toFixed(1)},${y(v).toFixed(2)}`;
    // A stretch without readings stays empty instead of being joined.
    const runs: [number, number][] = [];
    points.forEach((p, n) => { if (n && p[0] - points[n - 1][0] <= gap) runs[runs.length - 1][1] = n; else runs.push([n, n]); });
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const line = (i: number) => runs.map(([a, b]) => 'M' + range(a, b).map((n) => place(n, rows[n][i])).join('L')).join('');
    const peak = rows.reduce((best, row, n) => (row[0] > rows[best][0] ? n : best), 0);
    const flat = Math.min(...rows.map((row) => row[0])) === rows[peak][0];
    const column = (n: number, i: number) => { const w = (size / (to - from)) * W, low = stack && i ? rows[n][i - 1] : 0; return `M${(x(points[n][0]) - w * 0.86).toFixed(1)},${y(low).toFixed(2)}V${y(rows[n][i]).toFixed(2)}h${(w * 0.72).toFixed(1)}V${y(low).toFixed(2)}Z`; };
    return <>
      {levels.map((v) => <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="var(--g-grid)" vectorEffect="non-scaling-stroke" />)}
      {columns ? series.map((s, i) => <path key={s.column} d={points.map((_, n) => (!stack && n === peak && !flat ? '' : column(n, i))).join('')} fill={COLORS[i]} opacity={stack ? 0.9 : 0.55} />)
        : series.map((s, i) => <path key={s.column} d={line(i)} fill="none" stroke={COLORS[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
      {!stack && columns && !flat && <path d={column(peak, 0)} fill={FLARE} />}
    </>;
  }, [points, from, to, top]);
  const near = at === null ? -1 : points.reduce((best, p, n) => (Math.abs(p[0] - at) < Math.abs(points[best][0] - at) ? n : best), 0);
  const left = near < 0 ? 0 : (x(points[near][0] - (columns ? size / 2 : 0)) / W) * 100;
  return (
    <figure>
      <div dir="ltr" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 pt-4 text-[13px] text-kumo-subtle">
        <div aria-hidden className="relative h-40 text-end leading-none">
          {/* Out of sight, in the flow: gives the column the width of its longest label. */}
          {levels.map((v) => <bdi key={v} className="invisible block h-0 whitespace-nowrap">{format(v)}</bdi>)}
          {levels.map((v) => <bdi key={'at' + v} className="absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${100 - (v / top) * 100}%` }}>{format(v)}</bdi>)}
        </div>
        <div className="relative h-40 min-w-0 cursor-crosshair touch-pan-y"
          onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); onAt(from + ((e.clientX - box.left) / box.width) * (to - from)); }} onPointerLeave={() => onAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={title} className="size-full overflow-visible">
            {drawing}
          </svg>
          {near >= 0 && <>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-kumo-contrast/60" style={{ left: `${left}%` }} />
            {!columns && series.map((s, i) => <span key={s.column} aria-hidden className="pointer-events-none absolute size-2 -translate-1/2 rounded-full border border-kumo-base" style={{ background: COLORS[i], left: `${left}%`, top: `${100 - (Math.min(rows[near][i], top) / top) * 100}%` }} />)}
          </>}
        </div>
        <span />
        <div aria-hidden className="relative h-6">
          {moments.map((m) => { const at = (x(m) / W) * 100; return at > 3 && at < 97 && <bdi key={m} className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap" style={{ left: `${at}%` }}>{(every >= 1440 ? day : clock).format(m * 60_000)}</bdi>; })}
        </div>
      </div>
    </figure>
  );
}

const level = (value: number, limit: number) => (value >= limit ? RED : value >= limit * 0.8 ? FLARE : CALM);
const CELLS = 72;

/** One number through the whole range as a row of cells, each colored by how close it came to the limit. */
function Strip({ frame, value, limit, top, className }: { frame: Frame; value: (p: Point) => number; limit?: number; top?: number; className: string }) {
  const { points, from, to, at, onAt } = frame;
  const cells = useMemo(() => {
    const list: (number | undefined)[] = Array(CELLS).fill(undefined);
    // An older version of the program does not send every number.
    for (const p of points) { if (value(p) === undefined) continue; const n = Math.min(CELLS - 1, Math.floor(((p[0] - from) / (to - from || 1)) * CELLS)); list[n] = Math.max(list[n] ?? 0, value(p)); }
    // Fewer readings than cells: each one fills the cells since the one before it, unless readings are missing.
    const reach = Math.ceil((frame.gap / (to - from || 1)) * CELLS);
    for (let n = CELLS - 1, next = -1; n >= 0; n--) { if (list[n] !== undefined) next = n; else if (next > 0 && next - n < reach) list[n] = list[next]; }
    return list;
  }, [points, from, to]);
  const drawing = useMemo(() => {
    const highest = top ?? (Math.max(...cells.map((c) => c ?? 0)) || 1);
    const cell = (n: number, height: number) => `M${n * 10 + 1} 100v-${height.toFixed(1)}h8V100Z`;
    const paths: Record<string, string> = { 'var(--g-track)': cells.map((_, n) => cell(n, 100)).join('') };
    cells.forEach((c, n) => { if (c === undefined) return; const color = limit ? level(c, limit) : CALM; paths[color] = (paths[color] ?? '') + cell(n, Math.max(4, Math.min(100, (c / highest) * 100))); });
    return Object.entries(paths).map(([color, d]) => <path key={color} d={d} fill={color} />);
  }, [cells, top, limit]);
  return (
    <span aria-hidden dir="ltr" className={`relative block ${className}`} onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); onAt(from + ((e.clientX - box.left) / box.width) * (to - from)); }} onPointerLeave={() => onAt(null)}>
      <svg viewBox={`0 0 ${CELLS * 10} 100`} preserveAspectRatio="none" className="block size-full">{drawing}</svg>
      {limit && top && <span className="pointer-events-none absolute inset-x-0 border-t border-dashed border-(--g-red)/70" style={{ bottom: `${(limit / top) * 100}%` }} />}
      {at !== null && at >= from && at <= to && <span className="pointer-events-none absolute inset-y-0 w-px bg-(--g-flare)" style={{ left: `${((at - from) / (to - from || 1)) * 100}%` }} />}
    </span>
  );
}

const ROW = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 md:grid-cols-[13rem_minmax(0,1fr)_repeat(3,5.75rem)] xl:grid-cols-[18rem_minmax(0,1fr)_repeat(3,7rem)]';
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** One measurement, or a few that belong together, as rows of the section's table. Opens into the full chart. */
function Metric({ frame, title, series, format, stack, full }: { frame: Frame; title: string; series: Series[]; format: (n: number) => string; stack?: boolean; full?: boolean }) {
  const [open, setOpen] = useState(false);
  const { points, here } = frame;
  const several = series.length > 1;
  const caret = <CaretDownIcon aria-hidden size={12} className={`shrink-0 text-kumo-subtle transition-transform ${open ? 'rotate-180' : ''}`} />;
  const top = full ? 100 : Math.max(...points.flatMap((p) => series.map((s) => p[COL[s.column]] ?? 0))) || 1;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="grid w-full cursor-pointer gap-2.5 border-0 bg-transparent px-5 py-3 text-start text-[15px] transition-colors hover:bg-kumo-fill/40 focus-visible:outline-2 focus-visible:-outline-offset-2">
        {several && <span className="flex items-center gap-2 font-medium">{title}{caret}</span>}
        {series.map((s, i) => {
          const c = COL[s.column], values = points.map((p) => p[c]).filter((v) => v !== undefined);
          const now = here ? here[c] : values.at(-1);
          return (
            <span key={s.column} className={ROW}>
              <span className={`flex items-center gap-2 ${several ? 'text-kumo-subtle' : 'font-medium'}`}>{several && open && <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: COLORS[i] }} />}{several ? s.label : <>{title}{caret}</>}</span>
              <Strip frame={frame} value={(p) => p[c]} top={top} className="h-6 max-md:order-last max-md:col-span-full" />
              <span className="text-end font-medium whitespace-nowrap">{now === undefined ? '–' : format(now)}</span>
              <span className="text-end text-sm whitespace-nowrap text-kumo-subtle max-md:hidden">{format(mean(values))}</span>
              <span className="text-end text-sm whitespace-nowrap text-kumo-subtle max-md:hidden">{format(Math.max(...values))}</span>
              {open && <span className="order-last col-span-full text-[13px] text-kumo-subtle md:hidden">{t('Average')} <bdi>{format(mean(values))}</bdi> · {t('Highest')} <bdi>{format(Math.max(...values))}</bdi></span>}
            </span>
          );
        })}
      </button>
      {open && <div className="px-5 pb-4"><Chart frame={frame} title={title} series={series} format={format} stack={stack} full={full} /></div>}
    </div>
  );
}

function Vital({ frame, column, title, value, limit, note }: { frame: Frame; column: Column; title: string; value: number | undefined; limit: number; note: string }) {
  // Off is 0; the colors then change at 90.
  const red = limit || 90;
  return (
    <div className="grid items-center gap-x-8 gap-y-3 p-5 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div className="flex items-end justify-between gap-3 md:grid md:justify-start md:gap-1">
        <h3 className="text-[15px] font-medium">{title}<span className="block text-sm font-normal text-kumo-subtle">{note}</span></h3>
        <span className="text-4xl leading-tight font-semibold" style={{ color: value !== undefined && value >= red * 0.8 ? level(value, red) : undefined }}>{value === undefined ? '–' : pct(value)}</span>
      </div>
      <Strip frame={frame} value={(p) => p[COL[column]]} limit={red} top={100} className="h-16" />
    </div>
  );
}
const Fact = ({ title, value, note, children }: { title: string; value: string; note: string; children?: ReactNode }) => (
  <div className="grid content-between gap-4 p-5">
    <div className="grid gap-1"><h3 className="text-[15px] font-medium">{title}</h3><span className="text-3xl font-semibold whitespace-nowrap">{value}</span><span className="text-sm text-kumo-subtle">{note}</span></div>
    {children}
  </div>
);

// --- Page ---

const Group = ({ id, title, frame, children }: { id: string; title: string; frame?: Frame; children: ReactNode }) => (Children.toArray(children).length ? (
  <details open id={'node-' + id} className="group/row scroll-mt-28">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded py-1.5 text-lg font-semibold focus-visible:outline-2 [&::-webkit-details-marker]:hidden"><CaretDownIcon size={14} className="transition-transform group-not-open/row:rotate-90" />{title}</summary>
    <div className="mt-2 divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      {frame && (
        <div aria-hidden className={`${ROW} px-5 py-2.5 text-[13px] text-kumo-subtle max-md:hidden`}>
          <span />
          <span dir="ltr" className="flex justify-between">{[frame.from, frame.to].map((m) => <bdi key={m}>{(frame.to - frame.from > 1440 ? day : clock).format(m * 60_000)}</bdi>)}</span>
          <span className="text-end">{frame.here?.length ? <span className="text-(--g-flare)">{clock.format(frame.here[0] * 60_000)}</span> : t('Now')}</span><span className="text-end">{t('Average')}</span><span className="text-end">{t('Highest')}</span>
        </div>
      )}
      {children}
    </div>
  </details>
) : null);
/** A list in a section's table, with its title in the column of the row names. */
const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid gap-x-5 gap-y-3 px-5 py-4 md:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[18rem_minmax(0,1fr)]"><h3 className="text-[15px] font-medium">{title}</h3><div className="grid min-w-0 content-start gap-4">{children}</div></div>
);
/** The first column is the name. */
const Table = ({ head, rows }: { head: string[]; rows: [ReactNode, ...ReactNode[]][] }) => (
  <div dir="ltr" className="max-h-80 overflow-auto" tabIndex={0}>
    <table className="w-full text-[15px]">
      <thead><tr className="text-[13px]">{head.map((h, i) => <th key={h} className={`sticky top-0 bg-kumo-base! pb-2 font-normal whitespace-nowrap text-kumo-subtle! ${i ? 'ps-4 text-right' : 'text-left'}`}>{t(h)}</th>)}</tr></thead>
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
const SECTIONS: [id: string, title: string][] = [['cpu', 'CPU'], ['memory', 'Memory'], ['disk', 'Disk'], ['network', 'Network'], ['programs', 'Services and processes'], ['kernel', 'System kernel'], ['system', 'System']];
const Notice = ({ children }: { children: ReactNode }) => <p role="status" className="mf-panel block! px-4! py-3! text-sm leading-7">{children}</p>;

const Bar = ({ value }: { value: number }) => (
  <span aria-hidden className="block h-2 overflow-hidden rounded-[2px] bg-(--g-track)"><span className="block h-full" style={{ width: `${Math.min(100, value)}%`, background: level(value, 90) }} /></span>
);

export function NodeDashboard({ id, onClose, onEdit, onToken, onRemove }: { id: string; onClose: () => void; onEdit: (n: Node) => void; onToken: (n: Node) => Promise<void>; onRemove: (n: Node) => Promise<void> }) {
  const toast = useToast();
  const page = useRef<HTMLDivElement>(null);
  const [hours, setHours] = useState(6);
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
        const got = await api<{ node: Node; points: Point[] }>(`/api/admin/nodes/${id}?hours=${hours}`);
        if (live) setData({ ...got, hours, now: Math.floor(Date.now() / 60_000) });
      } catch (err) { if (live) toast.error(errorMessage(err)); }
    }, fresh ? 15_000 : 60_000);
    return () => { live = false; stop(); };
  }, [id, hours, toast, fresh]);
  const points = useMemo(() => (data ? thin(data.points.filter((p) => p[0] >= data.now - data.hours * 60), data.hours) : []), [data]);

  if (!data) return <div ref={page} className="grid place-items-center py-24"><Loader /></div>;
  const { node, now } = data;
  const { info, last } = node;
  // The mf-node command came with 0.3.
  const hasCommand = Boolean(info.v) && !/^0\.[12]\./.test(info.v!);
  const closest = at === null || !points.length ? undefined : points.reduce((best, p) => (Math.abs(p[0] - at) < Math.abs(best[0] - at) ? p : best));
  // Between two readings, but not in a stretch without any.
  const here = at === null ? undefined : closest && Math.abs(closest[0] - at) <= width(data.hours) * 3 ? closest : [];
  // A new server's charts begin with its first reading.
  const frame: Frame = { points, from: Math.max(now - data.hours * 60, (points[0]?.[0] ?? 0) - width(data.hours)), to: now, gap: width(data.hours) * 3, at, here, onAt: setAt };
  const s = (column: Column, label: string): Series => ({ column, label: t(label) });
  const chart = (title: string, format: (n: number) => string, series: Series[], stack = false, full = isPercent(COL[series[0].column])) => (
    // Directly here and not inside Metric, so a section with nothing in it is left out.
    points.filter((p) => p[COL[series.at(-1)!.column]] !== undefined).length > 1 && <Metric frame={frame} title={t(title)} format={format} series={series} stack={stack} full={full} />
  );
  /** Not every server has a sensor or uses its swap. */
  const any = (...columns: Column[]) => points.some((p) => columns.some((c) => p[COL[c]] > 0));

  const now_ = (column: Column) => last?.[COL[column]] ?? 0;
  const pick = (column: Column): number | undefined => (here ? here[COL[column]] : now_(column));
  const show = (n: number | undefined, format: (n: number) => string) => (n === undefined || Number.isNaN(n) ? '–' : format(n));
  const facts: [string, ReactNode][] = [
    ['Host name', info.host], ['Operating system', info.os], ['Kernel', info.kernel], ['Processor', info.cpu || info.arch], ['Address', node.address || node.ip], ['Node version', info.v],
    ['Processor speed', now_('speed') ? hertz(now_('speed')) : ''], ['Restart needed for updates', info.restart === undefined ? '' : t(info.restart ? 'Yes' : 'No')],
  ];
  return (
    <div ref={page} className="mf-dash grid gap-5">
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button icon={<ArrowRightIcon className="ltr:-scale-x-100" />} onClick={onClose}>{t('Back to servers')}</Button>
          {canEdit('services') && (
            <div className="flex flex-wrap gap-2">
              <Button icon={<PencilSimpleIcon />} onClick={() => onEdit(node)}>{t('Edit')}</Button>
              <ConfirmButton size="base" variant="secondary" title={t('Make a new command?')} confirmLabel={t('Make command')} onConfirm={() => onToken(node)}
                description={t('The current one stops working. Until you run the new command on the server, its numbers do not arrive.')}>{t('New command')}</ConfirmButton>
              <ConfirmButton size="base" title={t('Remove this server?')} confirmLabel={t('Remove')} onConfirm={() => onRemove(node)} icon={<TrashIcon />} label={t('Remove server')}
                description={t('Its history is deleted and the program on the server stops by itself. This cannot be undone.')}>{t('Remove')}</ConfirmButton>
            </div>
          )}
        </div>
        {/* The name decides the side: English on the left, Persian on the right, and the state across from it. */}
        <div dir="auto" className="flex items-center justify-between gap-4 border-b border-kumo-line pb-5">
          <h1 className="min-w-0 text-3xl leading-snug font-semibold break-words">{node.name}</h1>
          <span dir={isFa ? 'rtl' : 'ltr'} className="shrink-0"><Status node={node} /></span>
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
          <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            <Vital frame={frame} column="cpu" title={t('CPU')} value={pick('cpu')} limit={node.limits[0]} note={info.cores ? (isFa ? `${num(info.cores)} هسته` : `${info.cores} cores`) : ''} />
            <Vital frame={frame} column="mem" title={t('Memory')} value={pick('mem')} limit={node.limits[1]} note={info.mem ? (isFa ? `از ${bytes(info.mem)}` : `of ${bytes(info.mem)}`) : ''} />
            <Vital frame={frame} column="disk" title={t('Fullest disk')} value={pick('disk')} limit={node.limits[2]} note={info.disks?.length ? (isFa ? `${num(info.disks.length)} دیسک` : `${info.disks.length} mounted`) : ''} />
            <div className="grid divide-kumo-line max-md:divide-y md:grid-cols-3 md:divide-x">
              <Fact title={t('Load')} value={show(pick('load1'), plain)} note={t('Last minute')}><Strip frame={frame} value={(p) => p[COL.load1]} className="h-8" /></Fact>
              <Fact title={t('Network')} value={show(here ? here[COL.received] + here[COL.sent] : now_('received') + now_('sent'), bytes)} note={t('In and out, per second')}><Strip frame={frame} value={(p) => p[COL.received] + p[COL.sent]} className="h-8" /></Fact>
              <Fact title={t('Up for')} value={info.up ? uptime(info.up) : '–'} note={isFa ? `آخرین گزارش ${timeAgo(node.seenAt * 1000)}` : `Last report ${timeAgo(node.seenAt * 1000)}`} />
            </div>
          </div>
        )}

        <div role="group" aria-label={t('Time range')} className="sticky top-14 z-10 flex flex-wrap items-center gap-4 bg-kumo-base/90 py-2 backdrop-blur-md">
          <div className="flex rounded-lg bg-(--g-track) p-1 max-sm:w-full">
          {RANGES.map(([h, label]) => (
            <button key={h} type="button" aria-pressed={hours === h} onClick={() => { setAt(null); setHours(h); }}
              className="h-9 cursor-pointer rounded-md border-0 bg-transparent px-4 text-[15px] whitespace-nowrap text-kumo-subtle transition-colors hover:text-kumo-default focus-visible:outline-2 aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse max-sm:flex-1 max-sm:px-1 max-sm:text-sm">{t(label)}</button>
          ))}
          </div>
          <nav aria-label={t('Sections')} className="ms-auto flex gap-4 text-[15px] max-xl:hidden">
            {SECTIONS.map(([key, title]) => <button key={key} type="button" className="cursor-pointer border-0 bg-transparent p-0 text-kumo-subtle hover:text-kumo-default focus-visible:outline-2" onClick={() => document.getElementById('node-' + key)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{t(title)}</button>)}
          </nav>
        </div>

        <Group id="cpu" frame={frame} title={t('CPU')}>
          {chart('What uses it', pct, [s('user', 'Programs'), s('system', 'System'), s('wait', 'Waiting for disk'), s('steal', 'Taken by the host')], true)}
          {chart('Average and peak of each minute', pct, [s('cpu', 'Average'), s('peak', 'Peak')])}
          {chart('Load', plain, [s('load1', '1 minute'), s('load5', '5 minutes'), s('load15', '15 minutes')])}
          {chart('Time programs waited for a resource', pct, [s('cpuPressure', 'For CPU'), s('memoryPressure', 'For memory'), s('diskPressure', 'For disk')], false, false)}
          {any('temperature') && chart('Processor temperature', degrees, [s('temperature', 'Temperature')], false, true)}
          {any('speed') && chart('Processor speed', hertz, [s('speed', 'Average of the cores')])}
          {info.busy && info.busy.length > 0 && (
            <Block title={t('Cores, last minute')}>
              <ol className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-x-5 gap-y-3 text-[15px]">
                {info.busy.map((v, i) => <li key={i} className="grid gap-1.5"><span className="flex justify-between"><span className="text-kumo-subtle">{num(i + 1)}</span><span>{pct(v)}</span></span><Bar value={v} /></li>)}
              </ol>
            </Block>
          )}
        </Group>
        <Group id="memory" frame={frame} title={t('Memory')}>
          {chart('Used and cache', pct, [s('mem', 'Used'), s('cache', 'Cache, freed when needed')], true)}
          {chart('Promised to programs', pct, [s('committed', 'Of memory and swap')])}
          {chart('Kernel and shared memory', pct, [s('slab', 'Kernel'), s('shared', 'Shared by programs')], false, false)}
          {chart('Waiting to be written to disk', bytes, [s('dirty', 'Unwritten')])}
          {info.swap ? chart('Swap', pct, [s('swap', 'Swap')]) : null}
          {any('swapIn', 'swapOut') && chart('Swap traffic per second', bytes, [s('swapIn', 'From swap'), s('swapOut', 'To swap')])}
          {any('faults') && chart('Pages read from disk per second', plain, [s('faults', 'Pages')])}
          {any('killed') && chart('Programs ended because memory was full', plain, [s('killed', 'Programs')])}
        </Group>
        <Group id="disk" frame={frame} title={t('Disk')}>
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
            <Block title={t('Each disk, last minute')}>
              <Table head={['Name', 'Read', 'Written', 'Operations', 'Delay', 'Busy']} rows={info.io.map(([name, read, written, reads, writes, latency, busy]) => [<Code>{name}</Code>, bytes(read), bytes(written), plain(reads + writes), millis(latency), pct(busy)])} />
            </Block>
          )}
        </Group>
        <Group id="network" frame={frame} title={t('Network')}>
          {chart('Traffic per second', bytes, [s('received', 'Received'), s('sent', 'Sent')])}
          {chart('Packets per second', plain, [s('packetsIn', 'Received'), s('packetsOut', 'Sent')])}
          {chart('Open TCP connections', plain, [s('connections', 'Connections')])}
          {chart('New TCP connections per second', plain, [s('opened', 'New')])}
          {chart('Closed connections still held', plain, [s('waiting', 'TIME_WAIT')])}
          {chart('TCP packets sent again per second', plain, [s('retransmits', 'Packets')])}
          {chart('UDP packets per second', plain, [s('udp', 'Packets')])}
          {chart('Failed and dropped packets, per minute', plain, [s('errors', 'Packets')])}
          {info.cards && info.cards.length > 0 && (
            <Block title={t('Network cards, last minute')}>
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
        </Group>
        <Group id="programs" frame={frame} title={t('Services and processes')}>
          {chart('Number of processes', plain, [s('processes', 'Processes')])}
          {chart('Number of threads', plain, [s('threads', 'Threads')])}
          {chart('Running and waiting processes', plain, [s('running', 'Running or waiting for CPU'), s('blocked', 'Waiting for disk')])}
          {info.units && info.units.length > 0 && (
            <Block title={t('Services and containers, last minute')}>
              <Table head={['Name', 'CPU', 'Memory']} rows={info.units.map(([name, cpu, memory]) => [<Code>{name}</Code>, pct(cpu), bytes(memory)])} />
            </Block>
          )}
          {info.top && info.top.length > 0 && (
            <Block title={t('Largest and busiest, last minute')}>
              <Table head={['Name', 'CPU', 'Memory', 'Threads']} rows={info.top.map(([name, count, cpu, memory, threads]) => [<><Code>{name}</Code>{count > 1 && <span className="text-kumo-subtle"> ×{num(count)}</span>}</>, pct(cpu), bytes(memory), threads ? num(threads) : '–'])} />
            </Block>
          )}
        </Group>
        <Group id="kernel" frame={frame} title={t('System kernel')}>
          {chart('Switches between programs per second', plain, [s('switches', 'Switches')])}
          {chart('Interrupts per second', plain, [s('interrupts', 'Interrupts')])}
          {chart('New processes per second', plain, [s('forks', 'New')])}
          {chart('Open files', plain, [s('files', 'Files')])}
        </Group>
        <Group id="system" title={t('System')}>
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <Block key={label} title={t(label)}><bdi dir="ltr" className="text-[15px] break-words text-kumo-subtle text-left">{value}</bdi></Block>
          ))}
          {hasCommand && (
            <Block title={t('Commands on the server')}>
              <dl className="grid gap-x-12 gap-y-3 text-[15px]">
                {COMMANDS.map(([command, what]) => <div key={command} dir="ltr" className="flex items-center justify-between gap-4"><dt><code dir="ltr" className="rounded-md bg-(--g-track) px-2 py-1 whitespace-nowrap select-all">mf-node {command}</code></dt><dd className="text-right text-kumo-subtle">{t(what)}</dd></div>)}
              </dl>
            </Block>
          )}
        </Group>
      </>}
    </div>
  );
}
