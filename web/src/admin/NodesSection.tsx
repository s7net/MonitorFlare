import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Empty, Input, Loader } from '@cloudflare/kumo';
import { CopyIcon, HardDrivesIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { api, canEdit, errorMessage, poll } from '../api';
import { formatTime, timeAgo } from '../components/common';
import { locale, num } from '../format';
import { isFa, t } from '../i18n';
import { ConfirmButton, FormFooter, FormHeader, FormRow, PageHeader, useToast } from './ui';

/** [minute, cpu, highest cpu, memory %, swap %, load, bytes in per second, bytes out, disk %] */
type Point = number[];
type Metric = 'cpu' | 'mem' | 'disk';
interface Node {
  id: string; name: string; mode: 'push' | 'pull'; every: 1 | 5; port: number; address: string; ip: string; limits: [number, number, number];
  state: 'new' | 'up' | 'down'; closed: boolean; seenAt: number; hot: Metric[]; last: Point | null;
  info: Partial<{ v: string; host: string; os: string; kernel: string; cpu: string; arch: string; cores: number; up: number; mem: number; swap: number; disks: [string, number, number][] }>;
}

const editable = canEdit('services');
const pct = (n: number) => (isFa ? `${num(Math.round(n))}٪` : `${Math.round(n)}%`);
const UNITS = isFa ? ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['B', 'KB', 'MB', 'GB', 'TB'];
function bytes(n: number) {
  const i = n < 1 ? 0 : Math.min(UNITS.length - 1, Math.floor(Math.log2(n) / 10));
  return `${(n / 1024 ** i).toLocaleString(locale, { maximumFractionDigits: n / 1024 ** i < 10 && i ? 1 : 0 })} ${UNITS[i]}`;
}
const speed = (n: number) => (isFa ? `${bytes(n)} در ثانیه` : `${bytes(n)}/s`);
function uptime(seconds: number) {
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds / 3600);
  return days ? (isFa ? `${num(days)} روز` : `${days} d`) : hours ? (isFa ? `${num(hours)} ساعت` : `${hours} h`) : isFa ? `${num(Math.floor(seconds / 60))} دقیقه` : `${Math.floor(seconds / 60)} min`;
}

function status(n: Node): { label: string; dot: string } {
  if (!n.seenAt) return { label: 'Waiting for the server', dot: 'bg-kumo-line' };
  if (n.state === 'down') return { label: 'Disconnected', dot: 'bg-kumo-danger' };
  if (n.hot.length) return { label: 'Over the limit', dot: 'bg-kumo-warning' };
  if (n.closed) return { label: 'Port closed', dot: 'bg-kumo-warning' };
  return { label: 'Connected', dot: 'bg-[#129578]' };
}

function Status({ node }: { node: Node }) {
  const { label, dot } = status(node);
  return <span className="inline-flex items-center gap-2 text-[13px] whitespace-nowrap"><span aria-hidden className={`size-2 rounded-full ${dot}`} />{t(label)}</span>;
}

function Meter({ label, value, hot }: { label: string; value: number | undefined; hot: boolean }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="text-kumo-subtle">{label}</span>
        <span className="font-medium">{value === undefined ? '–' : pct(value)}</span>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-kumo-fill">
        <div className={`h-full rounded-full ${hot ? 'bg-kumo-danger' : 'bg-kumo-contrast'}`} style={{ width: `${value ?? 0}%` }} />
      </div>
    </div>
  );
}

const METERS: [Metric, string, number][] = [['cpu', 'CPU', 1], ['mem', 'Memory', 3], ['disk', 'Disk', 8]];
const Meters = ({ node }: { node: Node }) => <>{METERS.map(([key, label, i]) => <Meter key={key} label={t(label)} value={node.last?.[i]} hot={node.hot.includes(key)} />)}</>;

