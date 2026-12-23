import { Badge, LayerCard, Text } from '@cloudflare/kumo';
import { CaretRightIcon } from '@phosphor-icons/react';
import type { Incident, IncidentStage, IncidentUpdate } from '../types';
import { formatTime, timeAgo } from './common';
import { t } from '../i18n';
import { num } from '../format';

export const STAGES: Record<IncidentStage, { label: string; badge: 'error' | 'warning' | 'info' | 'success'; bar: string; dot: string; text: string }> = {
  investigating: { label: 'Investigating', badge: 'error', bar: 'border-s-kumo-danger', dot: 'bg-kumo-danger', text: 'text-kumo-danger' },
  identified: { label: 'Identified', badge: 'warning', bar: 'border-s-kumo-warning', dot: 'bg-kumo-warning', text: 'text-kumo-warning' },
  monitoring: { label: 'Monitoring', badge: 'info', bar: 'border-s-kumo-info', dot: 'bg-kumo-info', text: 'text-kumo-info' },
  resolved: { label: 'Resolved', badge: 'success', bar: 'border-s-kumo-success', dot: 'bg-kumo-success', text: 'text-kumo-success' },
};

export function StageBadge({ stage }: { stage: IncidentStage }) {
  return <Badge variant={STAGES[stage].badge} appearance="dot">{t(STAGES[stage].label)}</Badge>;
}

/** Chips naming the affected services; `limit` folds the rest into "+n". */
export function AffectedList({ affected, limit }: { affected?: Incident['affected']; limit?: number }) {
  if (!affected?.length) return null;
  const shown = limit ? affected.slice(0, limit) : affected;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label={t('Affected services')}>
      {shown.map((s) => (
        <li key={s.id} dir="auto" className="rounded-md border border-kumo-line bg-kumo-base px-2 py-0.5 text-xs text-kumo-default">{s.name}</li>
      ))}
      {affected.length > shown.length && <li className="text-xs text-kumo-subtle">+{num(affected.length - shown.length)}</li>}
    </ul>
  );
}

/** One announcement: colored by its current stage, links to its own page. */
export function IncidentCard({ incident }: { incident: Incident }) {
  const latest = incident.updates[incident.updates.length - 1];
  return (
    <a href={`/incidents/${incident.id}`} className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2">
      <LayerCard className={`border-s-4 ${STAGES[incident.status].bar}`}>
        <LayerCard.Primary className="grid gap-2 px-5 py-4">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <Text bold as="h2"><span dir="auto" className="group-hover:underline">{incident.title}</span></Text>
            <div className="flex shrink-0 items-center gap-2">
              <StageBadge stage={incident.status} />
              <CaretRightIcon size={16} className="text-kumo-subtle rtl:rotate-180" />
            </div>
          </div>
          <AffectedList affected={incident.affected} limit={4} />
          {latest && <p dir="auto" className="line-clamp-2 whitespace-pre-wrap text-sm text-kumo-subtle">{latest.message}</p>}
          <p className="font-mono text-xs text-kumo-subtle">
            {latest ? t('Updated') + ' ' + formatTime(latest.createdAt) : formatTime(incident.startAt)}
          </p>
        </LayerCard.Primary>
      </LayerCard>
    </a>
  );
}

/** Status updates, newest first: stage on the side, then the message and when it was posted. */
export function Timeline({ updates, compact = false }: { updates: IncidentUpdate[]; compact?: boolean }) {
  const items = [...updates].reverse();
  return (
    <ol className="divide-y divide-kumo-line">
      {items.map((u) => (
        <li key={u.id} className={`grid gap-x-6 gap-y-1 py-4 first:pt-0 last:pb-0 ${compact ? '' : 'sm:grid-cols-[9rem_minmax(0,1fr)]'}`}>
          <p className={`flex items-center gap-2 text-sm font-semibold ${STAGES[u.status].text}`}>
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${STAGES[u.status].dot}`} />
            {t(STAGES[u.status].label)}
          </p>
          <div className="grid min-w-0 gap-1.5">
            <p dir="auto" className="whitespace-pre-wrap text-sm leading-6 text-kumo-default">{u.message}</p>
            <p className="text-xs text-kumo-subtle">
              {t('Posted')} <time dateTime={u.createdAt}>{timeAgo(u.createdAt)}</time> · {formatTime(u.createdAt)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
