import { useEffect, useState } from 'react';
import { Empty, LayerCard, Loader, Table, Text } from '@cloudflare/kumo';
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
  return (
    <div className="grid gap-2 rounded-xl border border-kumo-line px-5 py-5 sm:px-6">
      <span className="text-sm text-kumo-subtle">{label}</span>
      <span className="text-2xl font-semibold tracking-tight sm:text-3xl">{value}</span>
    </div>
  );
}

const PILL: Record<string, [string, string]> = {
  healthy: ['Operational', 'bg-[#0a9c63]'],
  unhealthy: ['Down', 'bg-[#e5000e]'],
  maintenance: ['Maintenance', 'bg-kumo-info'],
  pending: ['Pending', 'bg-kumo-line'],
};

function StatusPill({ status }: { status?: Service['lastStatus'] }) {
  const [label, dot] = PILL[status ?? 'pending'] ?? PILL.pending;
  return (
    <span dir="auto" className="inline-flex h-11 shrink-0 items-center gap-2.5 rounded-lg border border-kumo-line px-5 text-base font-semibold">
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
            <div dir="ltr" className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <Identity settings={settings} service={service} />
                  <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{service.name}</h1>
                  {service.groupName && <span className="rounded-md bg-kumo-fill px-2.5 py-1 text-sm font-medium text-kumo-default">{service.groupName}</span>}
                </div>
                <StatusPill status={service.lastStatus} />
              </div>
              {service.displayUrl && <p className="max-w-full truncate font-mono text-base text-kumo-subtle">{service.displayUrl}</p>}
              <p dir="auto" className="justify-self-start text-base text-kumo-subtle">{phrases.lastChecked(timeAgo(service.lastCheckedAt))}</p>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label={t('Uptime')} value={percent(service.uptime ?? 0)} />
              <Stat label={t('Average response')} value={ms(avg)} />
              <Stat label={t('Checks, 24 hours')} value={num(total)} />
              <Stat label={t('Failed, 24 hours')} value={num(failed)} />
            </div>

            <Heatmap id={id} />

            <section className="grid gap-3">
              <Text variant="heading" as="h2">{t('Last 24 hours')}</Text>
              <LayerCard>
                <LayerCard.Primary className="px-5 py-4">
                  <UptimeBars checks={checks} slots={96} />
                </LayerCard.Primary>
              </LayerCard>
            </section>

            <section className="grid gap-3">
              <Text variant="heading" as="h2">{t('Response time')}</Text>
              <LayerCard>
                <LayerCard.Primary className="px-5 py-4">
                  <LatencyChart checks={checks.filter((_, i) => slots[i].avg !== null)} />
                </LayerCard.Primary>
              </LayerCard>
            </section>

            <section className="grid gap-3">
              <Text variant="heading" as="h2">{t('Recent failures')}</Text>
              {failures.length === 0 ? (
                <Text variant="secondary">{t('No failed checks in the recorded history.')}</Text>
              ) : (
                <LayerCard className="p-0">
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
                </LayerCard>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