function Choice<T extends string | number>({ name, value, options, onChange }: { name: string; value: T; options: [T, string, string][]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2 sm:grid-cols-2">
      {options.map(([key, label, hint]) => (
        <label key={key} className="group grid cursor-pointer content-start gap-1 rounded-lg border border-kumo-line px-3 py-2.5 transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
          <input type="radio" name={name} className="sr-only" checked={value === key} onChange={() => onChange(key)} />
          <span className="text-sm font-medium">{label}</span>
          <span className="text-[13px] text-kumo-subtle group-has-checked:text-inherit group-has-checked:opacity-75">{hint}</span>
        </label>
      ))}
    </div>
  );
}

function NodeForm({ node, onClose, onSaved }: { node: Node | null; onClose: () => void; onSaved: (created?: { id: string; token: string }) => void }) {
  const top = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(node?.name ?? '');
  const [mode, setMode] = useState(node?.mode ?? 'push');
  const [every, setEvery] = useState<1 | 5>(node?.every ?? 5);
  const [port, setPort] = useState(String(node?.port ?? 9797));
  const [address, setAddress] = useState(node?.address ?? '');
  const [limits, setLimits] = useState((node?.limits ?? [90, 90, 90]).map(String));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const json = { name, mode, every, port: Number(port), address, limits: limits.map(Number) };
    try {
      if (node) { await api(`/api/admin/nodes/${node.id}`, { method: 'PUT', json }); onSaved(); }
      else onSaved(await api('/api/admin/nodes', { method: 'POST', json }));
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to servers')} title={node ? t('Edit server') : t('Add server')} disabled={saving} onClose={onClose}
        subtitle={node ? undefined : t('After this you get one command. Run it on the server and the rest is done for you.')} />
      <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        <FormRow title={t('Name')} hint={t('Shown in the panel and in alerts.')}>
          <Input aria-label={t('Name')} required autoFocus={!node} dir="auto" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={isFa ? 'مثلاً سرور اصلی' : 'Main server'} />
        </FormRow>
        <FormRow title={t('Connection')} hint={t('Who starts the connection.')}>
          <Choice name={t('Connection')} value={mode} onChange={setMode} options={[
            ['push', t('The server sends'), t('No open port is needed. Works behind a firewall too. The best choice for most servers.')],
            ['pull', t('MonitorFlare asks'), t('For a server that cannot reach your panel regularly. Needs one open port.')],
          ]} />
          {mode === 'pull' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Input required type="number" min={1024} max={65535} dir="ltr" label={t('Port')} value={port} onChange={(e) => setPort(e.target.value)} description={t('The installer opens it in ufw and firewalld. Open it in your provider’s firewall yourself.')} />
              <Input dir="ltr" maxLength={255} label={t('Server address')} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={node?.ip || '203.0.113.10'} description={t('Leave it empty to use the address the server connects from.')} />
            </div>
          )}
        </FormRow>
        <FormRow title={t('Interval')} hint={t('Readings are taken every 10 seconds either way and none is lost.')}>
          <Choice name={t('Interval')} value={every} onChange={setEvery} options={[
            [5, t('Every 5 minutes'), t('An outage is noticed after about 11 minutes. Lightest on Cloudflare’s free plan.')],
            [1, t('Every minute'), t('An outage is noticed after about 3 minutes. Uses 1,440 of the 100,000 free requests a day.')],
          ]} />
        </FormRow>
        <FormRow title={t('Alert limits')} hint={t('Percent. You are told after three minutes over the limit. 0 turns it off.')}>
          <div className="grid grid-cols-3 gap-4">
            {METERS.map(([key, label], i) => (
              <Input key={key} required type="number" min={0} max={100} dir="ltr" label={t(label)} value={limits[i]} onChange={(e) => setLimits(limits.map((l, j) => (j === i ? e.target.value : l)))} />
            ))}
          </div>
        </FormRow>
      </div>
      <FormFooter error={error} saving={saving} disabled={!name.trim()} onClose={onClose} label={node ? t('Save changes') : t('Create command')} />
    </form>
  );
}

