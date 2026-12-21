import { useEffect, useState } from 'react';
import { Banner, Empty, LayerCard, Loader, Text } from '@cloudflare/kumo';
import { CheckCircleIcon, InfoIcon, PulseIcon, WarningCircleIcon, WarningIcon } from '@phosphor-icons/react';
import { api } from '../api';
import type { HealthCheck, Incident, PublicSettings, Service } from '../types';
import { StatusBadge, ThemeToggle, UptimeBars, timeAgo } from '../components/common';

const REFRESH_MS = 20_000;

export function usePublicSettings() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  useEffect(() => {
    api<PublicSettings>('/api/settings').then(setSettings).catch(() => {});
  }, []);
  useEffect(() => {
    if (!settings) return;
    document.title = settings.brandName || 'Status';
    if (settings.customCss) {
      const style = document.createElement('style');
      style.textContent = settings.customCss;
      document.head.appendChild(style);
    }
    if (settings.customJs) {
      // Admin-authored analytics/custom script, same behaviour as the previous status page.
      const script = document.createElement('script');
      script.textContent = settings.customJs;
      document.body.appendChild(script);
    }
  }, [settings]);
  return settings;
}

export function PublicHeader({ settings }: { settings: PublicSettings | null }) {
  return (
    <header className="sticky top-0 z-10 border-b border-kumo-line bg-kumo-base">
      <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
        <a href="/" className="flex items-center gap-2.5 no-underline">
          {settings?.brandLogoUrl ? (
            <img src={settings.brandLogoUrl} alt="" className="h-7 w-7 rounded-md object-contain" />
          ) : (
            <PulseIcon size={22} className="text-kumo-brand" />
          )}
          <Text variant="heading" as="span">{settings?.brandName || 'Status'}</Text>
        </a>
        <ThemeToggle />
      </div>
    </header>
  );
}

const INCIDENT_VARIANT = { info: 'default', warning: 'alert', critical: 'error' } as const;
const INCIDENT_ICON = { info: InfoIcon, warning: WarningIcon, critical: WarningCircleIcon };

export function StatusPage() {
  const settings = usePublicSettings();
  const [services, setServices] = useState<Service[] | null>(null);
  const [checks, setChecks] = useState<Record<string, HealthCheck[]>>({});
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, active] = await Promise.all([api<Service[]>('/api/services'), api<Incident[]>('/api/incidents')]);
        const entries = await Promise.all(
          list.map(async (s) => [s.id, await api<HealthCheck[]>(`/api/services/${s.id}/checks`).catch(() => [])] as const),
        );
        if (!alive) return;
        setServices(list);
        setIncidents(active);
        setChecks(Object.fromEntries(entries));
        setUpdatedAt(new Date());
      } catch {
        if (alive) setServices((prev) => prev ?? []);
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const down = services?.filter((s) => s.lastStatus === 'unhealthy') ?? [];
  const groups = new Map<string, Service[]>();
  for (const s of services ?? []) {
    const key = s.groupName || 'Services';
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  return (
    <div className="min-h-screen bg-kumo-canvas">
      <PublicHeader settings={settings} />
      <main className="mx-auto grid max-w-4xl gap-8 px-4 py-8">
        {incidents.map((inc) => {
          const Icon = INCIDENT_ICON[inc.severity];
          return (
            <Banner
              key={inc.id}
              variant={INCIDENT_VARIANT[inc.severity]}
              icon={<Icon weight="fill" />}
              title={inc.title}
              description={inc.message}
            />
          );
        })}

        {services === null ? (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        ) : services.length === 0 ? (
          <Empty icon={<PulseIcon size={48} />} title="No services yet" description="Services added in the admin panel will appear here." />
        ) : (
          <>
            <LayerCard>
              <LayerCard.Primary className="flex-row items-center gap-3 px-5 py-4">
                {down.length === 0 ? (
                  <CheckCircleIcon size={28} weight="fill" className="text-kumo-success" />
                ) : (
                  <WarningCircleIcon size={28} weight="fill" className="text-kumo-danger" />
                )}
                <div className="grid gap-0.5">
                  <Text variant="heading" size="lg" as="h1">
                    {down.length === 0 ? 'All systems operational' : `${down.length} of ${services.length} services are down`}
                  </Text>
                  <Text variant="secondary" size="sm">
                    Updated {updatedAt ? timeAgo(updatedAt) : 'just now'} · refreshes every 20 seconds
                  </Text>
                </div>
              </LayerCard.Primary>
            </LayerCard>

            {[...groups].map(([group, list]) => (
              <section key={group} className="grid gap-3">
                <Text variant="heading" as="h2">{group}</Text>
                <LayerCard>
                  <LayerCard.Primary className="divide-y divide-kumo-line p-0">
                    {list.map((s) => (
                      <a key={s.id} href={`/monitoring/${s.id}`} className="grid gap-3 px-5 py-4 no-underline hover:bg-kumo-tint">
                        <div className="flex items-center justify-between gap-4">
                          <div className="grid min-w-0 gap-0.5">
                            <Text bold truncate>{s.name}</Text>
                            {s.displayUrl && <Text variant="mono-secondary" truncate>{s.displayUrl}</Text>}
                          </div>
                          <div className="flex shrink-0 items-center gap-3">
                            <Text variant="secondary" size="sm">{(s.uptime ?? 0).toFixed(2)}% uptime</Text>
                            <StatusBadge status={s.lastStatus} />
                          </div>
                        </div>
                        <UptimeBars checks={checks[s.id] ?? []} />
                      </a>
                    ))}
                  </LayerCard.Primary>
                </LayerCard>
              </section>
            ))}
          </>
        )}
      </main>
      <footer className="mx-auto max-w-4xl px-4 pb-10">
        <Text variant="secondary" size="xs">Powered by MonitorFlare on Cloudflare Workers</Text>
      </footer>
    </div>
  );
}
