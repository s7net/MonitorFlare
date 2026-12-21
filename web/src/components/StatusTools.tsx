import { useEffect, useRef, useState } from 'react';
import { BellIcon, BellRingingIcon, RssIcon } from '@phosphor-icons/react';
import { api } from '../api';
import { ms, num, percent } from '../format';
import type { PublicSettings, Service } from '../types';
import { formatTime, StatusBadge, timeAgo } from './common';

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
    <span className={`size-2 rounded-full ${offline ? 'bg-kumo-warning' : 'bg-kumo-success motion-safe:animate-pulse'}`} />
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

function Row({ s, history, settings, compact }: { compact: boolean; s: Service; history?: History; settings: PublicSettings | null }) {
  const [selected, setSelected] = useState<number | null>(null);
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
  return <div className="grid min-w-0 gap-3 px-4 py-4">
    <a href={`/monitoring/${s.id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 no-underline">
      <div className="flex min-w-0 items-center gap-2">
        <Identity service={s} settings={settings} />
        <div className="grid min-w-0">
          <strong className="truncate font-medium hover:underline">{s.name}</strong>
          {s.displayUrl && <span dir="ltr" className="truncate text-xs text-kumo-subtle">{s.displayUrl}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
        {!compact && s.latency != null && s.lastStatus === 'healthy' && <span title="Response time">{ms(s.latency)}</span>}
        {total > 0 && <span title="Uptime">{percent(healthy * 100 / total)}{compact && ' uptime'}</span>}
        <StatusBadge status={s.lastStatus} />
      </div>
    </a>
    {history && <div dir="ltr" className="flex h-8 gap-[2px]">
      {Array.from({ length: history.slots }, (_, i) => {
        const b = buckets.get(i);
        const label = detail(i);
        const color = !b ? 'bg-kumo-fill' : b.healthy === b.total ? 'bg-kumo-success' : !b.healthy ? 'bg-kumo-danger' : 'bg-kumo-warning';
        return <button type="button" key={i} className={`min-w-0 flex-1 cursor-pointer rounded-sm hover:opacity-75 ${color}`}
          aria-label={label} aria-pressed={selected === i} title={label}
          onClick={() => setSelected(i === selected ? null : i)} />;
      })}
    </div>}
    {selected !== null && history && <p role="status" className="text-xs text-kumo-subtle">{detail(selected)}</p>}
  </div>;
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
  for (const s of services) {
    if (filter !== 'all' && (s.lastStatus || 'pending') !== filter) continue;
    const group = s.groupName || 'Services';
    if (![s.name, group, s.displayUrl].join(' ').toLowerCase().includes(search.trim().toLowerCase())) continue;
    groups.set(group, [...(groups.get(group) || []), s]);
  }
  return <div className="grid min-w-0 gap-5">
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
    {[...groups].map(([group, list]) => {
      const rows = (
        <div className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          {list.map(s => <Row key={s.id + ':' + days} s={s} settings={settings} history={history} compact={compact} />)}
        </div>
      );
      return compact ? (
        <section key={group}>
          <h2 className="mb-3 font-medium">{group}</h2>
          {rows}
        </section>
      ) : (
        <details key={group} open>
          <summary className="mb-3 cursor-pointer font-medium">{group} · {num(list.length)}</summary>
          {rows}
        </details>
      );
    })}
    {!compact && <div className="flex flex-wrap gap-4 text-xs text-kumo-subtle">
      {['Operational', 'Partial outage', 'Down', 'No data'].map((label, i) =>
        <span key={label} className="flex items-center gap-1.5"><span className={'size-2.5 rounded-sm ' +
          ['bg-kumo-success','bg-kumo-warning','bg-kumo-danger','bg-kumo-fill'][i]} />{label}</span>)}
    </div>}
  </div>;
}