/** The one command, and the server appearing by itself once it was run. */
function Install({ token, node, onClose, onOpen }: { token: string; node?: Node; onClose: () => void; onOpen: () => void }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [since] = useState(() => node?.seenAt ?? 0);
  const command = `curl -fsSL ${location.origin}/node.sh | sh -s -- ${token}`;
  const connected = Boolean(node && node.seenAt > since);
  const copy = () => navigator.clipboard.writeText(command).then(() => setCopied(true), () => toast.error('Could not copy. Select the command and copy it yourself.'));
  return (
    <div className="grid gap-6">
      <FormHeader back={t('Back to servers')} title={t('Run this on the server')} subtitle={node?.name} disabled={false} onClose={onClose} />
      <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
        <div className="grid gap-4 px-5 py-6 sm:px-6">
          <p className="text-sm text-kumo-subtle">{t('Paste it in the server’s terminal. It downloads the program, starts it and keeps it running after a restart. For Linux with systemd.')}</p>
          <pre dir="ltr" tabIndex={0} className="overflow-x-auto rounded-lg border border-white/10 bg-[#0a0a0a] p-4 font-mono text-[13px] leading-6 whitespace-pre-wrap break-all text-white select-all">{command}</pre>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-kumo-subtle">{t('Shown only once. Later you can make a new command.')}</p>
            <Button variant="primary" icon={<CopyIcon />} onClick={copy}>{copied ? t('Copied') : t('Copy command')}</Button>
          </div>
        </div>
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm sm:px-6">
          {connected ? <><span className="inline-flex items-center gap-2 font-medium"><span aria-hidden className="size-2 rounded-full bg-[#129578]" />{t('The server is connected.')}</span><Button onClick={onOpen}>{t('Open server')}</Button></>
            : <span className="inline-flex items-center gap-3 text-kumo-subtle"><Loader size="sm" />{t('Waiting for the server…')}</span>}
        </div>
      </div>
    </div>
  );
}

const RANGES: [hours: number, label: string][] = [[1, 'Last hour'], [6, '6 hours'], [24, '24 hours'], [168, '7 days']];
const STEPS = 240;

/** At most STEPS points: the average of each stretch, the highest for the peak. */
function thin(points: Point[], hours: number): Point[] {
  const width = Math.max(1, Math.ceil((hours * 60) / STEPS));
  const groups = new Map<number, Point[]>();
  for (const p of points) groups.set(Math.floor(p[0] / width), [...(groups.get(Math.floor(p[0] / width)) ?? []), p]);
  return [...groups].map(([key, list]) => [key * width, ...list[0].slice(1).map((_, i) => (i === 1 ? Math.max(...list.map((p) => p[2])) : list.reduce((n, p) => n + p[i + 1], 0) / list.length))]);
}

const W = 600, H = 140;
interface Line { label: string; index: number; color: string }

