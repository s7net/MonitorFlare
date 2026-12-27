import { useEffect, useState } from 'react';
import { CaretRightIcon, CheckIcon, LinkIcon } from '@phosphor-icons/react';
import type { Incident, IncidentStage, IncidentUpdate } from '../types';
import { formatTime, timeAgo } from './common';
import { RichText } from './RichText';
import { plainText } from '../../../src/shared/rich-text';
import { updateHash } from '../../../src/shared/update-hash';
import { t } from '../i18n';
import { num } from '../format';

// Red means it is broken right now, orange and yellow that it is being looked into, blue and purple that a fix is on its way.
export const STAGES: Record<IncidentStage, { label: string; dot: string; text: string }> = {
  outage: { label: 'Major outage', dot: 'bg-kumo-danger', text: 'text-kumo-danger' },
  disrupted: { label: 'Disrupted', dot: 'bg-kumo-danger', text: 'text-kumo-danger' },
  degraded: { label: 'Slow or unstable', dot: 'bg-[#ea580c]', text: 'text-[#ea580c]' },
  investigating: { label: 'Investigating', dot: 'bg-[#ea580c]', text: 'text-[#ea580c]' },
  identified: { label: 'Identified', dot: 'bg-[#eab308]', text: 'text-[light-dark(#a16207,#eab308)]' },
  fixing: { label: 'Fix in progress', dot: 'bg-[#0891b2]', text: 'text-[#0891b2]' },
  // Part of the affected infrastructure is fixed, the rest is still being worked on.
  partial: { label: 'Partially resolved', dot: 'bg-[#8b5cf6]', text: 'text-[#8b5cf6]' },
  monitoring: { label: 'Monitoring', dot: 'bg-kumo-info', text: 'text-kumo-info' },
  maintenance: { label: 'Under maintenance', dot: 'bg-[light-dark(#475569,#94a3b8)]', text: 'text-[light-dark(#475569,#94a3b8)]' },
  resolved: { label: 'Resolved', dot: 'bg-kumo-success', text: 'text-kumo-success' },
};

