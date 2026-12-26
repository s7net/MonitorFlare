import { useEffect, useState } from 'react';
import { Banner, Empty, Loader } from '@cloudflare/kumo';
import { IncidentCard } from '../components/Incidents';
import { ArrowLeftIcon, ClockCounterClockwiseIcon, GaugeIcon, MegaphoneIcon, PulseIcon, SignInIcon, WrenchIcon } from '@phosphor-icons/react';
import { api, boot, poll } from '../api';
import { Alerts, Connection, OverallUptime, ServiceList } from '../components/StatusTools';
import type { Incident, MaintenanceWindow, PublicSettings, Service } from '../types';
import { LangToggle, Pager, ThemeToggle, cachedBrand, formatTime, rememberBrand, usePage } from '../components/common';
import { RichText } from '../components/RichText';
import { phrases } from '../format';
import { isFa, t } from '../i18n';

const brandOf = (s: { brandName: string; brandNameFa?: string }) => (isFa && s.brandNameFa?.trim()) || s.brandName || t('Status');

const LINK = 'flex h-8 items-center gap-2 rounded-md px-2 text-sm text-kumo-subtle no-underline transition-colors hover:bg-kumo-fill hover:text-kumo-default aria-[current=page]:text-kumo-default max-sm:w-8 max-sm:justify-center max-sm:px-0 focus-visible:outline-2';
const TOOL = 'grid size-8 place-items-center rounded-md text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default aria-[current=page]:text-kumo-default focus-visible:outline-2';

/** The public pages share one centered column. */
export const COLUMN = 'mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8';

const overview = boot.view === 'status';
const incidentPage = boot.view === 'incidents';
const pageTitle = t(incidentPage ? t('Announcements & alerts') : boot.view === 'uptime' ? 'Uptime' : boot.view === 'notfound' ? 'Page not found' : boot.view === 'forbidden' ? 'No access' : '');

// Services are checked once a minute, so a shorter refresh only repeats the same answer.
const REFRESH_MS = 60_000;

