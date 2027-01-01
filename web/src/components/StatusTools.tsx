import { useEffect, useRef, useState } from 'react';
import { BellIcon, BellRingingIcon, CaretDownIcon, RssIcon } from '@phosphor-icons/react';
import { api, poll } from '../api';
import { ms, num, percent, phrases } from '../format';
import type { PublicSettings, Service } from '../types';
import { BarStrip, formatTime, timeAgo } from './common';
import { t } from '../i18n';

interface Bucket { service: string; slot: number; total: number; healthy: number }
export interface History { from: number; width: number; slots: number; rows: Bucket[] }

/** The last bars seen, so a refresh draws them at once instead of empty bars filling in. */
function cachedHistory(days: number): History | undefined {
  try { return JSON.parse(sessionStorage.getItem('mf-uptime-' + days) || 'null') ?? undefined; } catch { return undefined; }
}
function rememberHistory(days: number, h: History) {
  try { sessionStorage.setItem('mf-uptime-' + days, JSON.stringify(h)); } catch { /* storage full or blocked */ }
}

/** The strip at the top and the list below show the same numbers, so they share one request. */
const loading = new Map<number, Promise<History>>();
function loadHistory(days: number): Promise<History> {
  const running = loading.get(days) ?? api<History>('/api/uptime?days=' + days)
    .then((h) => { rememberHistory(days, h); return h; })
    .finally(() => loading.delete(days));
  loading.set(days, running);
  return running;
}

