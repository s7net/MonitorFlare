import { useCallback, useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Banner, Button, Empty, Input, InputArea, LayerDialog, Loader, Select, Switch, Text } from '@cloudflare/kumo';
import { ArchiveIcon, ArrowRightIcon, CaretDownIcon, CheckIcon, MegaphoneIcon, PlusIcon, PushPinIcon, XIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Incident, IncidentStage, IncidentUpdate, Service } from '../types';
import { AffectedList, STAGES, StageBadge, Timeline } from '../components/Incidents';
import { Pager, formatTime, usePage } from '../components/common';
import { num } from '../format';
import { ConfirmButton, PageHeader, useToast } from './ui';
import { t, tItems, confirmDelete, isFa } from '../i18n';

const SEVERITY = { info: 'Info', warning: 'Warning', critical: t('Critical outage') };
const StageLabel = ({ stage }: { stage: IncidentStage }) => (
  <span className="flex items-center gap-2"><span aria-hidden className={`size-2 shrink-0 rounded-full ${STAGES[stage].dot}`} />{t(STAGES[stage].label)}</span>
);

function StageSelect({ value, onChange }: { value: IncidentStage; onChange: (stage: IncidentStage) => void }) {
  return (
    <Select<IncidentStage> label={t('Status')} value={value} onValueChange={(v) => v && onChange(v)} renderValue={(v) => <StageLabel stage={v} />}>
      {(Object.keys(STAGES) as IncidentStage[]).map((s) => <Select.Option key={s} value={s}><StageLabel stage={s} /></Select.Option>)}
    </Select>
  );
}

