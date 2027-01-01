import { useEffect, useState } from 'react';
import { Empty, Loader } from '../components/Basics';
import { ArrowLeftIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { api, boot, poll } from '../api';
import type { CheckHistory, HealthCheck, Service } from '../types';
import { LatencyChart, UptimeBars, formatTime, timeAgo } from '../components/common';
import { COLUMN, PublicHeader, usePublicSettings } from './StatusPage';
import { Identity } from '../components/StatusTools';
import { Heatmap } from '../components/Heatmap';
import { locale, ms, num, percent, phrases } from '../format';
import { t } from '../i18n';

function Stat({ label, value }: { label: string; value: string }) {
  // The unit (e.g. milliseconds) is set smaller so long units never cut the number.
  const [number, ...rest] = value.split(' ');
  const unit = rest.join(' ');
  return (
    <div className="grid min-w-0 gap-1.5 rounded-xl border border-kumo-line p-4 sm:gap-2 sm:p-5 sm:px-6">
      <span className="truncate text-xs text-kumo-subtle sm:text-sm">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-1.5 text-xl font-semibold tracking-tight sm:text-3xl">
        {number}{unit && <span className="text-sm font-medium text-kumo-subtle sm:text-base">{unit}</span>}
      </span>
    </div>
  );
}

const PILL: Record<string, [string, string]> = {
  healthy: ['Operational', 'bg-[#0a9c63]'],
  unhealthy: ['Down', 'bg-[#e5000e]'],
  maintenance: ['Maintenance', 'bg-kumo-info'],
  pending: ['Pending', 'bg-kumo-line'],
};

/** The header card takes a soft tint of the current status. */
const CARD: Record<string, string> = {
  healthy: 'border-[#0a9c63]/25 bg-[#0a9c63]/[0.06]',
  unhealthy: 'border-[#e5000e]/25 bg-[#e5000e]/[0.06]',
  maintenance: 'border-kumo-info/30 bg-kumo-info/[0.06]',
  pending: 'border-kumo-line',
};

function StatusPill({ status }: { status?: Service['lastStatus'] }) {
  const [label, dot] = PILL[status ?? 'pending'] ?? PILL.pending;
  return (
    <span dir="auto" className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-kumo-base/70 px-3 text-sm font-semibold sm:h-11 sm:gap-2.5 sm:px-5 sm:text-base">
      <span aria-hidden className={`size-3 rounded-full ${dot}`} />{t(label)}
    </span>
  );
}

const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
const duration = (minutes: number) => minutes < 60
  ? phrases.minutes(minutes)
  : phrases.hoursMinutes(Math.floor(minutes / 60), minutes % 60);

/** Joins failed checks into outage periods: a gap of over 5 minutes starts a new one. */
export function outagePeriods(failures: HealthCheck[], downNow: boolean, gapMinutes = 5) {
  const times = failures.map((f) => new Date(f.timestamp).getTime()).filter(Number.isFinite).sort((a, b) => b - a);
  const periods: { start: number; end: number; minutes: number; ongoing: boolean }[] = [];
  for (const at of times) {
    const last = periods[periods.length - 1];
    if (last && last.start - at <= gapMinutes * 60_000) last.start = at;
    else periods.push({ start: at, end: at, minutes: 0, ongoing: false });
  }
  if (periods[0] && downNow) periods[0].ongoing = true;
  for (const p of periods) p.minutes = Math.max(1, Math.round(((p.ongoing ? Date.now() : p.end) - p.start) / 60_000) + (p.ongoing ? 0 : 1));
  return periods;
}

export function ServicePage() {
  const settings = usePublicSettings();
  const id = boot.serviceId ?? location.pathname.split('/').pop() ?? '';
  const [service, setService] = useState<Service | null | undefined>(undefined);
  const [history, setHistory] = useState<CheckHistory>({ slots: [], failures: [] });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = await api<Service[]>('/api/services');
        if (alive) setService(list.find((s) => s.id === id) ?? null);
      } catch {
        if (alive) setService(null);
      }
    };
    const stop = poll(load, 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, [id]);

  // Up to 500 failed checks are read each time, so history refreshes less often, and when the status changes.
  const status = service?.lastStatus;
  useEffect(() => {
    let alive = true;
    const stop = poll(() => api<CheckHistory>(`/api/services/${id}/checks`).then((data) => { if (alive) setHistory(data); }).catch(() => {}), 5 * 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, [id, status]);

  const { slots, failures } = history;
  const outages = outagePeriods(failures, service?.lastStatus === 'unhealthy',
    // Services may be checked less often than every minute; the fullest quarter-hour shows how often.
    Math.max(5, 30 / Math.max(1, ...slots.map((s) => s.total))));
  const total = slots.reduce((a, s) => a + s.total, 0);
  const failed = slots.reduce((a, s) => a + s.total - s.healthy, 0);
  const timed = slots.filter((s) => s.avg !== null);
  const avg = timed.length ? Math.round(timed.reduce((a, s) => a + s.avg! * s.healthy, 0) / Math.max(1, timed.reduce((a, s) => a + s.healthy, 0))) : 0;
  // Quarter-hours drawn as checks: red when any check in it failed.
  const checks: HealthCheck[] = slots.map((s) => ({
    id: String(s.time), serviceId: id, timestamp: new Date(s.time * 1000).toISOString(),
    status: s.healthy === s.total ? 'healthy' : 'unhealthy', responseTime: s.avg ?? 0,
    error: s.healthy === s.total ? null : phrases.failedOf(s.total - s.healthy, s.total),
  }));

  return (
    <div className="flex min-h-screen flex-col bg-kumo-base">
      <PublicHeader settings={settings} />
      <main className={`${COLUMN} grid flex-1 grid-cols-1 content-start gap-8 py-8 sm:py-12`}>
        <a href="/" className="inline-flex h-10 w-fit items-center gap-2 rounded-lg border border-kumo-line px-4 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-fill/50">
          <ArrowLeftIcon size={16} className="rtl:rotate-180" />
          {t('All services')}
        </a>

        {service === undefined ? (
          <div className="flex justify-center py-20"><Loader /></div>
        ) : service === null ? (
          <Empty icon={<MagnifyingGlassIcon size={48} />} title={t('Service not found')} description={t('It may have been removed.')} />
        ) : (
          <>
            {/* Service names are usually English, so the header keeps left-to-right order in Persian too. */}
            <div dir="ltr" className={`flex items-center justify-between gap-4 rounded-xl border p-4 sm:p-6 ${CARD[service.lastStatus ?? 'pending'] ?? CARD.pending}`}>
              <div className="grid min-w-0 gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <Identity settings={settings} service={service} />
                  <h1 className="min-w-0 break-words text-2xl font-semibold leading-tight tracking-tight sm:text-4xl">{service.name}</h1>
                  {service.groupName && <span className="rounded-md bg-kumo-base/70 px-2.5 py-1 text-sm font-medium text-kumo-default">{service.groupName}</span>}
                </div>
                {service.displayUrl && <p className="max-w-full truncate font-mono text-sm text-kumo-default opacity-75 sm:text-base">{service.displayUrl}</p>}
                <p dir="auto" className="justify-self-start text-sm text-kumo-default opacity-75 sm:text-base">{phrases.lastChecked(timeAgo(service.lastCheckedAt))}</p>
              </div>
              <StatusPill status={service.lastStatus} />
            </div>

            <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
              <Stat label={t('Uptime')} value={percent(service.uptime ?? 0)} />
              <Stat label={t('Average response')} value={ms(avg)} />
              <Stat label={t('Checks, 24 hours')} value={num(total)} />
              <Stat label={t('Failed, 24 hours')} value={num(failed)} />
            </div>

            <Heatmap id={id} />

            <section className="grid gap-3">
              <h2 className="text-lg font-semibold">{t('Last 24 hours')}</h2>
              <div className="min-w-0 rounded-xl border border-kumo-line p-4 sm:p-5">
                <UptimeBars checks={checks} slots={96} />
              </div>
            </section>

            <section className="grid gap-3">
              <h2 className="text-lg font-semibold">{t('Response time')}</h2>
              <div className="min-w-0 rounded-xl border border-kumo-line p-4 sm:p-5">
                <LatencyChart checks={checks.filter((_, i) => slots[i].avg !== null)} />
              </div>
            </section>

            <section className="grid gap-3">
              <h2 className="text-lg font-semibold">{t('Recent outages')}</h2>
              {outages.length === 0 ? (
                <p className="text-kumo-subtle">{t('No outages in the recorded history.')}</p>
              ) : (
                <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line">
                  {outages.slice(0, 10).map((o) => (
                    <li key={o.start} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
                      <span className="text-sm">
                        {o.ongoing
                          ? <>{t('From')} {formatTime(o.start)} {t('until now')}</>
                          : <>{formatTime(o.start)} {t('to')} {sameDay(o.start, o.end) ? clock.format(o.end) : formatTime(o.end)}</>}
                      </span>
                      <span className={`text-sm ${o.ongoing ? 'text-kumo-danger' : 'text-kumo-subtle'}`}>{duration(o.minutes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