/** Lost only when a refresh really failed; the time since the last one says nothing, as a hidden tab does not refresh. */
export function Connection({ failed, checked }: { failed: boolean; checked?: string | null }) {
  const [, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="flex flex-wrap items-center gap-2 text-xs text-kumo-subtle">
    {failed && <span className="size-2 rounded-full bg-kumo-warning" />}
    {t(failed ? 'Connection lost' : 'Live')} {checked && <>· {t('Last checked')} {timeAgo(new Date(checked))}</>}
  </div>;
}

/** Subscribes this browser to announcement pushes; false where the browser has no Web Push. */
async function subscribeVisitor() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  const reg = await navigator.serviceWorker.register('/push-sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>('/api/push/public-key');
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/api/push/visitors', { method: 'POST', json: { subscription: sub.toJSON() } });
  return true;
}

/** Stops announcement pushes. The browser subscription stays: an admin on this browser may use it too. */
async function unsubscribeVisitor() {
  const sub = await (await navigator.serviceWorker?.getRegistration('/'))?.pushManager.getSubscription();
  if (sub) await api('/api/push/visitors', { method: 'DELETE', json: { endpoint: sub.endpoint } });
}

export function Alerts({ services, hidden = false }: { services: Service[]; hidden?: boolean }) {
  const [enabled, setEnabled] = useState(() => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem('mf-alerts') === 'yes');
  const [error, setError] = useState(false);
  const previous = useRef(new Map<string, Service['lastStatus']>());
  // Browsers that turned alerts on before pushes existed get subscribed quietly.
  useEffect(() => { if (enabled && !hidden) subscribeVisitor().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const before = previous.current;
    previous.current = new Map(services.map(s => [s.id, s.lastStatus]));
    if (!enabled) return;
    for (const s of services) {
      const old = before.get(s.id);
      if (!old || old === s.lastStatus || (s.lastStatus !== 'unhealthy' && !(old === 'unhealthy' && s.lastStatus === 'healthy'))) continue;
      try {
        new Notification(s.name, { body: t(s.lastStatus === 'healthy' ? 'Operational' : 'Down'), tag: 'mf-' + s.id });
      } catch { setError(true); setEnabled(false); }
    }
  }, [services, enabled]);
  async function toggle() {
    try {
      if (!enabled) {
        if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') throw new Error();
        const pushed = await subscribeVisitor().catch(() => false);
        new Notification(t('Alerts enabled'), { body: t(pushed ? 'You will get new announcements even with this page closed.' : 'Keep this page open for alerts.') });
      } else {
        await unsubscribeVisitor().catch(() => {});
      }
      localStorage.setItem('mf-alerts', enabled ? 'no' : 'yes');
      setEnabled(!enabled);
      setError(false);
    } catch { setError(true); }
  }
  if (hidden) return null;
  const Icon = enabled ? BellRingingIcon : BellIcon;
  const seg = 'flex h-8 items-center gap-1.5 px-3 text-sm text-kumo-default transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:-outline-offset-2';
  return <div className="grid justify-items-end gap-1">
    <div className="inline-flex divide-x divide-kumo-line overflow-hidden rounded-lg border border-kumo-line bg-kumo-base rtl:divide-x-reverse">
      <button type="button" className={`${seg} aria-pressed:bg-kumo-fill`} onClick={toggle} aria-pressed={enabled}
        title={t('Get a notification for new announcements and status changes.')}>
        <Icon size={16} className="text-kumo-subtle" />{t(enabled ? t('Disable alerts') : t('Browser alerts'))}
      </button>
      <a className={`${seg} no-underline`} href="/incidents.rss"><RssIcon size={16} className="text-kumo-subtle" />RSS</a>
    </div>
    {error && <span className="text-xs text-kumo-danger" role="status">{t('Browser alerts unavailable')}</span>}
  </div>;
}

export function Identity({ service, settings }: { service: Service; settings: PublicSettings | null }) {
  const item = settings?.serviceAppearance?.[service.id];
  const country = item?.country;
  return <>
    {item?.logo && <img className="size-6 rounded object-contain" alt="" referrerPolicy="no-referrer" src={item.logo} />}
    {country && /^[A-Z]{2}$/.test(country) && <span role="img" aria-label={country} title={country}>
      {String.fromCodePoint(...Array.from(country, c => c.charCodeAt(0) + 127397))}
    </span>}
  </>;
}

// Phones show only the most recent bars; the rest would be too thin to tap.
const MOBILE_BARS = 40;

function Row({ s, history, settings, compact }: { compact: boolean; s: Service; history?: History; settings: PublicSettings | null }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const rows = history?.rows.filter(row => row.service === s.id) || [];
  const total = rows.reduce((n, r) => n + r.total, 0);
  const healthy = rows.reduce((n, r) => n + r.healthy, 0);
  const buckets = new Map(rows.map(r => [r.slot, r]));
  function detail(i: number) {
    if (!history) return '';
    const b = buckets.get(i);
    const start = history.from + i * history.width;
    const range = formatTime(start * 1000) + ' – ' + formatTime((start + history.width) * 1000);
    return range + ' · ' + (b ? percent(100 * b.healthy / b.total) + ' · ' + t('Failed checks') + ' ' + num(b.total - b.healthy) : t('No data'));
  }
  const [statusText] = STATUS_TEXT[s.lastStatus ?? 'pending'] ?? STATUS_TEXT.pending;
  return <div className="mf-row grid min-w-0 gap-2.5 px-4 py-3.5 sm:px-5">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <a href={`/monitoring/${s.id}`} className="group flex min-w-0 items-center gap-2.5 no-underline">
        <span role="img" aria-label={t(statusText)} title={t(statusText)} className={`size-2 shrink-0 rounded-full ${DOT[s.lastStatus ?? 'pending'] ?? DOT.pending}`} />
        <Identity service={s} settings={settings} />
        <span className="truncate text-base font-medium text-kumo-default underline-offset-4 group-hover:underline">{s.name}</span>
      </a>
      <div className="flex shrink-0 items-center gap-3">
        {total > 0 && <span className="font-mono text-xs text-kumo-subtle">{percent(healthy * 100 / total)}</span>}
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${t('Details for')} ${s.name}`}
          className="-my-1.5 -me-1.5 grid size-7 cursor-pointer place-items-center rounded-md text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-current">
          <CaretDownIcon size={13} className={`transition-transform duration-200 ease-out ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </div>
    {history && <BarStrip label={`${t('Uptime')} ${s.name}`} count={history.slots} selected={selected} onSelect={setSelected} text={detail} className="flex h-7 gap-[2px]">
      {Array.from({ length: history.slots }, (_, i) => {
        const b = buckets.get(i) ?? (i === history.slots - 1 ? liveBucket([s]) : undefined);
        return <span key={i}
          className={`mf-bar min-w-0 flex-1 cursor-pointer rounded-[2px] ${barColor(b)} ${i < history.slots - MOBILE_BARS ? 'max-sm:hidden' : ''} ${selected === i ? 'outline-2 outline-offset-1 outline-current' : ''}`}
          title={detail(i)}
          onClick={() => setSelected(i === selected ? null : i)} />;
      })}
    </BarStrip>}
    {selected !== null && history && <p role="status" dir="auto" className="justify-self-start mf-fade font-mono text-xs text-kumo-subtle">{detail(selected)}</p>}
    {open && (
      <dl className="mf-fade flex flex-wrap gap-x-6 gap-y-1 text-xs text-kumo-subtle">
        {!compact && s.latency != null && s.lastStatus === 'healthy' && <div className="flex gap-1.5"><dt>{t('Response')}</dt><dd className="text-kumo-default">{ms(s.latency)}</dd></div>}
        {s.displayUrl && <div className="flex min-w-0 gap-1.5"><dt>{t('Address')}</dt><dd dir="ltr" className="truncate text-kumo-default">{s.displayUrl}</dd></div>}
        <a href={`/monitoring/${s.id}`} className="text-kumo-default no-underline hover:underline">{t('Full history →')}</a>
      </dl>
    )}
  </div>;
}

export const DOT: Record<string, string> = {
  healthy: 'bg-[#0a9c63]',
  unhealthy: 'bg-[#e5000e]',
  maintenance: 'bg-kumo-info',
  pending: 'bg-kumo-line',
};

export const STATUS_TEXT: Record<string, [string, string]> = {
  healthy: ['Operational', ''],
  unhealthy: ['Down', 'text-kumo-danger'],
  maintenance: ['Maintenance', 'text-kumo-info'],
  pending: ['Pending', ''],
};

/** The current quarter-hour can be empty for a few minutes (cached history, no check yet); its bar then shows the live status. */
function liveBucket(list: Service[]): Bucket | undefined {
  const known = list.filter(s => s.lastStatus === 'healthy' || s.lastStatus === 'unhealthy');
  return known.length ? { service: '', slot: 0, total: known.length, healthy: known.filter(s => s.lastStatus === 'healthy').length } : undefined;
}

/** Share of healthy checks in a bar (15 one-minute checks in 24 hours): full, a few failed minutes, partial outage, mostly down. */
function barColor(b?: Bucket) {
  if (!b) return 'bg-kumo-fill';
  const ratio = b.healthy / b.total;
  return ratio === 1 ? 'bg-[#0a9c63]' : ratio >= 0.8 ? 'bg-[#f0b100]' : ratio >= 0.5 ? 'bg-[#ff6a00]' : 'bg-[#e5000e]';
}


export function groupState(list: Service[]): [string, string] {
  const down = list.filter(s => s.lastStatus === 'unhealthy').length;
  if (down) return [down === list.length ? t('Down') : phrases.down(down), 'text-kumo-danger'];
  if (list.some(s => s.lastStatus === 'maintenance')) return [t('Maintenance'), 'text-kumo-info'];
  return [phrases.services(list.length), ''];
}

function spanLabel(seconds: number) {
  const hours = Math.round(seconds / 3600);
  return hours < 48 ? phrases.hoursAgo(hours) : phrases.daysAgo(Math.round(hours / 24));
}

function Group({ subgroup, name, list, history, days, children, nested }: { subgroup: boolean; nested: React.ReactNode; name: string; list: Service[]; history?: History; days: number; children: React.ReactNode }) {
  const key = 'mf-group:' + name;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== 'closed');
  const toggle = () => {
    localStorage.setItem(key, open ? 'closed' : 'open');
    setOpen(!open);
  };
  const [label, tone] = groupState(list);
  const caret = <CaretDownIcon size={subgroup ? 12 : 14} className={`shrink-0 text-kumo-subtle transition-transform duration-200 ease-out ${open ? '' : '-rotate-90'}`} />;
  if (subgroup) return <div>
    <button type="button" onClick={toggle} aria-expanded={open}
      className="flex w-full cursor-pointer items-center justify-between gap-3 bg-kumo-fill/40 px-4 py-2 text-start text-sm font-medium text-kumo-subtle transition-colors hover:bg-kumo-fill/70 focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-5">
      <span className="flex min-w-0 items-center gap-2">{caret}<span className="truncate text-kumo-default">{name}</span><span className="font-normal text-kumo-default opacity-75">{num(list.length)}</span></span>
      {tone && <span className={`shrink-0 font-normal ${tone}`}>{label}</span>}
    </button>
    {open && <div className="divide-y divide-kumo-line border-t border-kumo-line">{children}{nested}</div>}
  </div>;
  return <section className="mf-fade grid gap-2.5">
    <button type="button" onClick={toggle} aria-expanded={open}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md text-start focus-visible:outline-2 focus-visible:outline-offset-4">
      <span className="flex min-w-0 items-center gap-2">
        {caret}
        <span className="truncate text-lg font-medium text-kumo-default">{name}</span>
        <span className="text-sm text-kumo-subtle">{num(list.length)}</span>
      </span>
      {tone && <span className={`shrink-0 text-sm ${tone}`}>{label}</span>}
    </button>
    {open && <>
      <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">{children}{nested}</div>
      {history && (
        <div dir="ltr" className="flex justify-between px-1 text-[11px] text-kumo-subtle">
          <span dir="auto" className="max-sm:hidden">{days === 1 ? phrases.hoursAgo(24) : phrases.daysAgo(days)}</span>
          <span dir="auto" className="sm:hidden">{spanLabel(MOBILE_BARS * history.width)}</span>
          <span dir="auto">{t('Now')}</span>
        </div>
      )}
    </>}
  </section>;
}

