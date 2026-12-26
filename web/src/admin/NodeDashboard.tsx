import { Children, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Empty, Loader } from '@cloudflare/kumo';
import { PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { COL, NODE_VERSION, average, isPercent, type Column, type Point } from '../../../src/shared/node-metrics';
import { api, canEdit, errorMessage, poll } from '../api';
import { formatTime, timeAgo } from '../components/common';
import { locale, num } from '../format';
import { isFa, t } from '../i18n';
import { Status, type Node } from './NodesSection';
import { ConfirmButton, FormHeader, useToast } from './ui';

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

/** The next round number above, so the axis reads 50, 100 and not 47, 94. */
function ceiling(n: number, base: number) {
  const unit = base ** Math.floor(Math.log(Math.max(n, 1e-9)) / Math.log(base));
  const steps = base === 1024 ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1024] : [1, 2, 5, 10];
  return unit * steps.find((s) => s * unit >= n)!;
}

const COLORS = ['light-dark(#0f766e, #2dd4bf)', 'light-dark(#c2410c, #fb923c)', 'light-dark(#1d4ed8, #7aa2ff)', 'light-dark(#a21caf, #e07bf0)'];
interface Series { label: string; column: Column }
interface Frame { points: Point[]; from: number; to: number; gap: number; hours: number; at: number | null; onAt: (minute: number | null) => void }
const W = 1000, H = 100;
const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });

/** `stack` puts the series on top of each other. All charts of the page share the moment under the pointer. */
function Chart({ frame, title, series, format, stack, top: fixed }: { frame: Frame; title: string; series: Series[]; format: (n: number) => string; stack?: boolean; top?: number }) {
  const { from, to, gap, hours, at, onAt } = frame;
  // An older version of the program does not send every number.
  const points = useMemo(() => frame.points.filter((p) => series.every((s) => p[COL[s.column]] !== undefined)), [frame.points]);
  const rows = useMemo(() => points.map((p) => {
    let sum = 0;
    return series.map((s) => { const v = p[COL[s.column]]; sum += v; return stack ? sum : v; });
  }), [points]);
  const highest = Math.max(...rows.flat(), 0);
  const top = fixed ?? (highest ? ceiling(highest, format === bytes ? 1024 : 10) : 1);
  const x = (minute: number) => ((minute - from) / (to - from)) * W;
  // Drawn once per reading: the pointer moves over some thirty charts at a time.
  const drawing = useMemo(() => {
    const y = (v: number) => H - (Math.min(v, top) / top) * H;
    const place = (n: number, v: number) => `${x(points[n][0]).toFixed(1)},${y(v).toFixed(2)}`;
    // A stretch without readings stays empty instead of being joined.
    const runs: [number, number][] = [];
    points.forEach((p, n) => { if (n && p[0] - points[n - 1][0] <= gap) runs[runs.length - 1][1] = n; else runs.push([n, n]); });
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const line = (i: number) => runs.map(([a, b]) => 'M' + range(a, b).map((n) => place(n, rows[n][i])).join('L')).join('');
    const area = (i: number) => runs.map(([a, b]) => `M${range(a, b).map((n) => place(n, rows[n][i])).join('L')}L${range(a, b).reverse().map((n) => place(n, stack && i ? rows[n][i - 1] : 0)).join('L')}Z`).join('');
    return <>
      {[0, 0.5, 1].map((n) => <line key={n} x1={0} x2={W} y1={H * n} y2={H * n} className="stroke-kumo-line" vectorEffect="non-scaling-stroke" />)}
      {series.map((s, i) => (stack || series.length === 1) && <path key={s.column} d={area(i)} fill={COLORS[i]} opacity={stack ? 0.35 : 0.12} />)}
      {series.map((s, i) => <path key={s.column} d={line(i)} fill="none" stroke={COLORS[i]} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
    </>;
  }, [points, from, to, top]);
  if (points.length < 2) return null;

  const near = at === null ? -1 : points.reduce((best, p, n) => (Math.abs(p[0] - at) < Math.abs(points[best][0] - at) ? n : best), 0);
  const left = near < 0 ? 0 : (x(points[near][0]) / W) * 100;
  const value = (n: number, s: Series) => format(points[n][COL[s.column]]);
  const ticks = [0, 1, 2, 3].map((i) => from + ((to - from) * i) / 3);
  return (
    <figure className="grid min-w-0 content-start gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 sm:p-5">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <div dir="ltr" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 text-[11px] text-kumo-subtle">
        <div aria-hidden className="flex h-40 min-w-9 flex-col items-end justify-between leading-none">
          {[top, top / 2, 0].map((v) => <bdi key={v} className="whitespace-nowrap">{format(v)}</bdi>)}
        </div>
        <div className="relative h-40 min-w-0 touch-pan-y"
          onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); onAt(from + ((e.clientX - box.left) / box.width) * (to - from)); }} onPointerLeave={() => onAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}: ${series.map((s) => `${s.label} ${value(points.length - 1, s)}`).join('، ')}`} className="size-full overflow-visible">
            {drawing}
          </svg>
          {near >= 0 && <>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-kumo-contrast/50" style={{ left: `${left}%` }} />
            <div dir={isFa ? 'rtl' : 'ltr'} className="pointer-events-none absolute top-1 z-10 grid gap-1 rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-xs whitespace-nowrap text-kumo-default shadow-lg" style={left > 50 ? { right: `calc(${100 - left}% + 10px)` } : { left: `calc(${left}% + 10px)` }}>
              <span className="text-kumo-subtle">{formatTime(points[near][0] * 60_000)}</span>
              {series.map((s, i) => <span key={s.column} className="flex items-center gap-2"><span className="size-2 rounded-[2px]" style={{ background: COLORS[i] }} />{s.label}<span className="ms-auto ps-4 font-medium">{value(near, s)}</span></span>)}
            </div>
          </>}
        </div>
        <span />
        <div aria-hidden className="flex justify-between">{ticks.map((m) => <bdi key={m}>{(hours > 24 ? day : clock).format(m * 60_000)}</bdi>)}</div>
      </div>
      <table className="w-full text-[13px]">
        <thead className="sr-only sm:not-sr-only"><tr className="text-xs text-kumo-subtle"><th className="bg-transparent!" /><th className="bg-transparent! w-24 pb-1 text-end font-normal">{t('Now')}</th><th className="bg-transparent! w-24 pb-1 text-end font-normal">{t('Average')}</th><th className="bg-transparent! w-24 pb-1 text-end font-normal">{t('Highest')}</th></tr></thead>
        <tbody>
          {series.map((s, i) => {
            const values = points.map((p) => p[COL[s.column]]);
            return (
              <tr key={s.column}>
                <th scope="row" className="bg-transparent! py-0.5 text-start font-normal"><span className="inline-flex items-center gap-2"><span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: COLORS[i] }} />{s.label}</span></th>
                {[values.at(-1)!, values.reduce((a, b) => a + b, 0) / values.length, Math.max(...values)].map((v, n) => <td key={n} className={`py-0.5 text-end whitespace-nowrap ${n ? 'text-kumo-subtle max-sm:hidden' : ''}`}>{format(v)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}

// --- Page ---

const Group = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (Children.toArray(children).length ? (
  <section id={'node-' + id} className="grid scroll-mt-32 gap-3"><h2 className="text-base font-semibold">{title}</h2><div className="grid items-stretch gap-4 xl:grid-cols-2 xl:[&>:last-child:nth-child(odd)]:col-span-2">{children}</div></section>
) : null);
const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid min-w-0 content-start gap-4 rounded-xl border border-kumo-line bg-kumo-base p-4 sm:p-5"><h3 className="text-sm font-medium">{title}</h3>{children}</div>
);
/** The first column is the name. */
const Table = ({ head, rows }: { head: string[]; rows: [ReactNode, ...ReactNode[]][] }) => (
  <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5" tabIndex={0}>
    <table className="w-full text-[13px]">
      <thead><tr className="text-xs text-kumo-subtle">{head.map((h, i) => <th key={h} className={`bg-transparent! pb-2 font-normal whitespace-nowrap ${i ? 'ps-4 text-end' : 'text-start'}`}>{t(h)}</th>)}</tr></thead>
      <tbody>
        {rows.map(([name, ...values], n) => (
          <tr key={n} className="border-t border-kumo-line">
            <th scope="row" className="bg-transparent! py-2 text-start font-normal whitespace-nowrap">{name}</th>
            {values.map((v, i) => <td key={i} className="py-2 ps-4 text-end whitespace-nowrap">{v}</td>)}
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
const SECTIONS: [id: string, title: string][] = [['cpu', 'CPU'], ['memory', 'Memory'], ['disk', 'Disk'], ['network', 'Network'], ['programs', 'Services and processes'], ['kernel', 'System kernel'], ['system', 'System']];
const Notice = ({ children }: { children: ReactNode }) => <p role="status" className="rounded-xl border border-kumo-line bg-kumo-base px-5 py-4 text-sm leading-7">{children}</p>;

const Bar = ({ value, hot }: { value: number; hot?: boolean }) => (
  <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-kumo-fill"><span className={`block h-full rounded-full ${hot ? 'bg-kumo-danger' : 'bg-kumo-contrast'}`} style={{ width: `${Math.min(100, value)}%` }} /></span>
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
  const { info, last, hot } = node;
  // A new server's charts begin with its first reading.
  const frame: Frame = { points, from: Math.max(now - data.hours * 60, points[0]?.[0] ?? 0), to: now, gap: width(data.hours) * 3, hours: data.hours, at, onAt: setAt };
  const s = (column: Column, label: string): Series => ({ column, label: t(label) });
  const chart = (title: string, format: (n: number) => string, series: Series[], stack = false, top = isPercent(COL[series[0].column]) ? 100 : undefined) => (
    // Directly here and not inside Chart, so an empty chart takes no place in the grid.
    points.filter((p) => p[COL[series.at(-1)!.column]] !== undefined).length > 1 && <Chart frame={frame} title={t(title)} format={format} series={series} stack={stack} top={top} />
  );
  /** Not every server has a sensor or uses its swap. */
  const any = (...columns: Column[]) => points.some((p) => columns.some((c) => p[COL[c]] > 0));
  const auto = (columns: Column[]) => Math.min(100, ceiling(Math.max(1, ...points.flatMap((p) => columns.map((c) => p[COL[c]] ?? 0))), 10));

  const now_ = (column: Column) => last?.[COL[column]] ?? 0;
  const tiles: [string, string, ReactNode, boolean?][] = !last ? [] : [
    ['CPU', pct(now_('cpu')), info.cores ? (isFa ? `${num(info.cores)} هسته` : `${info.cores} cores`) : '', hot.includes('cpu')],
    ['Memory', pct(now_('mem')), info.mem ? (isFa ? `از ${bytes(info.mem)}` : `of ${bytes(info.mem)}`) : '', hot.includes('mem')],
    ['Fullest disk', pct(now_('disk')), info.disks?.length ? (isFa ? `${num(info.disks.length)} دیسک` : `${info.disks.length} mounted`) : '', hot.includes('disk')],
    ['Load', plain(now_('load1')), t('Last minute')],
    ['Network', bytes(now_('received') + now_('sent')), t('In and out, per second')],
    ['Up for', info.up ? uptime(info.up) : '–', timeAgo(node.seenAt * 1000)],
  ];
  const facts: [string, ReactNode][] = [
    ['Host name', info.host], ['Operating system', info.os], ['Kernel', info.kernel], ['Processor', info.cpu || info.arch], ['Address', node.address || node.ip], ['Node version', info.v],
    ['Processor speed', now_('speed') ? hertz(now_('speed')) : ''], ['Restart needed for updates', info.restart === undefined ? '' : t(info.restart ? 'Yes' : 'No')],
  ];
  return (
    <div ref={page} className="grid gap-8">
      <div className="grid gap-5">
        <FormHeader back={t('Back to servers')} title={node.name} disabled={false} onClose={onClose} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Status node={node} />
          {canEdit('services') && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<PencilSimpleIcon />} onClick={() => onEdit(node)}>{t('Edit')}</Button>
              <ConfirmButton variant="secondary" title={t('Make a new command?')} confirmLabel={t('Make command')} onConfirm={() => onToken(node)}
                description={t('The current one stops working. Until you run the new command on the server, its numbers do not arrive.')}>{t('New command')}</ConfirmButton>
              <ConfirmButton title={t('Remove this server?')} confirmLabel={t('Remove')} onConfirm={() => onRemove(node)} icon={<TrashIcon />} label={t('Remove server')}
                description={t('Its history is deleted and the program on the server stops by itself. This cannot be undone.')}>{t('Remove')}</ConfirmButton>
            </div>
          )}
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
            {t('A newer version of the program shows more numbers. To update, run this on the server:')} <code dir="ltr" className="rounded bg-kumo-fill px-1.5 py-0.5 text-[13px] break-all select-all">curl -fsSL {location.origin}/node.sh | sh</code>
          </Notice>
        )}
      </div>

      {!node.seenAt ? <Empty title={t('Waiting for the server')} description={t('Run the command on the server. If you no longer have it, make a new one.')} /> : <>
        {last && (
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-kumo-line bg-kumo-line md:grid-cols-3 2xl:grid-cols-6">
            {tiles.map(([label, value, note, over]) => (
              <div key={label} className="grid content-start gap-1 bg-kumo-base px-4 py-4 sm:px-5">
                <dt className="text-[13px] text-kumo-subtle">{t(label)}</dt>
                <dd className={`text-xl font-semibold ${over ? 'text-kumo-danger' : ''}`}>{value}</dd>
                <dd className="text-xs text-kumo-subtle">{note}</dd>
              </div>
            ))}
          </dl>
        )}

        <div role="group" aria-label={t('Time range')} className="sticky top-14 z-10 -my-3 flex flex-wrap items-center gap-2 bg-kumo-base/90 py-3 backdrop-blur-md">
          {RANGES.map(([h, label]) => (
            <button key={h} type="button" aria-pressed={hours === h} onClick={() => { setAt(null); setHours(h); }}
              className="h-8 cursor-pointer rounded-lg border border-kumo-line px-3 text-[13px] transition-colors hover:bg-kumo-fill/50 focus-visible:outline-2 aria-pressed:border-kumo-contrast aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse">{t(label)}</button>
          ))}
          <nav aria-label={t('Sections')} className="ms-auto flex gap-4 text-[13px] max-xl:hidden">
            {SECTIONS.map(([key, title]) => <button key={key} type="button" className="cursor-pointer border-0 bg-transparent p-0 text-kumo-subtle hover:text-kumo-default focus-visible:outline-2" onClick={() => document.getElementById('node-' + key)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{t(title)}</button>)}
          </nav>
        </div>

        <Group id="cpu" title={t('CPU')}>
          {chart('What uses it', pct, [s('user', 'Programs'), s('system', 'System'), s('wait', 'Waiting for disk'), s('steal', 'Taken by the host')], true)}
          {chart('Average and peak of each minute', pct, [s('cpu', 'Average'), s('peak', 'Peak')])}
          {chart('Load', plain, [s('load1', '1 minute'), s('load5', '5 minutes'), s('load15', '15 minutes')])}
          {info.busy && info.busy.length > 0 && (
            <Card title={t('Cores, last minute')}>
              <ol className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-x-5 gap-y-3 text-[13px]">
                {info.busy.map((v, i) => <li key={i} className="grid gap-1.5"><span className="flex justify-between"><span className="text-kumo-subtle">{num(i + 1)}</span><span>{pct(v)}</span></span><Bar value={v} hot={v >= 90} /></li>)}
              </ol>
            </Card>
          )}
          {chart('Time programs waited for a resource', pct, [s('cpuPressure', 'For CPU'), s('memoryPressure', 'For memory'), s('diskPressure', 'For disk')], false, auto(['cpuPressure', 'memoryPressure', 'diskPressure']))}
          {any('temperature') && chart('Processor temperature', degrees, [s('temperature', 'Temperature')], false, 100)}
          {any('speed') && chart('Processor speed', hertz, [s('speed', 'Average of the cores')])}
        </Group>
        <Group id="memory" title={t('Memory')}>
          {chart('Used and cache', pct, [s('mem', 'Used'), s('cache', 'Cache, freed when needed')], true)}
          {chart('Promised to programs', pct, [s('committed', 'Of memory and swap')])}
          {chart('Kernel and shared memory', pct, [s('slab', 'Kernel'), s('shared', 'Shared by programs')], false, auto(['slab', 'shared']))}
          {chart('Waiting to be written to disk', bytes, [s('dirty', 'Unwritten')])}
          {info.swap ? chart('Swap', pct, [s('swap', 'Swap')]) : null}
          {any('swapIn', 'swapOut') && chart('Swap traffic per second', bytes, [s('swapIn', 'From swap'), s('swapOut', 'To swap')])}
          {any('faults') && chart('Pages read from disk per second', plain, [s('faults', 'Pages')])}
          {any('killed') && chart('Programs ended because memory was full', plain, [s('killed', 'Programs')])}
        </Group>
        <Group id="disk" title={t('Disk')}>
          {chart('Read and written per second', bytes, [s('read', 'Read'), s('written', 'Written')])}
          {chart('Operations per second', plain, [s('reads', 'Reads'), s('writes', 'Writes')])}
          {chart('Time the disk was busy', pct, [s('busy', 'Busiest disk')])}
          {chart('How long each operation takes', millis, [s('latency', 'Slowest disk')])}
          {chart('Space used', pct, [s('disk', 'Fullest disk')])}
          {info.disks && info.disks.length > 0 && (
            <Card title={t('Disks')}>
              <ul className="grid gap-4 text-[13px]">
                {info.disks.map(([mount, total, used, inodes, kind]) => (
                  <li key={mount} className="grid gap-1.5">
                    <span className="flex justify-between gap-3"><bdi dir="ltr" className="min-w-0 truncate font-mono">{mount}{kind && <span className="text-kumo-subtle"> {kind}</span>}</bdi><span className="shrink-0">{pct(total ? (used / total) * 100 : 0)}</span></span>
                    <Bar value={total ? (used / total) * 100 : 0} />
                    <span className="flex flex-wrap justify-between gap-x-3 text-xs text-kumo-subtle"><span>{isFa ? `${bytes(used)} از ${bytes(total)}` : `${bytes(used)} of ${bytes(total)}`}</span><span>{t('File count limit')}: {pct(inodes)}</span></span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {info.io && info.io.length > 0 && (
            <Card title={t('Each disk, last minute')}>
              <Table head={['Name', 'Read', 'Written', 'Operations', 'Delay', 'Busy']} rows={info.io.map(([name, read, written, reads, writes, latency, busy]) => [<Code>{name}</Code>, bytes(read), bytes(written), plain(reads + writes), millis(latency), pct(busy)])} />
            </Card>
          )}
        </Group>
        <Group id="network" title={t('Network')}>
          {chart('Traffic per second', bytes, [s('received', 'Received'), s('sent', 'Sent')])}
          {chart('Packets per second', plain, [s('packetsIn', 'Received'), s('packetsOut', 'Sent')])}
          {chart('Open TCP connections', plain, [s('connections', 'Connections')])}
          {chart('New TCP connections per second', plain, [s('opened', 'New')])}
          {chart('Closed connections still held', plain, [s('waiting', 'TIME_WAIT')])}
          {chart('TCP packets sent again per second', plain, [s('retransmits', 'Packets')])}
          {chart('UDP packets per second', plain, [s('udp', 'Packets')])}
          {chart('Failed and dropped packets, per minute', plain, [s('errors', 'Packets')])}
          {info.cards && info.cards.length > 0 && (
            <Card title={t('Network cards, last minute')}>
              <Table head={['Name', 'Received', 'Sent', 'Failed', 'Total received', 'Total sent', 'Link speed']}
                rows={info.cards.map(([name, up, speed, received, sent, , , errors, totalIn, totalOut]) => [<Code>{name}</Code>, bytes(received), bytes(sent), plain(errors), bytes(totalIn), bytes(totalOut), !up ? t('Off') : speed ? <bdi dir="ltr">{speed >= 1000 ? `${speed / 1000} Gb/s` : `${speed} Mb/s`}</bdi> : t('On')])} />
            </Card>
          )}
          {info.ports && info.ports.length > 0 && (
            <Card title={t('Ports that programs listen on')}>
              {([[1, 'Reachable from outside, unless a firewall blocks them'], [0, 'Only from the server itself']] as const).map(([open, label]) => {
                const list = info.ports!.filter((p) => p[1] === open);
                return list.length > 0 && (
                  <div key={open} className="grid gap-2">
                    <p className="text-[13px] text-kumo-subtle">{t(label)}</p>
                    <ul dir="ltr" className="flex flex-wrap gap-2 text-[13px] rtl:justify-end">{list.map(([port]) => <li key={port} className="rounded-md border border-kumo-line px-2 py-1 font-mono">{port}{PORTS[port] && <span className="text-kumo-subtle"> {PORTS[port]}</span>}</li>)}</ul>
                  </div>
                );
              })}
            </Card>
          )}
        </Group>
        <Group id="programs" title={t('Services and processes')}>
          {info.units && info.units.length > 0 && (
            <Card title={t('Services and containers, last minute')}>
              <Table head={['Name', 'CPU', 'Memory']} rows={info.units.map(([name, cpu, memory]) => [<Code>{name}</Code>, pct(cpu), bytes(memory)])} />
            </Card>
          )}
          {info.top && info.top.length > 0 && (
            <Card title={t('Largest and busiest, last minute')}>
              <Table head={['Name', 'CPU', 'Memory', 'Threads']} rows={info.top.map(([name, count, cpu, memory, threads]) => [<><Code>{name}</Code>{count > 1 && <span className="text-kumo-subtle"> ×{num(count)}</span>}</>, pct(cpu), bytes(memory), threads ? num(threads) : '–'])} />
            </Card>
          )}
          {chart('Number of processes', plain, [s('processes', 'Processes')])}
          {chart('Number of threads', plain, [s('threads', 'Threads')])}
          {chart('Running and waiting processes', plain, [s('running', 'Running or waiting for CPU'), s('blocked', 'Waiting for disk')])}
        </Group>
        <Group id="kernel" title={t('System kernel')}>
          {chart('Switches between programs per second', plain, [s('switches', 'Switches')])}
          {chart('Interrupts per second', plain, [s('interrupts', 'Interrupts')])}
          {chart('New processes per second', plain, [s('forks', 'New')])}
          {chart('Open files', plain, [s('files', 'Files')])}
        </Group>
        <Group id="system" title={t('System')}>
          <dl className="grid gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 text-[13px] sm:p-5 xl:col-span-2 xl:grid-cols-2 xl:gap-x-12">
            {facts.filter(([, value]) => value).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4"><dt className="shrink-0 text-kumo-subtle">{t(label)}</dt><dd className="min-w-0 break-words text-end"><bdi dir="ltr">{value}</bdi></dd></div>
            ))}
          </dl>
        </Group>
      </>}
    </div>
  );
}
