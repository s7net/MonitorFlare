import { useEffect, useState } from 'react';
import { Empty, Loader, Table, Text } from '@cloudflare/kumo';
import { ArrowLeftIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { api, boot } from '../api';
import type { CheckHistory, HealthCheck, Service } from '../types';
import { LatencyChart, UptimeBars, formatTime, timeAgo } from '../components/common';
import { COLUMN, PublicHeader, usePublicSettings } from './StatusPage';
import { Identity } from '../components/StatusTools';
import { Heatmap } from '../components/Heatmap';
import { ms, num, percent, phrases } from '../format';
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

export function ServicePage() {
  const settings = usePublicSettings();
  const id = boot.serviceId ?? location.pathname.split('/').pop() ?? '';
  const [service, setService] = useState<Service | null | undefined>(undefined);
  const [history, setHistory] = useState<CheckHistory>({ slots: [], failures: [] });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, data] = await Promise.all([api<Service[]>('/api/services'), api<CheckHistory>(`/api/services/${id}/checks`)]);
        if (!alive) return;
        setService(list.find((s) => s.id === id) ?? null);
        setHistory(data);
      } catch {
        if (alive) setService(null);
      }
    };
    load();
    // History is kept per quarter-hour, so a minute is often enough.
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id]);

  const { slots, failures } = history;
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
                {service.displayUrl && <p className="max-w-full truncate font-mono text-sm text-kumo-subtle sm:text-base">{service.displayUrl}</p>}
                <p dir="auto" className="justify-self-start text-sm text-kumo-subtle sm:text-base">{phrases.lastChecked(timeAgo(service.lastCheckedAt))}</p>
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
              <h2 className="text-lg font-semibold">{t('Recent failures')}</h2>
              {failures.length === 0 ? (
                <Text variant="secondary">{t('No failed checks in the recorded history.')}</Text>
              ) : (
                <>
                {/* Phones get one card per failure instead of a cramped table. */}
                <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line sm:hidden">
                  {failures.slice(0, 20).map((c) => (
                    <li key={c.id} className="grid gap-1.5 px-4 py-3">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-medium">{formatTime(c.timestamp)}</span>
                        <span className="text-xs text-kumo-subtle">{ms(c.responseTime)}</span>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-kumo-subtle">
                        <span>{t('Status code')}: <b className="font-medium text-kumo-default">{c.statusCode || '—'}</b></span>
                        <span>{t('Region')}: <b className="font-medium text-kumo-default">{c.region || '—'}</b></span>
                      </div>
                      {c.error && <p dir="ltr" className="break-words font-mono text-xs text-kumo-danger rtl:text-right">{c.error}</p>}
                    </li>
                  ))}
                </ul>
                <div className="overflow-hidden rounded-xl border border-kumo-line max-sm:hidden">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>{t('Time')}</Table.Head>
                        <Table.Head>{t('Status code')}</Table.Head>
                        <Table.Head>{t('Response')}</Table.Head>
                        <Table.Head>{t('Region')}</Table.Head>
                        <Table.Head>{t('Error')}</Table.Head>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {failures.slice(0, 20).map((c) => (
                        <Table.Row key={c.id}>
                          <Table.Cell>{formatTime(c.timestamp)}</Table.Cell>
                          <Table.Cell>{c.statusCode || '—'}</Table.Cell>
                          <Table.Cell>{ms(c.responseTime)}</Table.Cell>
                          <Table.Cell>{c.region || '—'}</Table.Cell>
                          <Table.Cell className="max-w-xs truncate">{c.error || '—'}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