/** The page's main figure: every service's checks per quarter-hour over 24 hours, as one strip with the overall uptime. */
export function OverallUptime({ services, children }: { services: Service[]; children: React.ReactNode }) {
  const [history, setHistory] = useState<History | undefined>(() => cachedHistory(1));
  useEffect(() => {
    let active = true;
    const load = () => loadHistory(1).then(h => { if (active) setHistory(h); }).catch(() => {});
    const stop = poll(load, 5 * 60_000);
    return () => { active = false; stop(); };
  }, []);
  const slots = new Map<number, Bucket>();
  let total = 0, healthy = 0;
  for (const r of history?.rows ?? []) {
    const b = slots.get(r.slot) ?? { service: '', slot: r.slot, total: 0, healthy: 0 };
    b.total += r.total; b.healthy += r.healthy; total += r.total; healthy += r.healthy;
    slots.set(r.slot, b);
  }
  return <section className="grid gap-6 rounded-xl border border-kumo-line p-5 sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      {children}
      {total > 0 && <div className="flex w-full flex-row-reverse items-center justify-between gap-4 sm:grid sm:w-auto sm:justify-items-end sm:gap-0.5">
        <span className="text-3xl font-semibold tracking-tight sm:text-4xl">{percent(healthy * 100 / total)}</span>
        <span className="text-xs text-kumo-subtle">{t('Uptime, last 24 hours')}</span>
      </div>}
    </div>
    <div className="grid gap-2">
      <div dir="ltr" role="img" aria-label={t('Uptime, last 24 hours') + (total ? ' · ' + percent(healthy * 100 / total) : '')} className="flex h-10 gap-[3px]">
        {Array.from({ length: history?.slots ?? 96 }, (_, i) => {
          const b = slots.get(i) ?? (history && i === history.slots - 1 ? liveBucket(services) : undefined);
          const start = history ? history.from + i * history.width : 0;
          const label = history ? formatTime(start * 1000) + ' · ' + (b ? percent(100 * b.healthy / b.total) : t('No data')) : '';
          return <span key={i} title={label}
            className={`min-w-0 flex-1 rounded-[2px] ${history ? barColor(b) : 'bg-kumo-fill'} ${i < (history?.slots ?? 96) - MOBILE_BARS ? 'max-sm:hidden' : ''}`} />;
        })}
      </div>
      <div dir="ltr" className="flex justify-between text-[11px] text-kumo-subtle">
        <span dir="auto" className="max-sm:hidden">{phrases.hoursAgo(24)}</span>
        <span dir="auto" className="sm:hidden">{history ? spanLabel(MOBILE_BARS * history.width) : ''}</span>
        <span dir="auto">{t('Now')}</span>
      </div>
    </div>
  </section>;
}

