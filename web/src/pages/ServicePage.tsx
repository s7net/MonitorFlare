import { useEffect, useState } from 'react';
import { Badge, Button, Empty, LayerCard, Loader, Table, Text } from '@cloudflare/kumo';
import { ArrowLeftIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { api, boot } from '../api';
import type { HealthCheck, Service } from '../types';
import { LatencyChart, StatusBadge, UptimeBars, formatTime, timeAgo } from '../components/common';
import { PublicHeader, usePublicSettings } from './StatusPage';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <LayerCard>
      <LayerCard.Primary className="grid gap-1 px-5 py-4">
        <Text variant="secondary" size="sm">{label}</Text>
        <Text variant="heading" size="lg" as="span">{value}</Text>
      </LayerCard.Primary>
    </LayerCard>
  );
}

export function ServicePage() {
  const settings = usePublicSettings();
  const id = boot.serviceId ?? location.pathname.split('/').pop() ?? '';
  const [service, setService] = useState<Service | null | undefined>(undefined);
  const [checks, setChecks] = useState<HealthCheck[]>([]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, history] = await Promise.all([api<Service[]>('/api/services'), api<HealthCheck[]>(`/api/services/${id}/checks`)]);
        if (!alive) return;
        setService(list.find((s) => s.id === id) ?? null);
        setChecks(history);
      } catch {
        if (alive) setService(null);
      }
    };
    load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id]);

  const avg = checks.length ? Math.round(checks.reduce((a, c) => a + c.responseTime, 0) / checks.length) : 0;
  const failures = checks.filter((c) => c.status === 'unhealthy');

  return (
    <div className="min-h-screen bg-kumo-canvas">
      <PublicHeader settings={settings} />
      <main className="mx-auto grid max-w-4xl gap-8 px-4 py-8">
        <div>
          <Button variant="ghost" size="sm" icon={<ArrowLeftIcon />} onClick={() => (location.href = '/')}>
            All services
          </Button>
        </div>

        {service === undefined ? (
          <div className="flex justify-center py-20"><Loader /></div>
        ) : service === null ? (
          <Empty icon={<MagnifyingGlassIcon size={48} />} title="Service not found" description="It may have been removed." />
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <Text variant="heading" size="lg" as="h1">{service.name}</Text>
                  {service.groupName && <Badge variant="neutral">{service.groupName}</Badge>}
                </div>
                {service.displayUrl && <Text variant="mono-secondary">{service.displayUrl}</Text>}
                <Text variant="secondary" size="sm">Last checked {timeAgo(service.lastCheckedAt)}</Text>
              </div>
              <StatusBadge status={service.lastStatus} />
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Uptime" value={`${(service.uptime ?? 0).toFixed(2)}%`} />
              <Stat label="Average response" value={`${avg} ms`} />
              <Stat label="Checks recorded" value={String(checks.length)} />
              <Stat label="Failed checks" value={String(failures.length)} />
            </div>

            <section className="grid gap-3">
              <Text variant="heading" as="h2">Recent checks</Text>
              <LayerCard>
                <LayerCard.Primary className="px-5 py-4">
                  <UptimeBars checks={checks} />
                </LayerCard.Primary>
              </LayerCard>
            </section>

            <section className="grid gap-3">
              <Text variant="heading" as="h2">Response time</Text>
              <LayerCard>
                <LayerCard.Primary className="px-5 py-4">
                  <LatencyChart checks={checks} />
                </LayerCard.Primary>
              </LayerCard>
            </section>

            <section className="grid gap-3">
              <Text variant="heading" as="h2">Recent failures</Text>
              {failures.length === 0 ? (
                <Text variant="secondary">No failed checks in the recorded history.</Text>
              ) : (
                <LayerCard className="p-0">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>Time</Table.Head>
                        <Table.Head>Status code</Table.Head>
                        <Table.Head>Response</Table.Head>
                        <Table.Head>Region</Table.Head>
                        <Table.Head>Error</Table.Head>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {failures.slice(0, 20).map((c) => (
                        <Table.Row key={c.id}>
                          <Table.Cell>{formatTime(c.timestamp)}</Table.Cell>
                          <Table.Cell>{c.statusCode || '—'}</Table.Cell>
                          <Table.Cell>{c.responseTime} ms</Table.Cell>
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