function Chart({ title, points, from, to, gap, lines, max, format, at, onAt }: {
  title: string; points: Point[]; from: number; to: number; gap: number; lines: Line[]; max?: number; format: (n: number) => string; at: number | null; onAt: (minute: number | null) => void;
}) {
  const top = max ?? Math.max(...points.flatMap((p) => lines.map((l) => p[l.index])), 0.01) * 1.1;
  const x = (m: number) => ((m - from) / (to - from)) * W;
  const y = (v: number) => H - 2 - (Math.min(v, top) / top) * (H - 4);
  const near = at === null ? undefined : points.reduce<Point | undefined>((best, p) => (!best || Math.abs(p[0] - at) < Math.abs(best[0] - at) ? p : best), undefined);
  const shown = near ?? points.at(-1);
  // A stretch without readings stays empty instead of being joined.
  const path = (i: number) => points.map((p, n) => `${n && p[0] - points[n - 1][0] <= gap ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[i]).toFixed(1)}`).join('');
  return (
    <section className="grid min-w-0 gap-4 rounded-xl border border-kumo-line bg-kumo-base p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-medium">{title}</h3>
        <div className="flex flex-wrap gap-x-4 text-[13px]">
          {lines.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5">
              {lines.length > 1 && <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: l.color }} />}
              {lines.length > 1 && <span className="text-kumo-subtle">{l.label}</span>}
              <span className="font-medium">{shown ? format(shown[l.index]) : '–'}</span>
            </span>
          ))}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={title} className="h-32 w-full touch-pan-y"
        onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); onAt(from + ((e.clientX - box.left) / box.width) * (to - from)); }} onPointerLeave={() => onAt(null)}>
        {[0.25, 0.5, 0.75].map((n) => <line key={n} x1={0} x2={W} y1={H * n} y2={H * n} className="stroke-kumo-line" vectorEffect="non-scaling-stroke" strokeDasharray="2 4" />)}
        {lines.map((l) => <path key={l.label} d={path(l.index)} fill="none" stroke={l.color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
        {near && <line x1={x(near[0])} x2={x(near[0])} y1={0} y2={H} stroke="currentColor" opacity={0.4} vectorEffect="non-scaling-stroke" />}
      </svg>
      <div dir="ltr" className="flex justify-between gap-2 text-xs text-kumo-subtle">
        <bdi>{formatTime(from * 60_000)}</bdi>
        {near && <bdi className="font-medium text-kumo-default max-sm:hidden">{formatTime(near[0] * 60_000)}</bdi>}
        <bdi>{formatTime(to * 60_000)}</bdi>
      </div>
    </section>
  );
}

const A = 'light-dark(#0f766e, #2dd4bf)', B = 'light-dark(#c2410c, #fb923c)';

function Details({ id, onClose, onEdit, onToken, onRemove }: { id: string; onClose: () => void; onEdit: (n: Node) => void; onToken: (n: Node) => Promise<void>; onRemove: (n: Node) => Promise<void> }) {
  const toast = useToast();
  const top = useRef<HTMLDivElement>(null);
  const [hours, setHours] = useState(24);
  const [data, setData] = useState<{ node: Node; points: Point[]; hours: number; now: number } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);
  useEffect(() => {
    let live = true;
    const stop = poll(async () => {
      try {
        const got = await api<{ node: Node; points: Point[] }>(`/api/admin/nodes/${id}?hours=${hours}`);
        if (live) setData({ ...got, hours, now: Math.floor(Date.now() / 60_000) });
      } catch (err) { if (live) toast.error(errorMessage(err)); }
    }, 60_000);
    return () => { live = false; stop(); };
  }, [id, hours, toast]);

  const points = useMemo(() => (data ? thin(data.points.filter((p) => p[0] >= data.now - data.hours * 60), data.hours) : []), [data]);
  if (!data) return <div ref={top} className="grid place-items-center py-24"><Loader /></div>;
  const { node, now } = data;
  const { info } = node;
  const width = Math.max(1, Math.ceil((data.hours * 60) / STEPS));
  const chart = { points, from: now - data.hours * 60, to: now, gap: width * 3, at, onAt: setAt };
  const facts: [string, ReactNode][] = [
    ['Host name', <bdi dir="ltr">{info.host}</bdi>], ['Operating system', <bdi dir="ltr">{info.os}</bdi>], ['Kernel', <bdi dir="ltr">{info.kernel}</bdi>],
    ['Processor', <><bdi dir="ltr">{info.cpu || info.arch}</bdi>{info.cores ? ` (${isFa ? `${num(info.cores)} هسته` : `${info.cores} cores`})` : ''}</>],
    ['Memory', info.mem ? bytes(info.mem) : ''], ['Swap', info.swap ? bytes(info.swap) : ''], ['Up for', info.up ? uptime(info.up) : ''],
    ['Address', <bdi dir="ltr">{node.address || node.ip}</bdi>], ['Last report', timeAgo(node.seenAt * 1000)], ['Node version', <bdi dir="ltr">{info.v}</bdi>],
  ];
  return (
    <div ref={top} className="grid gap-6">
      <FormHeader back={t('Back to servers')} title={node.name} disabled={false} onClose={onClose} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Status node={node} />
        {editable && (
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
        <p role="status" className="rounded-xl border border-kumo-line bg-kumo-base px-5 py-4 text-sm">
          {isFa ? <>به پورت <bdi dir="ltr">{node.port}</bdi> سرور نرسیدیم. آن را در فایروال سرور و پنل شرکت هاستینگ باز کنید. تا آن موقع سرور خودش عددها را می‌فرستد.</>
            : <>Port {node.port} of the server could not be reached. Open it in the server’s firewall and in your provider’s panel. Until then the server sends its numbers itself.</>}
        </p>
      )}
      {!node.seenAt ? <Empty title={t('Waiting for the server')} description={t('Run the command on the server. If you no longer have it, make a new one.')} /> : <>
        <div role="group" aria-label={t('Time range')} className="flex flex-wrap gap-2">
          {RANGES.map(([h, label]) => (
            <button key={h} type="button" aria-pressed={hours === h} onClick={() => { setAt(null); setHours(h); }}
              className="h-8 cursor-pointer rounded-lg border border-kumo-line px-3 text-[13px] transition-colors hover:bg-kumo-fill/50 focus-visible:outline-2 aria-pressed:border-kumo-contrast aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse">{t(label)}</button>
          ))}
        </div>
        {points.length < 2 ? <p className="rounded-xl border border-kumo-line bg-kumo-base py-12 text-center text-sm text-kumo-subtle">{t('The charts appear after a few minutes of readings.')}</p> : (
          <div className="grid gap-4 xl:grid-cols-2">
            <Chart {...chart} title={t('CPU')} max={100} format={pct} lines={[{ label: t('Average'), index: 1, color: A }, { label: t('Peak'), index: 2, color: B }]} />
            <Chart {...chart} title={t('Memory')} max={100} format={pct} lines={info.swap ? [{ label: t('Memory'), index: 3, color: A }, { label: t('Swap'), index: 4, color: B }] : [{ label: t('Memory'), index: 3, color: A }]} />
            <Chart {...chart} title={t('Network')} format={speed} lines={[{ label: t('Received'), index: 6, color: A }, { label: t('Sent'), index: 7, color: B }]} />
            <Chart {...chart} title={t('Load')} format={(n) => n.toLocaleString(locale, { maximumFractionDigits: 2 })} lines={[{ label: t('Load'), index: 5, color: A }]} />
          </div>
        )}
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <section className="grid gap-4 rounded-xl border border-kumo-line bg-kumo-base p-5">
            <h3 className="text-sm font-medium">{t('Disks')}</h3>
            {info.disks?.map(([mount, total, used]) => (
              <div key={mount} className="grid gap-1.5 text-[13px]">
                <div className="flex justify-between gap-3"><bdi dir="ltr" className="min-w-0 truncate font-mono">{mount}</bdi>
                  <span className="shrink-0 text-kumo-subtle">{isFa ? `${bytes(used)} از ${bytes(total)}` : `${bytes(used)} of ${bytes(total)}`}</span></div>
                <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-kumo-fill"><div className="h-full rounded-full bg-kumo-contrast" style={{ width: `${total ? Math.min(100, (used / total) * 100) : 0}%` }} /></div>
              </div>
            ))}
          </section>
          <section className="rounded-xl border border-kumo-line bg-kumo-base p-5">
            <dl className="grid gap-3 text-[13px]">
              {facts.filter(([label, value]) => value && !(label === 'Swap' && !info.swap)).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4"><dt className="shrink-0 text-kumo-subtle">{t(label)}</dt><dd className="min-w-0 break-words text-end">{value}</dd></div>
              ))}
            </dl>
          </section>
        </div>
      </>}
    </div>
  );
}

