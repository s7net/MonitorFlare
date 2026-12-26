import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react';
import { Button, Empty, Input, Loader, Switch, Tooltip } from '@cloudflare/kumo';
import { ArchiveIcon, ArrowRightIcon, CaretDownIcon, CheckIcon, MegaphoneIcon, PencilSimpleIcon, PlusIcon, TrashIcon, XIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Incident, IncidentStage, IncidentUpdate, Service } from '../types';
import { AffectedList, STAGES, StageBadge } from '../components/Incidents';
import { Pager, formatTime, usePage } from '../components/common';
import { num } from '../format';
import { RichText } from '../components/RichText';
import { plainText } from '../../../src/shared/rich-text';
import { RichEditor } from './RichEditor';
import { ConfirmButton, FormFooter, FormHeader, FormRow, PageHeader, useToast } from './ui';
import { t, confirmDelete, isFa } from '../i18n';

const SEVERITY = { info: 'Info', warning: 'Warning', critical: 'Critical outage' };
const SEVERITY_DOT = { info: 'bg-kumo-info', warning: 'bg-[#eab308]', critical: 'bg-kumo-danger' };
// A first draft for each status, to be finished by hand.
const READY: Record<IncidentStage, string> = {
  outage: 'The service is not available right now. We are working on it and will post the next update here.',
  disrupted: 'Part of the service is not working. We are working on it and will post the next update here.',
  degraded: 'The service is up, but slower than usual. We are looking for the cause.',
  investigating: 'We have reports of a problem and are investigating.',
  identified: 'We found the cause and are preparing a fix.',
  fixing: 'We are applying the fix. You may see short interruptions until it is done.',
  partial: 'Part of the service is working again. We are still working on the rest.',
  monitoring: 'The fix is in place. We are watching the service to be sure it stays stable.',
  maintenance: 'Maintenance is under way. The service may be unavailable for short periods.',
  resolved: 'The problem is solved and the service works normally. Thank you for your patience.',
};