export function StageBadge({ stage, large }: { stage: IncidentStage; large?: boolean }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-current/12 font-medium ${large ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs'} ${STAGES[stage].text}`}>
    <span aria-hidden className={`size-1.5 rounded-full ${STAGES[stage].dot}`} />{t(STAGES[stage].label)}
  </span>;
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
      {latest && <p dir="auto" className="line-clamp-2 whitespace-pre-wrap ps-[18px] text-sm leading-6 text-kumo-subtle">{plainText(latest.message)}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 ps-[18px]">
        <AffectedList affected={incident.affected} limit={4} />
        <span className="text-xs text-kumo-subtle">
          {latest ? t('Updated') + ' ' + timeAgo(latest.createdAt) : formatTime(incident.startAt)}
        </span>
      </div>
    </a>
  );
}

/** The update named after # in the address; #latest is always the newest one. */
function useLinkedUpdate(latest: string) {
  const [hash, setHash] = useState(location.hash.slice(1));
  useEffect(() => {
    const read = () => setHash(location.hash.slice(1));
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  const linked = hash === 'latest' ? latest : hash;
  // The highlight waits until the page has arrived.
  const [arrived, setArrived] = useState('');
  useEffect(() => {
    setArrived('');
    // The id differs from the hash, so the browser does not jump there by itself.
    const target = linked && document.getElementById(`update-${linked}`);
    if (target) return glideTo(target, () => setArrived(linked));
  }, [linked]);
  return arrived;
}

/** Scrolls to an element: starts slowly, gathers speed and brakes before it. Scrolling by hand stops it. */
function glideTo(target: HTMLElement, done: () => void) {
  const from = scrollY;
  const distance = () => Math.min(target.getBoundingClientRect().top + scrollY - 96, document.documentElement.scrollHeight - innerHeight) - from;
  const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.min(2200, 500 + 28 * Math.sqrt(Math.abs(distance())));
  const stops = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  let frame = 0, started = 0;
  const stop = () => { cancelAnimationFrame(frame); stops.forEach((e) => removeEventListener(e, finish)); };
  const finish = () => { stop(); done(); };
  const step = (now: number) => {
    started ||= now;
    const x = length ? Math.min(1, (now - started) / length) : 1;
    scrollTo({ top: from + distance() * (x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2), behavior: 'instant' });
    if (x < 1) frame = requestAnimationFrame(step); else finish();
  };
  stops.forEach((e) => addEventListener(e, finish, { passive: true }));
  frame = requestAnimationFrame(step);
  return stop;
}

/** A link to one update; choosing it also copies the full address. */
function UpdateLink({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => navigator.clipboard?.writeText(`${location.origin}${location.pathname}#${hash}`).then(() => setCopied(true), () => {});
  return (
    <a href={`#${hash}`} onClick={copy} title={t(copied ? 'Link copied' : 'Link to this update')} aria-label={t('Link to this update')}
      className="grid size-8 place-items-center rounded-md rtl:order-first rtl:-ms-2 rtl:-me-1 text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default focus-visible:outline-2">
      {copied ? <CheckIcon size={18} /> : <LinkIcon size={18} />}<span role="status" className="sr-only">{copied && t('Link copied')}</span>
    </a>
  );
}

/** Status updates, newest first: stage on the side, then the message and when it was posted. */
export function Timeline({ updates }: { updates: IncidentUpdate[] }) {
  const items = [...updates].reverse();
  const linked = useLinkedUpdate(items.length ? updateHash(items[0].id) : '');
  const posted = (u: IncidentUpdate) => (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-kumo-subtle">
      <span>{t('Posted')} <time dateTime={u.createdAt}>{timeAgo(u.createdAt)}</time> · {formatTime(u.createdAt)}</span>
    </p>
  );
  // A vertical line joins the updates, newest on top and marked as the latest.
  return (
    <ol className="relative">
      {items.map((u, i) => (
        <li key={u.id} id={`update-${updateHash(u.id)}`} className="relative isolate grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-4 pb-8 last:pb-0">
          {i < items.length - 1 && <span aria-hidden className="absolute start-[9px] top-6 bottom-0 w-px bg-kumo-line" />}
          <span aria-hidden className="relative z-[1] mt-0.5 grid size-5 sm:mt-1 place-items-center rounded-full bg-kumo-base">
            {i === 0 && <span className={`absolute inset-0 rounded-full opacity-20 ${STAGES[u.status].dot}`} />}
            <span className={`relative rounded-full ${STAGES[u.status].dot} ${i === 0 ? 'size-2.5' : 'size-2 opacity-60'}`} />
          </span>
          <div className="relative grid min-w-0 gap-1.5">
            {linked === updateHash(u.id) && <span aria-hidden className={`mf-linked absolute -inset-x-3 -inset-y-2 -z-10 rounded-xl ${STAGES[u.status].dot}`} />}
            <p className={`-my-1 flex flex-wrap items-center gap-2 text-base font-semibold sm:-my-0.5 sm:text-lg ${STAGES[u.status].text}`}>
              <span className={linked === updateHash(u.id) ? 'mf-wave' : undefined}>{t(STAGES[u.status].label)}</span>
              <UpdateLink hash={updateHash(u.id)} />
              {i === 0 && <a href="#latest" className="rounded-md bg-kumo-fill px-1.5 py-0.5 text-xs font-medium text-kumo-default no-underline hover:underline focus-visible:outline-2">{t('Latest')}</a>}
            </p>
            <RichText text={u.message} className={`leading-7 ${i === 0 ? 'text-base text-kumo-default' : 'text-sm text-kumo-subtle'}`} />
            {posted(u)}
          </div>
        </li>
      ))}
    </ol>
  );
}
