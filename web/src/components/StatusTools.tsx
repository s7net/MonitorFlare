import { useEffect, useRef, useState } from 'react';
import { BellIcon, BellRingingIcon, CaretDownIcon, CheckCircleIcon, PlusIcon, RssIcon, WarningCircleIcon, WrenchIcon } from '@phosphor-icons/react';
import { api } from '../api';
import { ms, num, percent } from '../format';
import type { PublicSettings, Service } from '../types';
import { formatTime, timeAgo } from './common';

interface Bucket { service: string; slot: number; total: number; healthy: number }
interface History { from: number; width: number; slots: number; rows: Bucket[] }

export function Connection({ updated, failed }: { updated: Date | null; failed: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const offline = failed || !updated || now - +updated > 45000;
  return <div className="flex flex-wrap items-center gap-2 text-xs text-kumo-subtle">
    {offline && <span className="size-2 rounded-full bg-kumo-warning" />}
    {offline ? 'Connection lost' : 'Live'} {updated && <>· Updated {timeAgo(updated)}</>}
  </div>;
}

export function Alerts({ services, hidden = false }: { services: Service[]; hidden?: boolean }) {
  const [enabled, setEnabled] = useState(() => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem('mf-alerts') === 'yes');
  const [error, setError] = useState(false);
  const previous = useRef(new Map<string, Service['lastStatus']>());
  useEffect(() => {
    const before = previous.current;
    previous.current = new Map(services.map(s => [s.id, s.lastStatus]));
    if (!enabled) return;
    for (const s of services) {
      const old = before.get(s.id);
      if (!old || old === s.lastStatus || (s.lastStatus !== 'unhealthy' && !(old === 'unhealthy' && s.lastStatus === 'healthy'))) continue;
      try {
        new Notification(s.name, { body: s.lastStatus === 'healthy' ? 'Operational' : 'Down', tag: 'mf-' + s.id });
      } catch { setError(true); setEnabled(false); }
    }
  }, [services, enabled]);
  async function toggle() {
    try {
      if (!enabled) {
        if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') throw new Error();
        new Notification('Alerts enabled', { body: 'Keep this page open for alerts.' });
      }
      localStorage.setItem('mf-alerts', enabled ? 'no' : 'yes');
      setEnabled(!enabled);
      setError(false);
    } catch { setError(true); }
  }
  if (hidden) return null;
  const Icon = enabled ? BellRingingIcon : BellIcon;
  return <div className="flex flex-wrap items-center gap-3 text-sm">
    <button type="button" className="mf-control" onClick={toggle} aria-pressed={enabled}>
      <Icon size={16} />{enabled ? 'Disable alerts' : 'Browser alerts'}
    </button>
    <a className="flex items-center gap-1" href="/incidents.rss"><RssIcon />RSS</a>
    <span className="text-xs text-kumo-subtle" role="status">
      {error ? 'Browser alerts unavailable' : 'Keep this page open for alerts.'}
    </span>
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
    return range + ' · ' + (b ? percent(100 * b.healthy / b.total) + ' · Failed checks ' + num(b.total - b.healthy) : 'No data');
  }
  const [statusText, statusTone] = STATUS_TEXT[s.lastStatus ?? 'pending'] ?? STATUS_TEXT.pending;
  return <div className="mf-row grid min-w-0 gap-3 py-4 ps-4 pe-3">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <a href={`/monitoring/${s.id}`} className="group flex min-w-0 items-center gap-2 no-underline">
        <RowIcon status={s.lastStatus} />
        <Identity service={s} settings={settings} />
        <span className="truncate text-[15px] leading-5 transition-colors group-hover:underline underline-offset-4">{s.name}</span>
      </a>
      <div className="flex shrink-0 items-center gap-2">
        <span className={`font-mono text-xs ${statusTone || 'text-kumo-subtle'}`}>{statusText}</span>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Details for ${s.name}`}
          className="-my-2 -me-2 grid size-8 cursor-pointer place-items-center rounded-lg text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-current">
          <PlusIcon size={14} className={`transition-transform duration-300 ease-out ${open ? 'rotate-45' : ''}`} />
        </button>
      </div>
    </div>
    {history && <div dir="ltr" className="flex h-4 gap-[2px]">
      {Array.from({ length: history.slots }, (_, i) => {
        const b = buckets.get(i);
        const label = detail(i);
        return <button type="button" key={i}
          className={`mf-bar min-w-0 flex-1 cursor-pointer rounded-[2px] ${barColor(b)} ${i < history.slots - MOBILE_BARS ? 'max-sm:hidden' : ''} ${selected === i ? 'outline-2 outline-offset-1 outline-current' : ''}`}
          style={{ animationDelay: `${Math.min(i * 8, 500)}ms` }}
          aria-label={label} aria-pressed={selected === i} title={label}
          onClick={() => setSelected(i === selected ? null : i)} />;
      })}
    </div>}
    {selected !== null && history && <p role="status" className="mf-fade font-mono text-xs text-kumo-subtle">{detail(selected)}</p>}
    <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
      <div className="min-h-0 overflow-hidden" aria-hidden={!open}>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 pt-1 font-mono text-xs text-kumo-subtle">
          {total > 0 && <div className="flex gap-1.5"><dt>Uptime</dt><dd className="text-kumo-default">{percent(healthy * 100 / total)}</dd></div>}
          {!compact && s.latency != null && s.lastStatus === 'healthy' && <div className="flex gap-1.5"><dt>Response</dt><dd className="text-kumo-default">{ms(s.latency)}</dd></div>}
          {s.displayUrl && <div className="flex min-w-0 gap-1.5"><dt>Address</dt><dd dir="ltr" className="truncate text-kumo-default">{s.displayUrl}</dd></div>}
          <a href={`/monitoring/${s.id}`} className="text-kumo-default hover:underline">Full history →</a>
        </dl>
      </div>
    </div>
  </div>;
}

const STATUS_TEXT: Record<string, [string, string]> = {
  healthy: ['Operational', ''],
  unhealthy: ['Down', 'text-kumo-danger'],
  maintenance: ['Maintenance', 'text-kumo-info'],
  pending: ['Pending', ''],
};

/** Share of healthy checks in a bar (15 one-minute checks in 24 hours): full, a few failed minutes, partial outage, mostly down. */
function barColor(b?: Bucket) {
  if (!b) return 'bg-kumo-fill';
  const ratio = b.healthy / b.total;
  return ratio === 1 ? 'bg-[#0a9c63]' : ratio >= 0.8 ? 'bg-[#f0b100]' : ratio >= 0.5 ? 'bg-[#ff6a00]' : 'bg-[#e5000e]';
}

function RowIcon({ status }: { status?: Service['lastStatus'] }) {
  if (status === 'unhealthy') return <WarningCircleIcon size={15} weight="fill" className="shrink-0 text-[#e5000e]" />;
  if (status === 'maintenance') return <WrenchIcon size={15} className="shrink-0 text-kumo-info" />;
  return <CheckCircleIcon size={15} className="shrink-0 text-kumo-subtle opacity-60" />;
}

function groupState(list: Service[]): [string, string] {
  const down = list.filter(s => s.lastStatus === 'unhealthy').length;
  if (down) return [down === list.length ? 'Down' : `${num(down)} down`, 'text-[#e5000e]'];
  if (list.some(s => s.lastStatus === 'maintenance')) return ['Maintenance', 'text-kumo-info'];
  return [`${num(list.length)} ${list.length === 1 ? 'service' : 'services'}`, ''];
}

function spanLabel(seconds: number) {
  const hours = Math.round(seconds / 3600);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}

function Group({ name, list, history, days, children, nested }: { nested: React.ReactNode; name: string; list: Service[]; history?: History; days: number; children: React.ReactNode }) {
  const key = 'mf-group:' + name;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== 'closed');
  const toggle = () => {
    localStorage.setItem(key, open ? 'closed' : 'open');
    setOpen(!open);
  };
  const [label, tone] = groupState(list);
  return <section className="mf-fade">
    <button type="button" onClick={toggle} aria-expanded={open}
      className={`mf-group-heading flex ${open ? 'min-h-14 border-y-2' : 'min-h-[76px] border-t-2'} w-full cursor-pointer items-center justify-between gap-3 border-kumo-line py-3 px-4 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current`}>
      <span className="flex min-w-0 items-center gap-2">
        <CaretDownIcon size={16} className={`shrink-0 text-kumo-subtle transition-transform duration-300 ease-out ${open ? '' : '-rotate-90'}`} />
        <span className="truncate text-base font-medium">{name}</span>
      </span>
      {open && <span className="flex shrink-0 items-center gap-2">
        <span className={`font-mono text-xs ${tone || 'text-kumo-subtle'}`}>{label}</span>
        <span className="-me-2 grid size-8 place-items-center"><PlusIcon size={14} className="text-kumo-subtle" aria-hidden /></span>
      </span>}
    </button>
    <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
      <div className="min-h-0 overflow-hidden" aria-hidden={!open} {...({ inert: open ? undefined : '' } as object)}>
        {children && <>
        <div className="ms-3 divide-y divide-kumo-line border-b border-kumo-line sm:ms-5">{children}</div>
        <div dir="ltr" className="ms-5 flex justify-between py-3 ps-4 pe-3 font-mono text-xs text-kumo-subtle">
          <span className="max-sm:hidden">{days === 1 ? '24 hours ago' : `${days} days ago`}</span>
          <span className="sm:hidden">{history ? spanLabel(MOBILE_BARS * history.width) : ''}</span>
          <span>Now</span>
        </div>
        </>}
        {nested && <div className="ms-2 border-s border-kumo-line ps-1 sm:ms-4 sm:ps-2">{nested}</div>}
      </div>
    </div>
  </section>;
}

const filters = { all: 'All services', healthy: 'Operational', unhealthy: 'Down', maintenance: 'Maintenance', pending: 'Pending' };

export function ServiceList({ services, settings, compact }: { compact: boolean; services: Service[]; settings: PublicSettings | null }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [days, setDays] = useState(1);
  const [history, setHistory] = useState<History>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setHistory(undefined);
    async function load() {
      try {
        const data = await api<History>('/api/uptime?days=' + days);
        if (active) { setHistory(data); setFailed(false); }
      } catch { if (active) setFailed(true); }
    }
    load();
    const timer = setInterval(load, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [days]);
  const groups = new Map<string, Service[]>();
  const children = new Map<string, Set<string>>();
  const totals = new Map<string, Service[]>();
  const named = new Set(services.flatMap(s => s.groupPath ?? [s.groupName]));
  let ungrouped = 'Services';
  for (let i = 1; named.has(ungrouped); i++) {
    ungrouped = i === 1 ? 'Ungrouped' : 'Ungrouped ' + i;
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
      <Group key={group} name={group} list={totals.get(group)!} history={history} days={days} nested={renderGroups(group)}>
        {groups.get(group)?.map(s => <Row key={s.id + ':' + days} s={s} settings={settings} history={history} compact={compact} />)}
      </Group>
    ));
  }
  return <div className="grid min-w-0 gap-6">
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
      <input type="search" placeholder="Search services" aria-label="Search services"
        className="mf-control min-w-0 flex-1 basis-44" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="flex w-full justify-between gap-1 sm:w-auto">
        {[1, 7, 30].map(d => <button key={d} type="button" className="mf-control" aria-pressed={days === d}
          onClick={() => setDays(d)}>{d === 1 ? '24 hours' : d === 7 ? '7 days' : '30 days'}</button>)}
      </div>
    </div>
    </>}
    {failed && <p role="alert">Refresh failed</p>}
    {!groups.size && <p>No matching services</p>}
    <div className="min-w-0">{renderGroups('')}</div>
    {!compact && <div className="flex flex-wrap gap-4 text-xs text-kumo-subtle">
      {['Operational', 'Minor issues', 'Partial outage', 'Down', 'No data'].map((label, i) =>
        <span key={label} className="flex items-center gap-1.5"><span className={'size-2.5 rounded-sm ' +
          ['bg-[#0a9c63]','bg-[#f0b100]','bg-[#ff6a00]','bg-[#e5000e]','bg-kumo-fill'][i]} />{label}</span>)}
    </div>}
  </div>;
}
