import { useEffect, useState } from 'react';
import { Banner, Button, Empty, LayerCard, Loader, Text, Tooltip } from '@cloudflare/kumo';
import { CheckCircleIcon, InfoIcon, PulseIcon, TranslateIcon, WarningCircleIcon, WarningIcon, WrenchIcon } from '@phosphor-icons/react';
import { api } from '../api';
import type { HealthCheck, Incident, MaintenanceWindow, PublicSettings, Service } from '../types';
import { StatusBadge, ThemeToggle, UptimeBars, formatTime, timeAgo } from '../components/common';
import { lang, phrases, switchLang, t } from '../i18n';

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
  const languageLabel = lang === 'fa' ? 'Switch to English' : 'تغییر زبان به فارسی';
  return (
    <header className="sticky top-0 z-10 border-b border-kumo-line bg-kumo-base">
      <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4">
        <a href="/" className="flex min-w-0 items-center gap-2.5 no-underline">
          {settings?.brandLogoUrl ? (
            <img src={settings.brandLogoUrl} alt="" className="h-7 w-7 shrink-0 rounded-md object-contain" />
          ) : (
            <PulseIcon size={22} className="shrink-0 text-kumo-brand" />
          )}
          <Text variant="heading" as="span" truncate>{settings?.brandName || t('Status')}</Text>
        </a>
        <div className="flex shrink-0 items-center gap-1">
          <Tooltip
            content={languageLabel}
            render={
              <Button
                variant="ghost"
                shape="square"
                icon={<TranslateIcon size={20} weight="bold" />}
                aria-label={languageLabel}
                onClick={switchLang}
              />
            }
          />
          <ThemeToggle />
        </div>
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
  const [maintenance, setMaintenance] = useState<MaintenanceWindow[]>([]);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, active, windows] = await Promise.all([
          api<Service[]>('/api/services'),
          api<Incident[]>('/api/incidents'),
          api<MaintenanceWindow[]>('/api/maintenance').catch(() => []),
        ]);
        const entries = await Promise.all(
          list.map(async (s) => [s.id, await api<HealthCheck[]>(`/api/services/${s.id}/checks`).catch(() => [])] as const),
        );
        if (!alive) return;
        setServices(list);
        setIncidents(active);
        setMaintenance(windows);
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
    const key = s.groupName || t('Services');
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

        {maintenance.map((w) => {
          const now = Date.now();
          const active = Date.parse(w.startAt) <= now;
          const range = phrases.range(formatTime(w.startAt), formatTime(w.endAt));
          return (
            <Banner
              key={w.id}
              variant="default"
              icon={<WrenchIcon weight="fill" />}
              title={`${active ? t('Maintenance in progress') : t('Scheduled maintenance')}: ${w.title}`}
              description={w.message ? `${w.message} (${range})` : range}
            />
          );
        })}

        {services === null ? (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        ) : services.length === 0 ? (
          <Empty icon={<PulseIcon size={48} />} title={t('No services yet')} description={t('Services added in the admin panel will appear here.')} />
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
                    {down.length === 0 ? t('All systems operational') : phrases.servicesDown(down.length, services.length)}
                  </Text>
                  <Text variant="secondary" size="sm">
                    {phrases.updated(updatedAt ? timeAgo(updatedAt) : t('just now'))}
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
                            {s.displayUrl && <span dir="ltr" className="min-w-0 text-start"><Text variant="mono-secondary" truncate>{s.displayUrl}</Text></span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-3">
                            <Text variant="secondary" size="sm">{phrases.uptime(s.uptime ?? 0)}</Text>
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
    </div>
  );
}
