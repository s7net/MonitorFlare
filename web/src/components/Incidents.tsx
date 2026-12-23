import { Badge, LayerCard, Text } from '@cloudflare/kumo';
import { CaretRightIcon } from '@phosphor-icons/react';
import type { Incident, IncidentStage, IncidentUpdate } from '../types';
import { formatTime } from './common';
import { t } from '../i18n';

export const STAGES: Record<IncidentStage, { label: string; badge: 'error' | 'warning' | 'info' | 'success'; bar: string; dot: string }> = {
  investigating: { label: 'Investigating', badge: 'error', bar: 'border-s-kumo-danger', dot: 'bg-kumo-danger' },
  identified: { label: 'Identified', badge: 'warning', bar: 'border-s-kumo-warning', dot: 'bg-kumo-warning' },
  monitoring: { label: 'Monitoring', badge: 'info', bar: 'border-s-kumo-info', dot: 'bg-kumo-info' },
  resolved: { label: 'Resolved', badge: 'success', bar: 'border-s-kumo-success', dot: 'bg-kumo-success' },
};

export function StageBadge({ stage }: { stage: IncidentStage }) {
  return <Badge variant={STAGES[stage].badge} appearance="dot">{t(STAGES[stage].label)}</Badge>;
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
          {latest && <p dir="auto" className="line-clamp-2 whitespace-pre-wrap text-sm text-kumo-subtle">{latest.message}</p>}
          <p className="font-mono text-xs text-kumo-subtle">
            {latest ? t('Updated') + ' ' + formatTime(latest.createdAt) : formatTime(incident.startAt)}
          </p>
        </LayerCard.Primary>
      </LayerCard>
    </a>
  );
}

/** Status updates, newest first, on a vertical line. */
export function Timeline({ updates }: { updates: IncidentUpdate[] }) {
  const items = [...updates].reverse();
  return (
    <ol className="grid">
      {items.map((u, i) => (
        <li key={u.id} className="relative grid gap-1 ps-7 pb-6 last:pb-0">
          {i < items.length - 1 && <span aria-hidden className="absolute start-[5px] top-4 bottom-0 w-0.5 bg-kumo-line" />}
          <span aria-hidden className={`absolute start-0 top-1.5 size-3 rounded-full ring-4 ring-kumo-base ${STAGES[u.status].dot}`} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Text bold>{t(STAGES[u.status].label)}</Text>
            <time dateTime={u.createdAt} className="font-mono text-xs text-kumo-subtle">{formatTime(u.createdAt)}</time>
          </div>
          <p dir="auto" className="whitespace-pre-wrap text-sm">{u.message}</p>
        </li>
      ))}
    </ol>
  );
}