const WALL_BARS = 48;

/** One service's last 24 hours as a strip of bars, brighter towards now; bars with failures keep their full color. */
export function DayBars({ rows, slots = 96, empty, className }: { rows: Bucket[]; slots?: number; empty: string; className: string }) {
  const cells = new Map<number, Bucket>();
  for (const r of rows) {
    const x = Math.floor(r.slot * WALL_BARS / slots);
    const c = cells.get(x);
    cells.set(x, c ? { ...c, total: c.total + r.total, healthy: c.healthy + r.healthy } : r);
  }
  return <div aria-hidden dir="ltr" className={`flex ${className}`}>
    {Array.from({ length: WALL_BARS }, (_, x) => {
      const cell = cells.get(x);
      return <span key={x} className={`min-w-0 flex-1 rounded-[2px] ${cell ? barColor(cell) : empty}`}
        style={{ opacity: cell && cell.healthy < cell.total ? 1 : 0.12 + 0.88 * (x / (WALL_BARS - 1)) ** 2 }} />;
    })}
  </div>;
}

const WALL_ROWS = 'mf-wall-rows';
/** Text that is still loading is blurred like a spoiler and gets sharp in place. */
export const spoiler = (loading: boolean) => `transition-[filter] duration-500 motion-reduce:transition-none ${loading ? 'select-none blur-[6px]' : ''}`;