export function usePublicSettings() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  useEffect(() => {
    api<PublicSettings>('/api/settings').then(setSettings).catch(() => {});
  }, []);
  useEffect(() => {
    if (!settings) return;
    rememberBrand(settings);
    document.title = [pageTitle, brandOf(settings)].filter(Boolean).join(' · ');
    // #6366f1 is the old default nobody picked; without a real brand colour the mark stays neutral.
    if (/^#[0-9a-f]{6}$/i.test(settings.brandColor) && settings.brandColor.toLowerCase() !== '#6366f1') {
      document.documentElement.style.setProperty('--mf-brand', settings.brandColor);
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

export function PublicHeader({ settings: loaded }: { settings: PublicSettings | null }) {
  const settings = loaded ?? cachedBrand();
  return (
    <header className="sticky top-0 z-10 border-b border-kumo-line bg-kumo-base/80 backdrop-blur-md">
      <div className={`${COLUMN} flex h-14 items-center justify-between gap-3`}>
        <a href="/" className="flex min-w-0 items-center gap-2.5 no-underline">
          {!settings ? <span className="size-5 shrink-0" /> : settings.brandLogoUrl ? (
            <img src={settings.brandLogoUrl} alt="" className="size-6 shrink-0 rounded-md object-contain" />
          ) : (
            <PulseIcon size={20} className="shrink-0 text-kumo-default" style={{ color: 'var(--mf-brand, currentColor)' }} />
          )}
          <span className="truncate text-[15px] font-semibold">{settings ? brandOf(settings) : ''}</span>
        </a>
        <nav className="-me-1.5 flex shrink-0 items-center gap-0.5">
          {/* Page links carry their words on wider screens; only the toggles stay icon-only. */}
          <a href="/incidents" title={t('Announcements')} aria-current={incidentPage ? 'page' : undefined} className={LINK}>
            <MegaphoneIcon size={16} /><span className="max-sm:sr-only">{t('Announcements')}</span>
          </a>
          <a href="/incidents#history" title={t('History')} className={LINK}>
            <ClockCounterClockwiseIcon size={16} /><span className="max-sm:sr-only">{t('History')}</span>
          </a>
          <span aria-hidden className="mx-1 h-4 w-px bg-kumo-line" />
          <LangToggle className={TOOL} />
          <ThemeToggle className={TOOL} />
          {boot.panel && (
            <a href={boot.panel.path} title={t(boot.panel.signedIn ? 'Dashboard' : 'Sign in')} className={`${LINK} ms-1.5 border border-kumo-line font-medium text-kumo-default sm:px-3`}>
              {boot.panel.signedIn ? <GaugeIcon size={16} /> : <SignInIcon size={16} className="rtl:-scale-x-100" />}
              <span className="max-sm:sr-only">{t(boot.panel.signedIn ? 'Dashboard' : 'Sign in')}</span>
            </a>
          )}
        </nav>
      </div>
    </header>
  );
}


export function StatusPage() {
  const settings = usePublicSettings();
  const [services, setServices] = useState<Service[] | null>(null);
  const [history, setHistory] = useState<Incident[]>([]);
  const historyPage = usePage(history);
  const [failed, setFailed] = useState(false);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceWindow[]>([]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [{ services: list, incidents: active, maintenance: windows }, past] = await Promise.all([
          api<{ services: Service[]; incidents: Incident[]; maintenance: MaintenanceWindow[] }>('/api/live'),
          incidentPage ? api<Incident[]>('/api/incidents/history') : [],
        ]);
        if (!alive) return;
        setServices(list.map(s => windows.some(w => Date.parse(w.startAt) <= Date.now() && Date.now() < Date.parse(w.endAt)
          && (!w.serviceIds.length || w.serviceIds.includes(s.id))) ? { ...s, lastStatus: 'maintenance' } : s));
        setFailed(false);
        setHistory(past);
        setIncidents(boot.view === 'uptime' ? [] : active);
        setMaintenance(windows);
      } catch {
        if (alive) setFailed(true);
      }
    };
    const stop = poll(load, REFRESH_MS);
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const down = services?.filter((s) => s.lastStatus === 'unhealthy') ?? [];
  const allHealthy = services?.every(s => s.lastStatus === 'healthy');
  const tone = allHealthy ? 'ok' : down.length ? 'down' : 'warn';
  const activeMaintenance = maintenance.filter((w) => Date.parse(w.startAt) <= Date.now());

  return (
    <div className="flex min-h-screen flex-col bg-kumo-base">
      <PublicHeader settings={settings} />
      <main className={`${COLUMN} grid flex-1 grid-cols-1 content-start gap-10 py-8 sm:py-12`}>
        {!overview && (
          <div className="grid gap-3">
            <a href="/" className="inline-flex h-10 w-fit items-center gap-2 rounded-lg border border-kumo-line px-4 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-fill/50"><ArrowLeftIcon size={16} className="rtl:rotate-180" />{t('Back to status')}</a>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">{pageTitle}</h1>
              {incidentPage && <Alerts services={services ?? []} />}
            </div>
          </div>
        )}

        {failed && <Banner variant="alert" title={t('Refresh failed')} />}
        {services === null ? (!failed &&
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        ) : incidentPage ? (
          <>
            {(incidents.length > 0 || maintenance.length > 0) && <section className="grid gap-3">
              <SectionTitle>{t('Pinned')}</SectionTitle>
              <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
                {maintenance.map(w => <MaintenanceRow key={w.id} window={w} />)}
                {incidents.map(i => <IncidentCard key={i.id} incident={i} />)}
              </div>
            </section>}
            <section id="history" className="grid scroll-mt-20 gap-3">
              <SectionTitle>{t('History')}</SectionTitle>
              {history.length === 0 ? <p className="text-sm text-kumo-subtle">{t('No past announcements')}</p> : (
                <>
                  <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
                    {historyPage.slice.map(i => <IncidentCard key={i.id} incident={i} />)}
                  </div>
                  <Pager page={historyPage.page} pages={historyPage.pages} onPage={historyPage.setPage} />
                </>
              )}
            </section>
          </>
        ) : services.length === 0 ? (
          <Empty icon={<PulseIcon size={48} />} title={t('No services yet')} description={t('Services added in the admin panel will appear here.')} />
        ) : (
          <>
            {overview && (
              <OverallUptime services={services}>
                <div className="grid gap-2">
                  <div className="flex items-center gap-3">
                    <span aria-hidden className={`size-3 shrink-0 rounded-full ring-4 ${TONE[tone]}`} />
                    <h1 className="text-2xl tracking-tight sm:text-3xl">
                      {allHealthy ? t('All systems operational') : down.length ? phrases.servicesDown(down.length, services.length) : t('Service status')}
                    </h1>
                  </div>
                  <div className="ps-6">
                    <Connection failed={failed}
                      checked={services.reduce<string | null>((m, s) => s.lastCheckedAt && (!m || s.lastCheckedAt > m) ? s.lastCheckedAt : m, null)} />
                  </div>
                </div>
              </OverallUptime>
            )}

            {/* Pinned announcements and running maintenance come right after the overall status. */}
            {overview && (incidents.length > 0 || activeMaintenance.length > 0) && (
              <section className="grid gap-3">
                <SectionTitle>{t('Announcements')}</SectionTitle>
                <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
                  {activeMaintenance.map(w => <MaintenanceRow key={w.id} window={w} />)}
                  {incidents.map(i => <IncidentCard key={i.id} incident={i} />)}
                </div>
              </section>
            )}

            <ServiceList services={services} settings={settings} compact={overview} />
            <Alerts services={services} hidden />
          </>
        )}
      </main>
    </div>
  );
}

const TONE = {
  ok: 'bg-[#0a9c63] ring-[#0a9c63]/15',
  warn: 'bg-kumo-warning ring-kumo-warning/20',
  down: 'bg-[#e5000e] ring-[#e5000e]/15',
};

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-base font-medium text-kumo-subtle">{children}</h2>;
}

/** A maintenance window in the same row style as announcements. */
function MaintenanceRow({ window: w }: { window: MaintenanceWindow }) {
  const active = Date.parse(w.startAt) <= Date.now();
  return (
    <div className="grid gap-1.5 px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        <WrenchIcon size={14} className="shrink-0 text-kumo-info" />
        <span dir="auto" className="min-w-0 truncate font-medium">{w.title}</span>
        <span className="shrink-0 text-xs text-kumo-info">{active ? t('Maintenance in progress') : t('Scheduled maintenance')}</span>
      </div>
      {w.message && <RichText text={w.message} className="text-sm leading-6 text-kumo-subtle" />}
      <p className="text-xs text-kumo-subtle">{phrases.range(formatTime(w.startAt), formatTime(w.endAt))}</p>
    </div>
  );
}

