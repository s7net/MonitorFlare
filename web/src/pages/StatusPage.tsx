import { useEffect, useState } from 'react';
import { Banner, Empty, LayerCard, Loader, Text } from '@cloudflare/kumo';
import { BellIcon, CheckCircleIcon, InfoIcon, PulseIcon, WarningCircleIcon, WarningIcon, WrenchIcon } from '@phosphor-icons/react';
import { api, boot } from '../api';
import { Alerts, Connection, ServiceList } from '../components/StatusTools';
import type { Incident, MaintenanceWindow, PublicSettings, Service } from '../types';
import { ThemeToggle, formatTime } from '../components/common';
import { phrases } from '../format';

const overview = boot.view === 'status';
const incidentPage = boot.view === 'incidents';
const pageTitle = incidentPage ? 'Incidents & alerts' : boot.view === 'uptime' ? 'Uptime' : '';

const REFRESH_MS = 20_000;

export function usePublicSettings() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  useEffect(() => {
    api<PublicSettings>('/api/settings').then(setSettings).catch(() => {});
  }, []);
  useEffect(() => {
    if (!settings) return;
    document.title = [pageTitle, settings.brandName || 'Status'].filter(Boolean).join(' · ');
    if (/^#[0-9a-f]{6}$/i.test(settings.brandColor)) {
      document.documentElement.style.setProperty('--mf-brand', settings.brandColor);
    }
    const icon = settings.faviconUrl || settings.brandLogoUrl;
    if (icon) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = icon;
      document.head.appendChild(link);
    }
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
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <a href="/" className="flex min-w-0 items-center gap-2.5 no-underline">
          {settings?.brandLogoUrl ? (
            <img src={settings.brandLogoUrl} alt="" className="h-7 w-7 shrink-0 rounded-md object-contain" />
          ) : (
            <PulseIcon size={22} className="shrink-0 text-kumo-brand" style={{ color: 'var(--mf-brand)' }} />
          )}
          <Text variant="heading" as="span" truncate>{settings?.brandName || 'Status'}</Text>
        </a>
        <div className="flex shrink-0 items-center gap-1">
          <a href="/incidents" aria-label="Incidents & alerts" title="Incidents & alerts"
            aria-current={incidentPage ? 'page' : undefined}
            className="grid size-9 place-items-center rounded-lg text-kumo-default transition-colors hover:bg-kumo-fill aria-[current=page]:bg-kumo-fill">
            <BellIcon size={20} weight="fill" className="text-kumo-default" />
          </a>
          <ThemeToggle filled />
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
  const [history, setHistory] = useState<Incident[]>([]);
  const [failed, setFailed] = useState(false);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceWindow[]>([]);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, active, windows, past] = await Promise.all([
          api<Service[]>('/api/services?summary=1'),
          boot.view === 'uptime' ? [] : api<Incident[]>('/api/incidents'),
          api<MaintenanceWindow[]>('/api/maintenance'),
          incidentPage ? api<Incident[]>('/api/incidents/history') : [],
        ]);
        if (!alive) return;
        setServices(list.map(s => windows.some(w => Date.parse(w.startAt) <= Date.now() && Date.now() < Date.parse(w.endAt)
          && (!w.serviceIds.length || w.serviceIds.includes(s.id))) ? { ...s, lastStatus: 'maintenance' } : s));
        setFailed(false);
        setHistory(past);
        setIncidents(active);
        setMaintenance(windows);
        setUpdatedAt(new Date());
      } catch {
        if (alive) setFailed(true);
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
  const allHealthy = services?.every(s => s.lastStatus === 'healthy');

  return (
    <div className="min-h-screen bg-kumo-canvas">
      <PublicHeader settings={settings} />
      <main className="mx-auto grid grid-cols-1 max-w-6xl gap-8 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {!overview && (
          <div className="grid gap-4">
            <a href="/" className="w-fit text-sm text-kumo-subtle hover:underline">← Back to status</a>
            <h1 className="text-xl font-semibold">{pageTitle}</h1>
          </div>
        )}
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
          if (!incidentPage && (!overview || !active)) return null;
          const range = phrases.range(formatTime(w.startAt), formatTime(w.endAt));
          return (
            <Banner
              key={w.id}
              variant="default"
              icon={<WrenchIcon weight="fill" />}
              title={`${active ? 'Maintenance in progress' : 'Scheduled maintenance'}: ${w.title}`}
              description={w.message ? `${w.message} (${range})` : range}
            />
          );
        })}

        {failed && <Banner variant="alert" title="Refresh failed" />}
        {services === null ? (!failed &&
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        ) : incidentPage ? (
          <>
            <Alerts services={services} />
            <section className="grid gap-3">
              <h2 className="font-medium">Incident history</h2>
              {history.length === 0 && <p className="text-sm text-kumo-subtle">No past incidents</p>}
              {history.map(i => <details key={i.id} className="rounded-lg border border-kumo-line bg-kumo-base p-4">
                <summary className="cursor-pointer">{i.title} · {formatTime(i.startAt)} {i.endAt && ' – ' + formatTime(i.endAt)}</summary>
                <p className="mt-2 whitespace-pre-wrap text-sm">{i.message}</p>
              </details>)}
            </section>
          </>
        ) : services.length === 0 ? (
          <Empty icon={<PulseIcon size={48} />} title="No services yet" description="Services added in the admin panel will appear here." />
        ) : (
          <>
            {overview && <LayerCard>
              <LayerCard.Primary className="flex-row items-center gap-3 px-5 py-4">
                {allHealthy ? (
                  <CheckCircleIcon size={28} weight="fill" className="text-kumo-success" />
                ) : (
                  <WarningCircleIcon size={28} weight="fill" className={down.length ? "text-kumo-danger" : "text-kumo-warning"} />
                )}
                <div className="grid gap-0.5">
                  <Text variant="heading" size="lg" as="h1">
                    {allHealthy ? 'All systems operational' : down.length ? phrases.servicesDown(down.length, services.length) : 'Service status'}
                  </Text>
                  <Connection updated={updatedAt} failed={failed} />
                </div>
              </LayerCard.Primary>
            </LayerCard>}

            <ServiceList services={services} settings={settings} compact={overview} />
            <Alerts services={services} hidden />
          </>
        )}
      </main>
    </div>
  );
}
