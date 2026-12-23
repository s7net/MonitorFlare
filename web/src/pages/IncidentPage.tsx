import { useEffect, useState } from 'react';
import { Empty, LayerCard, Loader, Text } from '@cloudflare/kumo';
import { MegaphoneIcon, ArrowLeftIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { api, boot } from '../api';
import type { Incident } from '../types';
import { formatTime } from '../components/common';
import { AffectedList, StageBadge, Timeline } from '../components/Incidents';
import { COLUMN, PublicHeader, usePublicSettings } from './StatusPage';
import { t } from '../i18n';

/** One announcement at /incidents/<uuid>: current stage and the full timeline. */
export function IncidentPage() {
  const settings = usePublicSettings();
  const [incident, setIncident] = useState<Incident | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const load = () => api<Incident>(`/api/incidents/${encodeURIComponent(boot.incidentId ?? '')}`)
      .then((i) => alive && setIncident(i)).catch(() => alive && setIncident((i) => i ?? null));
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-kumo-base">
      <PublicHeader settings={settings} />
      <main className={`${COLUMN} grid flex-1 grid-cols-1 content-start gap-6 py-8 sm:py-12`}>
        <nav className="flex flex-wrap items-center gap-2">
          <a href="/" className="inline-flex h-10 w-fit items-center gap-2 rounded-lg border border-kumo-line px-4 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-fill/50"><ArrowLeftIcon size={16} className="rtl:rotate-180" />{t('Back to status')}</a>
          <a href="/incidents" className="inline-flex h-10 w-fit items-center gap-2 rounded-lg px-3 text-sm text-kumo-subtle no-underline transition-colors hover:bg-kumo-fill/50 hover:text-kumo-default"><MegaphoneIcon size={16} />{t('All announcements')}</a>
        </nav>
        {incident === undefined ? (
          <div className="flex justify-center py-20"><Loader /></div>
        ) : incident === null ? (
          <Empty icon={<MagnifyingGlassIcon size={48} />} title={t('Announcement not found')} description={t('It may have been removed.')} />
        ) : (
          <>
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <Text variant="heading" size="lg" as="h1"><span dir="auto">{incident.title}</span></Text>
                <StageBadge stage={incident.status} />
              </div>
              <p className="font-mono text-xs text-kumo-subtle">
                {t('Started') + ' ' + formatTime(incident.startAt)}{incident.endAt ? ' · ' + t('Resolved') + ' ' + formatTime(incident.endAt) : ''}
              </p>
            </div>
            {!!incident.affected?.length && (
              <div className="grid gap-2">
                <h2 className="text-sm font-medium text-kumo-subtle">{t('Affected services')}</h2>
                <AffectedList affected={incident.affected} />
              </div>
            )}
            <LayerCard>
              <LayerCard.Primary className="px-5 py-5 sm:px-6">
                <Timeline updates={incident.updates} />
              </LayerCard.Primary>
            </LayerCard>
          </>
        )}
      </main>
    </div>
  );
}