/** All statuses as cards, each with its own color. */
function StageCards({ value, onChange }: { value: IncidentStage; onChange: (stage: IncidentStage) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 text-sm font-medium">{t('Status')}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {(Object.keys(STAGES) as IncidentStage[]).map((s) => (
          <label key={s} className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-kumo-line bg-kumo-base px-4 py-3.5 text-sm font-medium transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
            <input type="radio" name="stage" className="sr-only" checked={value === s} onChange={() => onChange(s)} />
            <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${STAGES[s].dot}`} />{t(STAGES[s].label)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The announcement as visitors will read it, under its timeline as a wall: one cell for each update, `on` marks the one being written. */
function Preview({ cells, stage, title, message, time, children }: {
  cells: { id: string; stage: IncidentStage; on: boolean }[]; stage: IncidentStage; title?: string; message: string; time: string; children?: ReactNode;
}) {
  return (
    <div className="grid gap-6 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white [color-scheme:dark] xl:sticky xl:top-20">
      <div aria-hidden dir="ltr" className="flex h-14 gap-[3px]">
        {Array.from({ length: Math.max(0, 30 - cells.length) }, (_, i) => <span key={i} className="flex-1 rounded-[2px] bg-white/10" />)}
        {cells.slice(-30).map((c) => <span key={c.id} className={`flex-1 rounded-[2px] transition-colors duration-300 ${STAGES[c.stage].dot} ${c.on ? '' : 'opacity-35'}`} />)}
      </div>
      <div className="grid min-w-0 gap-3">
        {title !== undefined && <p dir="auto" className={`text-xl font-medium break-words ${title ? '' : 'text-white/40'}`}>{title || t('Scheduled maintenance')}</p>}
        <p className={`flex items-center gap-2.5 font-medium ${title === undefined ? 'text-xl' : 'text-sm'}`}><span aria-hidden className={`size-2.5 shrink-0 rounded-full ${STAGES[stage].dot}`} />{t(STAGES[stage].label)}</p>
        {message ? <RichText text={message} className="max-h-80 overflow-y-auto text-sm leading-7 text-white/85" />
          : <p className="text-sm leading-7 text-white/40">{t('Your text shows here as you write.')}</p>}
        {children}
        <p className="text-xs text-white/60">{time}</p>
      </div>
    </div>
  );
}

/** Multi-select for many services: chosen ones as removable chips, the rest in a filterable list. */
export function ServicePicker({ services, value, onChange }: { services: Service[]; value: string[]; onChange: Dispatch<SetStateAction<string[]>> }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const chosen = value.map((id) => services.find((s) => s.id === id)).filter((s): s is Service => !!s);
  const q = query.trim().toLowerCase();
  const matches = services.filter((s) => s.name.toLowerCase().includes(q) || (s.groupName ?? '').toLowerCase().includes(q));
  const toggle = (id: string) => onChange((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  return (
    <div ref={box} className="grid gap-1.5" onKeyDown={(e) => e.key === 'Escape' && open && (e.stopPropagation(), setOpen(false))}>
      <div className="flex items-baseline justify-between gap-3 empty:hidden">
        {chosen.length > 0 && (
          <button type="button" className="ms-auto cursor-pointer text-xs text-kumo-subtle hover:text-kumo-default" onClick={() => onChange([])}>{t('Clear')}</button>
        )}
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-kumo-line bg-kumo-base px-2 py-1.5 focus-within:border-kumo-brand"
        onClick={() => setOpen(true)}>
        {chosen.map((s) => (
          <span key={s.id} className="inline-flex h-6 items-center gap-1 rounded bg-kumo-fill ps-2 pe-1 text-xs">
            <span dir="auto">{s.name}</span>
            <button type="button" aria-label={`${t('Remove')} ${s.name}`} className="grid size-4 place-items-center rounded text-kumo-subtle hover:bg-kumo-line hover:text-kumo-default"
              onClick={(e) => { e.stopPropagation(); toggle(s.id); }}>
              <XIcon size={10} weight="bold" />
            </button>
          </span>
        ))}
        <input value={query} onChange={(e) => { setQuery(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          aria-label={t('Affected services')} aria-expanded={open} role="combobox"
          placeholder={chosen.length ? '' : t('Choose services')} className="h-6 min-w-24 flex-1 bg-transparent text-sm outline-none" />
        <CaretDownIcon size={14} className={`shrink-0 text-kumo-subtle transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>
      {open && (
        <ul role="listbox" aria-multiselectable className="max-h-56 overflow-y-auto rounded-md border border-kumo-line bg-kumo-base py-1 shadow-sm">
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-kumo-subtle">{t('No matching services')}</li>}
          {matches.map((s) => {
            const on = value.includes(s.id);
            return (
              <li key={s.id} role="option" aria-selected={on}>
                <button type="button" onClick={() => toggle(s.id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm hover:bg-kumo-fill">
                  <span className={`grid size-4 shrink-0 place-items-center rounded-sm border ${on ? 'border-kumo-brand bg-kumo-brand text-white' : 'border-kumo-line'}`}>
                    {on && <CheckIcon size={10} weight="bold" />}
                  </span>
                  <span dir="auto" className="min-w-0 flex-1 truncate">{s.name}</span>
                  {s.groupName && <span className="shrink-0 text-xs text-kumo-subtle">{s.groupName}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Writes a new announcement or edits one; its updates are edited in UpdateForm. */
function IncidentForm({ incident, onClose, onSaved }: { incident: Incident | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const top = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(incident?.title ?? '');
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<Incident['severity']>(incident?.severity ?? 'warning');
  const [isActive, setIsActive] = useState(incident?.isActive ?? true);
  const [stage, setStage] = useState<IncidentStage>('investigating');
  const [serviceIds, setServiceIds] = useState<string[]>(incident?.affected?.map((s) => s.id) ?? []);
  const [services, setServices] = useState<Service[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);
  useEffect(() => { api<Service[]>('/api/services').then(setServices).catch(() => {}); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const shared = { title: title.trim(), severity, isActive, serviceIds };
      await api(incident ? `/api/incidents/${incident.id}` : '/api/incidents', {
        method: incident ? 'PUT' : 'POST', json: incident ? shared : { ...shared, message: message.trim(), status: stage },
      });
      toast.success(incident ? t('Announcement saved') : t('Announcement published'));
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  const latest = incident?.updates[incident.updates.length - 1];
  const affected = serviceIds.map((id) => services.find((s) => s.id === id)?.name).filter(Boolean);

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to announcements')} title={incident ? t('Edit announcement') : t('New announcement')} disabled={saving} onClose={onClose}
        subtitle={incident ? t('To change its status or text, use Post update in the list.') : t('It appears on the status page as soon as you publish it.')} />

      {!incident && <StageCards value={stage} onChange={setStage} />}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          <FormRow title={incident ? t('Title') : t('Title and text')} hint={t('Visitors read this on the status page.')}>
            <Input label={t('Title')} required autoFocus={!incident} dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Scheduled maintenance')} />
            {!incident && <RichEditor label={t('First update')} initial="" ready={t(READY[stage])} onChange={setMessage} />}
          </FormRow>
          <FormRow title={t('Severity')} hint={t('For your own records. Visitors do not see it.')}>
            <div role="radiogroup" aria-label={t('Severity')} className="grid gap-2 sm:grid-cols-3">
              {(Object.keys(SEVERITY) as Incident['severity'][]).map((s) => (
                <label key={s} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-kumo-line px-3 py-2.5 text-sm font-medium transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
                  <input type="radio" name="severity" className="sr-only" checked={severity === s} onChange={() => setSeverity(s)} />
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[s]}`} />{t(SEVERITY[s])}
                </label>
              ))}
            </div>
          </FormRow>
          <FormRow title={t('Affected services')} hint={t('Optional. Named on the announcement.')}>
            <ServicePicker services={services} value={serviceIds} onChange={setServiceIds} />
          </FormRow>
          <FormRow title={t('Pin to the status page')} hint={t('Pinned announcements show under the overall status; the rest are in the history.')}>
            <Switch label={isActive ? t('Pinned') : t('Not pinned')} checked={isActive} onCheckedChange={(v) => setIsActive(Boolean(v))} />
          </FormRow>
        </div>

        <Preview stage={latest?.status ?? stage} title={title.trim()} message={latest?.message ?? message.trim()} time={latest ? formatTime(latest.createdAt) : t('Now')}
          cells={incident ? incident.updates.map((u) => ({ id: u.id, stage: u.status, on: u === latest })) : [{ id: 'new', stage, on: true }]}>
          {affected.length > 0 && <ul className="flex flex-wrap gap-1.5">{affected.map((name, i) => <li key={i} dir="auto" className="rounded-md bg-white/10 px-2 py-0.5 text-xs">{name}</li>)}</ul>}
        </Preview>
      </div>

      <FormFooter error={error} saving={saving} disabled={!title.trim() || (!incident && !message.trim())} onClose={onClose}
        label={incident ? t('Save changes') : t('Publish announcement')} />
    </form>
  );
}

/** Posting an update, or correcting one already on the timeline. A page of its own, laid out like the service form. */
function UpdateForm({ incident, onClose, onSaved }: { incident: Incident; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const top = useRef<HTMLFormElement>(null);
  // The update being corrected; null posts a new one.
  const [editing, setEditing] = useState<IncidentUpdate | null>(null);
  const [stage, setStage] = useState<IncidentStage>(incident.status);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);
  // Choosing an update moves the page only if the editor is out of sight, and gently.
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => { if (editing) editor.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [editing]);

  const pick = (u: IncidentUpdate | null) => {
    setEditing(u);
    setStage(u?.status ?? incident.status);
    setMessage(u?.message ?? '');
    setError('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api(`/api/incidents/${incident.id}/updates${editing ? `/${editing.id}` : ''}`, { method: editing ? 'PUT' : 'POST', json: { status: stage, message: message.trim() } });
      toast.success(editing ? t('Update edited') : isFa ? `«${incident.title}»: ${t(STAGES[stage].label)}` : `${incident.title} marked ${STAGES[stage].label.toLowerCase()}`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  // The timeline as it will be: the last cell is the new update, or the edited one takes its new color.
  const cells = [...incident.updates.map((u) => ({ id: u.id, stage: u.id === editing?.id ? stage : u.status, on: u.id === editing?.id })),
    ...(editing ? [] : [{ id: 'new', stage, on: true }])];

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to announcements')} title={t(editing ? 'Edit update' : 'Post update')} subtitle={incident.title} disabled={saving} onClose={onClose} />

      <StageCards value={stage} onChange={setStage} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          <FormRow title={t('What changed')} hint={t('Visitors read this on the status page.')}>
            <div ref={editor} className="scroll-mt-24 scroll-mb-24">
              <RichEditor key={editing?.id ?? 'new'} label={t('What changed')} initial={editing?.message ?? ''} ready={t(READY[stage])} autoFocus={!!editing} onChange={setMessage} />
            </div>
          </FormRow>
          <FormRow title={t('Timeline')} hint={t('Choose an earlier update to correct it.')}>
            <ol className="-mx-3 grid gap-1">
              {[...incident.updates].reverse().map((u) => (
                <li key={u.id}>
                  <button type="button" aria-pressed={editing?.id === u.id} onClick={() => pick(u)}
                    className="group grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 rounded-lg px-3 py-3 text-start transition-colors hover:bg-kumo-fill/50 focus-visible:outline-2 aria-pressed:bg-kumo-fill">
                    <span aria-hidden className={`mt-1.5 size-2 rounded-full ${STAGES[u.status].dot}`} />
                    <span className="grid min-w-0 gap-1">
                      <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">{t(STAGES[u.status].label)}
                        <span className="text-xs font-normal text-kumo-subtle">{formatTime(u.createdAt)}</span></span>
                      <span dir="auto" className="line-clamp-2 text-[13px] leading-6 break-words text-kumo-subtle">{plainText(u.message)}</span>
                    </span>
                    <PencilSimpleIcon size={16} aria-label={t('Edit')} className="mt-0.5 text-kumo-subtle group-hover:text-kumo-default" />
                  </button>
                </li>
              ))}
            </ol>
          </FormRow>
        </div>

        <Preview cells={cells} stage={stage} message={message.trim()} time={editing ? formatTime(editing.createdAt) : t('Now')} />
      </div>

      <FormFooter error={error} saving={saving} disabled={!message.trim()} label={t(editing ? 'Save changes' : 'Post update')} onClose={onClose}
        extra={editing && <Button type="button" variant="ghost" className="me-auto" icon={<PlusIcon />} disabled={saving} onClick={() => pick(null)}>{t('Post a new update instead')}</Button>} />
    </form>
  );
}

export function IncidentsSection() {
  const toast = useToast();
  const [items, setItems] = useState<Incident[] | null>(null);
  // Pinned announcements are the working list; unpinned ones move to the archive.
  const [archive, setArchive] = useState(false);
  const archived = (items ?? []).filter((i) => !i.isActive);
  const shown = (items ?? []).filter((i) => i.isActive !== archive);
  const paged = usePage(shown);
  const [editing, setEditing] = useState<Incident | null>(null);
  const [open, setOpen] = useState(false);
  const [updating, setUpdating] = useState<Incident | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<Incident[]>('/api/admin/incidents'));
    } catch (err) {
      toast.error(t('Could not load incidents'), errorMessage(err));
      setItems((i) => i ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const openDialog = (i: Incident | null) => {
    setEditing(i);
    setOpen(true);
  };

  const remove = async (i: Incident) => {
    try {
      await api(`/api/incidents/${i.id}`, { method: 'DELETE' });
      toast.success(`${i.title} deleted`);
      load();
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  if (open) return <IncidentForm incident={editing} onClose={() => setOpen(false)} onSaved={load} />;
  if (updating) return <UpdateForm incident={updating} onClose={() => setUpdating(null)} onSaved={load} />;

  return (
    <>
      <PageHeader
        title={t('Announcements')}
        description={t('Outage and maintenance notices with a status timeline. Pinned ones show on the status page.')}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant={archive ? 'secondary' : 'ghost'} icon={archive ? <ArrowRightIcon className="ltr:-scale-x-100" /> : <ArchiveIcon />}
              onClick={() => { setArchive((a) => !a); paged.setPage(1); }}>
              {archive ? t('Back to announcements') : <>{t('Archive')} <span className="text-kumo-subtle">{num(archived.length)}</span></>}
            </Button>
            <Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('New announcement')}</Button>
          </div>
        }
      />
      {archive && <p className="-mt-2 mb-4 text-sm text-kumo-subtle">{t('Unpinned announcements. Pin one again to bring it back to the list.')}</p>}
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length > 0 && shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-kumo-line px-5 py-10 text-center text-sm text-kumo-subtle">
          {archive ? t('The archive is empty.') : t('No pinned announcements. Unpinned ones are in the archive.')}
        </p>
      ) : items.length === 0 ? (
        <Empty
          icon={<MegaphoneIcon size={48} />}
          title={t('No announcements')}
          description={t('Publish a notice when there is maintenance or an outage.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('New announcement')}</Button>}
        />
      ) : (
        <ul className="grid gap-4">
          {paged.slice.map((i) => {
            const latest = i.updates[i.updates.length - 1];
            return (
              <li key={i.id} className="min-w-0 rounded-xl border border-kumo-line">
                <div className="grid gap-3 p-4 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                      <StageBadge stage={i.status} large />
                      <span className="flex flex-wrap gap-x-3 text-sm text-kumo-subtle">
                        <bdi>{formatTime(latest?.createdAt ?? i.startAt)}</bdi><bdi>{num(i.updates.length)} {t(i.updates.length === 1 ? 'update' : 'updates')}</bdi>
                        {i.endAt && <bdi>{t('resolved')} {formatTime(i.endAt)}</bdi>}
                      </span>
                    </div>
                    <div className="flex shrink-0 gap-0.5 [&_button:hover]:text-kumo-default [&_button]:text-kumo-subtle">
                      <Tooltip content={t('Edit')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />} aria-label={`${t('Edit')} ${i.title}`} onClick={() => openDialog(i)} />} />
                      <ConfirmButton variant="ghost" size="base" icon={<TrashIcon size={20} />} label={`${t('Delete')} ${i.title}`}
                        title={confirmDelete(i.title)}
                        description={t('Its page and timeline are removed from the status page and from this list.')}
                        confirmLabel={t('Delete announcement')}
                        onConfirm={() => remove(i)}>{t('Delete')}</ConfirmButton>
                    </div>
                  </div>
                  <a href={`/incidents/${i.id}`} target="_blank" rel="noreferrer" dir="auto"
                    className="text-xl leading-snug font-semibold break-words text-kumo-default no-underline underline-offset-4 hover:underline">{i.title}</a>
                  {latest && <p dir="auto" className="line-clamp-2 text-[15px] leading-7 text-kumo-subtle">{plainText(latest.message)}</p>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-line px-4 py-3 sm:px-6">
                  <AffectedList affected={i.affected} limit={6} />
                  <Button className="ms-auto" variant="primary" onClick={() => setUpdating(i)}>{t('Post update')}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={paged.page} pages={paged.pages} onPage={paged.setPage} />
    </>
  );
}