/** The sign-in page's picture: the real last 24 hours, one row of tall bars per service, brighter towards now. */
export function UptimeWall() {
  const [history, setHistory] = useState<History>();
  const [services, setServices] = useState<Service[]>([]);
  // Everything is drawn at once when both have arrived; until then grey cells and blurred text hold the same shape.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void Promise.allSettled([
      api<History>('/api/uptime?days=1').then(setHistory),
      api<Service[]>('/api/services?summary=1').then(setServices),
    ]).then(() => setReady(true));
  }, []);
  const known = (ready && history?.rows) || [];
  const total = known.reduce((n, r) => n + r.total, 0);
  const healthy = known.reduce((n, r) => n + r.healthy, 0);
  const rows = [...new Set(known.map(r => r.service))].slice(0, 9);
  const down = services.filter(s => s.lastStatus === 'unhealthy').length;
  // The number of rows last seen here, so the grey cells already have the right height.
  const [guess] = useState(() => { try { return Math.min(9, Number(localStorage.getItem(WALL_ROWS)) || 6); } catch { return 6; } });
  useEffect(() => {
    if (rows.length) try { localStorage.setItem(WALL_ROWS, String(rows.length)); } catch { /* storage blocked */ }
  }, [rows.length]);
  return <div className="flex h-full flex-col gap-8 text-white" aria-busy={!ready}>
    <div aria-hidden dir="ltr" className={`flex min-h-0 flex-1 flex-col gap-2 ${ready ? '' : 'animate-pulse motion-reduce:animate-none'}`}>
      {Array.from({ length: rows.length || guess }, (_, y) => <DayBars key={y} rows={known.filter(r => r.service === rows[y])} slots={history?.slots}
        empty={ready ? 'bg-white/10' : 'bg-white/30'} className="min-h-0 flex-1 gap-1 [&>span]:transition-colors [&>span]:duration-500" />)}
    </div>
    {(!ready || services.length > 0) && <div aria-hidden={!ready} className="flex items-end justify-between gap-6">
      <p className="flex items-center gap-3 text-xl font-medium">
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${!ready ? 'bg-white/30' : down ? 'bg-[#ff4d4f]' : 'bg-[#0a9c63]'}`} />
        <span className={spoiler(!ready)}>{ready && down ? phrases.servicesDown(down, services.length) : t(ready && services.every(s => s.lastStatus === 'healthy') ? 'All systems operational' : 'Service status')}</span>
      </p>
      {(!ready || total > 0) && <p className="grid shrink-0 justify-items-end gap-1">
        <span className={`text-xl font-medium ${spoiler(!ready)}`}>{percent(ready ? healthy * 100 / total : 0)}</span>
        <span className="text-xs text-white/60">{t('Uptime, last 24 hours')}</span>
      </p>}
    </div>}
  </div>;
}

const filters = { all: t('All services'), healthy: t('Operational'), unhealthy: t('Down'), maintenance: t('Maintenance'), pending: t('Pending') };

export function ServiceList({ services, settings, compact }: { compact: boolean; services: Service[]; settings: PublicSettings | null }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [days, setDays] = useState(1);
  const [history, setHistory] = useState<History | undefined>(() => cachedHistory(1));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setHistory(cachedHistory(days));
    async function load() {
      try {
        const data = await loadHistory(days);
        if (active) { setHistory(data); setFailed(false); }
      } catch { if (active) setFailed(true); }
    }
    const stop = poll(load, 5 * 60_000);
    return () => { active = false; stop(); };
  }, [days]);
  const groups = new Map<string, Service[]>();
  const children = new Map<string, Set<string>>();
  const totals = new Map<string, Service[]>();
  const named = new Set(services.flatMap(s => s.groupPath ?? [s.groupName]));
  let ungrouped = t('Services');
  for (let i = 1; named.has(ungrouped); i++) {
    ungrouped = i === 1 ? t('Ungrouped') : t('Ungrouped') + ' ' + num(i);
  }
  for (const s of services) {
    if (filter !== 'all' && (s.lastStatus || 'pending') !== filter) continue;
    const group = s.groupName || ungrouped;
    const path = s.groupPath?.length ? s.groupPath : [group];
    if (![s.name, ...path, s.displayUrl].join(' ').toLowerCase().includes(search.trim().toLowerCase())) continue;
    let parent = '';
    for (const name of path) {
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(name);
      if (!totals.has(name)) totals.set(name, []);
      totals.get(name)!.push(s);
      parent = name;
    }
    groups.set(group, [...(groups.get(group) || []), s]);
  }
  function renderGroups(parent: string): React.ReactNode {
    const names = children.get(parent);
    if (!names) return null;
    return [...names].map(group => (
      <Group subgroup={!!parent} key={group} name={group} list={totals.get(group)!} history={history} days={days} nested={renderGroups(group)}>
        {groups.get(group)?.map(s => <Row key={s.id + ':' + days} s={s} settings={settings} history={history} compact={compact} />)}
      </Group>
    ));
  }
  return <div className="grid min-w-0 gap-6">
    {compact && <h2 className="text-sm font-medium text-kumo-subtle">{t('Services')}</h2>}
    {!compact && <>
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      {Object.entries(filters).map(([value, label]) => {
        const count = services.filter(s => value === 'all' || (s.lastStatus || 'pending') === value).length;
        if (value === 'pending' && !count && filter !== value) return null;
        return <button key={value} type="button" className="mf-control" aria-pressed={filter === value}
          onClick={() => setFilter(value)}>{label} <b>{num(count)}</b></button>;
      })}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <input type="search" placeholder={t('Search services')} aria-label={t('Search services')}
        className="mf-control min-w-0 flex-1 basis-44" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="flex w-full justify-between gap-1 sm:w-auto">
        {[1, 7, 30].map(d => <button key={d} type="button" className="mf-control" aria-pressed={days === d}
          onClick={() => setDays(d)}>{t(d === 1 ? '24 hours' : d === 7 ? '7 days' : '30 days')}</button>)}
      </div>
    </div>
    </>}
    {failed && <p role="alert">{t('Refresh failed')}</p>}
    {!groups.size && <p>{t('No matching services')}</p>}
    {/* Service names are usually English, so the list keeps left-to-right order in Persian too. */}
    <div dir="ltr" className="grid min-w-0 gap-8">{renderGroups('')}</div>
    {!compact && <div className="flex flex-wrap gap-4 text-xs text-kumo-subtle">
      {['Operational', t('Minor issues'), t('Partial outage'), 'Down', t('No data')].map((label, i) =>
        <span key={label} className="flex items-center gap-1.5"><span className={'size-2.5 rounded-sm ' +
          ['bg-[#0a9c63]','bg-[#f0b100]','bg-[#ff6a00]','bg-[#e5000e]','bg-kumo-fill'][i]} />{t(label)}</span>)}
    </div>}
  </div>;
}