type View = { kind: 'list' } | { kind: 'form'; node: Node | null } | { kind: 'install'; id: string; token: string } | { kind: 'details'; id: string };

export function NodesSection() {
  const toast = useToast();
  const [view, setView] = useState<View>({ kind: 'list' });
  const [data, setData] = useState<{ version: string; nodes: Node[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/nodes')); setError(''); } catch (err) { setError(errorMessage(err)); }
  }, []);
  // Often while someone waits for a new server, once a minute otherwise.
  const waiting = view.kind === 'install';
  useEffect(() => poll(load, waiting ? 5_000 : 60_000), [load, waiting]);
  const list = () => { setView({ kind: 'list' }); void load(); };

  if (view.kind === 'form') {
    return <NodeForm node={view.node} onClose={() => (view.node ? setView({ kind: 'details', id: view.node.id }) : list())}
      onSaved={(created) => {
        if (created) return setView({ kind: 'install', ...created });
        toast.success('Server saved');
        setView({ kind: 'details', id: view.node!.id });
      }} />;
  }
  if (view.kind === 'install') {
    const node = data?.nodes.find((n) => n.id === view.id);
    // Remounts once the server is in the list, so an earlier report does not count as the new connection.
    return <Install key={node ? 'known' : 'new'} token={view.token} node={node} onClose={list} onOpen={() => setView({ kind: 'details', id: view.id })} />;
  }
  if (view.kind === 'details') {
    return <Details id={view.id} onClose={list} onEdit={(node) => setView({ kind: 'form', node })}
      onToken={async (node) => {
        try {
          const { token } = await api<{ token: string }>(`/api/admin/nodes/${node.id}/token`, { method: 'POST' });
          setView({ kind: 'install', id: node.id, token });
        } catch (err) { toast.error(errorMessage(err)); }
      }}
      onRemove={async (node) => {
        try { await api(`/api/admin/nodes/${node.id}`, { method: 'DELETE' }); toast.success('Server removed'); list(); } catch (err) { toast.error(errorMessage(err)); }
      }} />;
  }

  const add = editable && <Button variant="primary" icon={<PlusIcon />} onClick={() => setView({ kind: 'form', node: null })}>{t('Add server')}</Button>;
  return (
    <>
      <PageHeader title={t('Servers')} description={t('CPU, memory, disk and network of your servers, from a small program that runs on them.')} action={data?.nodes.length ? add : undefined} />
      {!data ? (error ? <p role="alert" className="text-sm text-kumo-danger">{t(error)}</p> : <div className="grid place-items-center py-24"><Loader /></div>)
        : !data.nodes.length ? <Empty icon={<HardDrivesIcon size={40} />} title={t('No servers yet')} description={t('Add one, run one command on it, and its numbers show here.')} contents={add || undefined} />
        : (
          <ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            {data.nodes.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => setView({ kind: 'details', id: n.id })}
                  className="grid w-full cursor-pointer items-center gap-x-8 gap-y-4 px-5 py-4 text-start transition-colors hover:bg-kumo-fill/40 focus-visible:outline-2 focus-visible:-outline-offset-2 lg:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1.4fr)]">
                  <span className="grid min-w-0 gap-1">
                    <bdi className="truncate text-start text-sm font-medium">{n.name}</bdi>
                    <span className="truncate text-[13px] text-kumo-subtle">{n.info.os ? <bdi dir="ltr">{n.info.os}</bdi> : t('Not installed yet')}
                      {n.info.v && n.info.v !== data.version && <> · {t('Update available')}</>}</span>
                  </span>
                  <span className="grid gap-1"><Status node={n} />{n.seenAt > 0 && <span className="text-xs text-kumo-subtle">{timeAgo(n.seenAt * 1000)}</span>}</span>
                  <span className="grid grid-cols-3 gap-5"><Meters node={n} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {data?.nodes.some((n) => n.info.v && n.info.v !== data.version) && (
        <p className="mt-4 text-[13px] text-kumo-subtle">{t('To update a server, run this on it:')} <code dir="ltr" className="rounded bg-kumo-fill px-1.5 py-0.5 select-all">curl -fsSL {location.origin}/node.sh | sh</code></p>
      )}
    </>
  );
}
