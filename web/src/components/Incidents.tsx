import { Badge } from '@cloudflare/kumo';
import { CaretRightIcon } from '@phosphor-icons/react';
import type { Incident, IncidentStage, IncidentUpdate } from '../types';
import { formatTime, timeAgo } from './common';
import { t } from '../i18n';
import { num } from '../format';

export const STAGES: Record<IncidentStage, { label: string; badge: 'error' | 'warning' | 'info' | 'success'; bar: string; dot: string; text: string }> = {
  investigating: { label: 'Investigating', badge: 'error', bar: 'border-s-kumo-danger', dot: 'bg-kumo-danger', text: 'text-kumo-danger' },
  identified: { label: 'Identified', badge: 'warning', bar: 'border-s-kumo-warning', dot: 'bg-kumo-warning', text: 'text-kumo-warning' },
  // Part of the affected infrastructure is fixed, the rest is still being worked on.
  partial: { label: 'Partially resolved', badge: 'info', bar: 'border-s-[#8b5cf6]', dot: 'bg-[#8b5cf6]', text: 'text-[#8b5cf6]' },
  monitoring: { label: 'Monitoring', badge: 'info', bar: 'border-s-kumo-info', dot: 'bg-kumo-info', text: 'text-kumo-info' },
  resolved: { label: 'Resolved', badge: 'success', bar: 'border-s-kumo-success', dot: 'bg-kumo-success', text: 'text-kumo-success' },
};

export function StageBadge({ stage }: { stage: IncidentStage }) {
  // Kumo has no purple badge, so "partially resolved" draws its own in the same shape.
  if (stage === 'partial') return <span className="inline-flex items-center gap-1.5 rounded-full bg-[#8b5cf6]/12 px-2 py-0.5 text-xs font-medium text-[#8b5cf6]">
    <span aria-hidden className="size-1.5 rounded-full bg-[#8b5cf6]" />{t(STAGES[stage].label)}
  </span>;
  return <Badge variant={STAGES[stage].badge} appearance="dot">{t(STAGES[stage].label)}</Badge>;
}

/** Chips naming the affected services; `limit` folds the rest into "+n". */
export function AffectedList({ affected, limit }: { affected?: Incident['affected']; limit?: number }) {
  if (!affected?.length) return null;
  const shown = limit ? affected.slice(0, limit) : affected;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label={t('Affected services')}>
      {shown.map((s) => (
        <li key={s.id} dir="auto" className="rounded-md bg-kumo-fill px-2 py-0.5 text-xs text-kumo-default">{s.name}</li>
      ))}
      {affected.length > shown.length && <li className="text-xs text-kumo-subtle">+{num(affected.length - shown.length)}</li>}
    </ul>
  );
}

/** One announcement as a row of a bordered list: stage color, title, latest update; links to its own page. */
export function IncidentCard({ incident }: { incident: Incident }) {
  const latest = incident.updates[incident.updates.length - 1];
  const stage = STAGES[incident.status];
  return (
    <a href={`/incidents/${incident.id}`}
      className="group grid gap-2 px-4 py-4 no-underline transition-colors hover:bg-kumo-fill/40 focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${stage.dot}`} />
        <h3 dir="auto" className="min-w-0 truncate font-medium text-kumo-default">{incident.title}</h3>
        <span className={`shrink-0 text-xs font-medium ${stage.text}`}>{t(stage.label)}</span>
        <CaretRightIcon size={14} className="ms-auto shrink-0 text-kumo-subtle transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
      </div>
      {latest && <p dir="auto" className="line-clamp-2 whitespace-pre-wrap ps-[18px] text-sm leading-6 text-kumo-subtle">{latest.message}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 ps-[18px]">
        <AffectedList affected={incident.affected} limit={4} />
        <span className="text-xs text-kumo-subtle">
          {latest ? t('Updated') + ' ' + timeAgo(latest.createdAt) : formatTime(incident.startAt)}
        </span>
      </div>
    </a>
  );
}

/** Status updates, newest first: stage on the side, then the message and when it was posted. */
export function Timeline({ updates, compact = false, onEdit }: { updates: IncidentUpdate[]; compact?: boolean; onEdit?: (u: IncidentUpdate) => void }) {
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
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-kumo-subtle">
              <span>{t('Posted')} <time dateTime={u.createdAt}>{timeAgo(u.createdAt)}</time> · {formatTime(u.createdAt)}</span>
              {onEdit && <button type="button" onClick={() => onEdit(u)} className="cursor-pointer font-medium text-kumo-default underline-offset-4 hover:underline">{t('Edit')}</button>}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