/** Multi-select for many services: chosen ones as removable chips, the rest in a filterable list. */
function ServicePicker({ services, value, onChange }: { services: Service[]; value: string[]; onChange: Dispatch<SetStateAction<string[]>> }) {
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
      <div className="flex items-baseline justify-between gap-3">
        <span id="affected-label" className="text-sm font-medium">{t('Affected services')}</span>
        {chosen.length > 0 && (
          <button type="button" className="text-xs text-kumo-subtle hover:text-kumo-default" onClick={() => onChange([])}>{t('Clear')}</button>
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
          aria-labelledby="affected-label" aria-expanded={open} role="combobox"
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

function IncidentDialog({
  open,
  incident,
  onClose,
  onSaved,
}: {
  open: boolean;
  incident: Incident | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<Incident['severity']>('warning');
  const [isActive, setIsActive] = useState(true);
  const [stage, setStage] = useState<IncidentStage>('investigating');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) api<Service[]>('/api/services').then(setServices).catch(() => setServices([]));
  }, [open]);

  useEffect(() => {
    if (open) {
      setServiceIds(incident?.affected?.map((s) => s.id) ?? []);
      setTitle(incident?.title ?? '');
      setMessage(incident?.message ?? '');
      setSeverity(incident?.severity ?? 'warning');
      setIsActive(incident?.isActive ?? true);
      setStage('investigating');
      setError('');
    }
  }, [open, incident]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api(incident ? `/api/incidents/${incident.id}` : '/api/incidents', {
        method: incident ? 'PUT' : 'POST',
        json: incident ? { title: title.trim(), severity, isActive, serviceIds } : { title: title.trim(), message: message.trim(), severity, isActive, status: stage, serviceIds },
      });
      toast.success(incident ? t('Announcement saved') : t('Announcement published'));
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <LayerDialog.Root open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <LayerDialog.Content>
        <LayerDialog.Title>{incident ? t('Edit announcement') : t('New announcement')}</LayerDialog.Title>
        <LayerDialog.Body>
          <form id="incident-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Input label={t('Title')} required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Scheduled maintenance')} />
            {!incident && (
              <InputArea label={t('First update')} required autoResize minRows={3} maxRows={10} value={message} onChange={(e) => setMessage(e.target.value)} />
            )}
            <div className="grid gap-4 sm:grid-cols-2 [&_button]:w-full">
              {!incident && <StageSelect value={stage} onChange={setStage} />}
              <Select label={t('Severity')} value={severity} onValueChange={(v) => setSeverity((v as Incident['severity']) ?? 'warning')} items={tItems(SEVERITY)} />
            </div>
            <ServicePicker services={services} value={serviceIds} onChange={setServiceIds} />
            <label className="flex items-center justify-between gap-4 rounded-md border border-kumo-line px-3 py-2.5">
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{t('Pin to the status page')}</span>
                <span className="text-xs text-kumo-subtle">{t('Pinned announcements show under the overall status; the rest are in the history.')}</span>
              </span>
              <Switch checked={isActive} onCheckedChange={(v) => setIsActive(Boolean(v))} aria-label={t('Pin to the status page')} />
            </label>
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="incident-form" loading={saving}>
            {incident ? t('Save changes') : t('Publish announcement')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

function UpdateDialog({ incident, onClose, onSaved }: { incident: Incident | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [stage, setStage] = useState<IncidentStage>('investigating');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The update being corrected; null posts a new one.
  const [editing, setEditing] = useState<IncidentUpdate | null>(null);

  const reset = () => {
    setEditing(null);
    if (incident) setStage(incident.status);
    setMessage('');
    setError('');
  };
  useEffect(() => { if (incident) reset(); }, [incident]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!incident) return;
    setSaving(true);
    setError('');
    try {
      if (editing) {
        await api(`/api/incidents/${incident.id}/updates/${editing.id}`, { method: 'PUT', json: { status: stage, message: message.trim() } });
        toast.success(t('Update edited'));
        onSaved();
        onClose();
        return;
      }
      await api(`/api/incidents/${incident.id}/updates`, { method: 'POST', json: { status: stage, message: message.trim() } });
      toast.success(isFa ? `«${incident.title}»: ${t(STAGES[stage].label)}` : `${incident.title} marked ${STAGES[stage].label.toLowerCase()}`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <LayerDialog.Root open={Boolean(incident)} onOpenChange={(o) => !o && !saving && onClose()}>
      <LayerDialog.Content>
        <LayerDialog.Title>{t(editing ? 'Edit update' : 'Post update')}</LayerDialog.Title>
        <LayerDialog.Description>{incident?.title}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="update-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            {editing && <div className="flex items-center justify-between gap-3 rounded-lg bg-kumo-fill/50 px-3 py-2 text-sm">
              <span>{t('Editing an earlier update')}</span>
              <button type="button" onClick={reset} className="cursor-pointer font-medium underline-offset-4 hover:underline">{t('Cancel')}</button>
            </div>}
            <StageSelect value={stage} onChange={setStage} />
            <InputArea label={t('What changed')} required autoResize minRows={3} maxRows={10} value={message} onChange={(e) => setMessage(e.target.value)} />
          </form>
          {incident && <div className="mt-6 grid gap-3 border-t border-kumo-line pt-4">
            <Text bold>{t('Timeline')}</Text>
            <Timeline compact updates={incident.updates} onEdit={(u) => { setEditing(u); setStage(u.status); setMessage(u.message); setError(''); }} />
          </div>}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="update-form" loading={saving}>{t(editing ? 'Save changes' : 'Post update')}</LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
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

  return (
    <>
      <PageHeader
        title={t('Announcements')}
        description={t('Outage and maintenance notices with a status timeline. Pinned ones show on the status page.')}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant={archive ? 'secondary' : 'ghost'} icon={archive ? <ArrowRightIcon className="ltr:-scale-x-100" /> : <ArchiveIcon />}
              onClick={() => { setArchive((a) => !a); paged.setPage(1); }}>
              {archive ? t('Back to announcements') : <>{t('Archive')} <span className="tabular-nums text-kumo-subtle">{num(archived.length)}</span></>}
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
        <ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
          {paged.slice.map((i) => {
            const latest = i.updates[i.updates.length - 1];
            return (
              <li key={i.id}>
                <div className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="grid min-w-0 gap-1.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <a href={`/incidents/${i.id}`} target="_blank" rel="noreferrer" dir="auto"
                          className="truncate font-medium hover:underline">{i.title}</a>
                        <StageBadge stage={i.status} />
                        {i.isActive && <span className="inline-flex items-center gap-1 text-xs text-kumo-subtle"><PushPinIcon size={12} />{t('Pinned')}</span>}
                      </div>
                      <AffectedList affected={i.affected} limit={6} />
                      {latest && <Text variant="secondary" size="sm" truncate><span dir="auto">{latest.message}</span></Text>}
                      <p className="text-xs text-kumo-subtle">
                        {num(i.updates.length)} {t(i.updates.length === 1 ? 'update' : 'updates')} · {t('last')} {formatTime(latest?.createdAt ?? i.startAt)}
                        {i.endAt ? ` · ${t('resolved')} ` + formatTime(i.endAt) : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <Button size="sm" variant="primary" onClick={() => setUpdating(i)}>{t('Post update')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => openDialog(i)}>{t('Edit')}</Button>
                      <ConfirmButton
                        title={confirmDelete(i.title)}
                        description={t('Its page and timeline are removed from the status page and from this list.')}
                        confirmLabel={t('Delete announcement')}
                        onConfirm={() => remove(i)}
                      >
                        {t('Delete')}
                      </ConfirmButton>
                    </div>
                  </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={paged.page} pages={paged.pages} onPage={paged.setPage} />
      <IncidentDialog open={open} incident={editing} onClose={() => setOpen(false)} onSaved={load} />
      <UpdateDialog incident={updating} onClose={() => setUpdating(null)} onSaved={load} />
    </>
  );
}
