import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Banner, Button, Empty, Input, InputArea, LayerCard, LayerDialog, Loader, Select, Switch, Text } from '@cloudflare/kumo';
import { CheckIcon, MagnifyingGlassIcon, MegaphoneIcon, PlusIcon, PushPinIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Incident, IncidentStage, Service } from '../types';
import { AffectedList, STAGES, StageBadge, Timeline } from '../components/Incidents';
import { formatTime } from '../components/common';
import { num } from '../format';
import { ConfirmButton, PageHeader, useToast } from './ui';
import { t, tItems, confirmDelete, isFa } from '../i18n';

const SEVERITY = { info: 'Info', warning: 'Warning', critical: t('Critical outage') };
const STAGE_ITEMS = Object.fromEntries(Object.entries(STAGES).map(([k, v]) => [k, v.label])) as Record<IncidentStage, string>;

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
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) api<Service[]>('/api/services').then(setServices).catch(() => setServices([]));
  }, [open]);

  useEffect(() => {
    if (open) {
      setServiceIds(incident?.affected?.map((s) => s.id) ?? []);
      setQuery('');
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
              {!incident && <Select label={t('Status')} value={stage} onValueChange={(v) => setStage((v as IncidentStage) ?? 'investigating')} items={tItems(STAGE_ITEMS)} />}
              <Select label={t('Severity')} value={severity} onValueChange={(v) => setSeverity((v as Incident['severity']) ?? 'warning')} items={tItems(SEVERITY)} />
            </div>
            <fieldset className="grid gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <legend className="text-sm font-medium">{t('Affected services')}</legend>
                <span className="text-xs text-kumo-subtle">{serviceIds.length ? `${num(serviceIds.length)} ${t('selected')}` : t('None')}</span>
              </div>
              {services.length > 8 && (
                <label className="flex h-8 items-center gap-2 rounded-md border border-kumo-line px-2.5 text-sm">
                  <MagnifyingGlassIcon size={14} className="text-kumo-subtle" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search services')} className="min-w-0 flex-1 bg-transparent outline-none" />
                </label>
              )}
              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                {services.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase())).map((s) => {
                  const on = serviceIds.includes(s.id);
                  return (
                    <button key={s.id} type="button" aria-pressed={on}
                      onClick={() => setServiceIds((ids) => (on ? ids.filter((x) => x !== s.id) : [...ids, s.id]))}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-kumo-line px-2.5 text-xs text-kumo-default transition-colors hover:bg-kumo-fill aria-pressed:border-kumo-brand aria-pressed:bg-kumo-brand/10">
                      {on && <CheckIcon size={12} weight="bold" />}
                      <span dir="auto">{s.name}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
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

  useEffect(() => {
    if (incident) {
      setStage(incident.status);
      setMessage('');
      setError('');
    }
  }, [incident]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!incident) return;
    setSaving(true);
    setError('');
    try {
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
        <LayerDialog.Title>{t('Post update')}</LayerDialog.Title>
        <LayerDialog.Description>{incident?.title}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="update-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Select label={t('Status')} value={stage} onValueChange={(v) => setStage((v as IncidentStage) ?? stage)} items={tItems(STAGE_ITEMS)} />
            <InputArea label={t('What changed')} required autoResize minRows={3} maxRows={10} value={message} onChange={(e) => setMessage(e.target.value)} />
          </form>
          {incident && <div className="mt-6 grid gap-3 border-t border-kumo-line pt-4">
            <Text bold>{t('Timeline')}</Text>
            <Timeline compact updates={incident.updates} />
          </div>}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="update-form" loading={saving}>{t('Post update')}</LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

export function IncidentsSection() {
  const toast = useToast();
  const [items, setItems] = useState<Incident[] | null>(null);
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
        action={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('New announcement')}</Button>}
      />
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<MegaphoneIcon size={48} />}
          title={t('No announcements')}
          description={t('Publish a notice when there is maintenance or an outage.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('New announcement')}</Button>}
        />
      ) : (
        <ul className="grid gap-3">
          {items.map((i) => {
            const latest = i.updates[i.updates.length - 1];
            return (
              <li key={i.id}>
                <LayerCard className={`border-s-4 ${STAGES[i.status].bar}`}>
                  <LayerCard.Primary className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="grid min-w-0 gap-1.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <a href={`/incidents/${i.id}`} target="_blank" rel="noreferrer" dir="auto"
                          className="truncate font-medium hover:underline">{i.title}</a>
                        <StageBadge stage={i.status} />
                        {i.isActive && <Badge variant="neutral"><PushPinIcon size={12} weight="fill" className="me-1 inline" />{t('Pinned')}</Badge>}
                      </div>
                      <AffectedList affected={i.affected} limit={6} />
                      {latest && <Text variant="secondary" size="sm" truncate><span dir="auto">{latest.message}</span></Text>}
                      <p className="font-mono text-xs text-kumo-subtle">
                        {num(i.updates.length)} {t(i.updates.length === 1 ? 'update' : 'updates')} · {t('last')} {formatTime(latest?.createdAt ?? i.startAt)}
                        {i.endAt ? ` · ${t('resolved')} ` + formatTime(i.endAt) : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <Button size="sm" variant="primary" onClick={() => setUpdating(i)}>{t('Post update')}</Button>
                      <Button size="sm" onClick={() => openDialog(i)}>{t('Edit')}</Button>
                      <ConfirmButton
                        title={confirmDelete(i.title)}
                        description={t('Its page and timeline are removed from the status page and from this list.')}
                        confirmLabel={t('Delete announcement')}
                        onConfirm={() => remove(i)}
                      >
                        {t('Delete')}
                      </ConfirmButton>
                    </div>
                  </LayerCard.Primary>
                </LayerCard>
              </li>
            );
          })}
        </ul>
      )}
      <IncidentDialog open={open} incident={editing} onClose={() => setOpen(false)} onSaved={load} />
      <UpdateDialog incident={updating} onClose={() => setUpdating(null)} onSaved={load} />
    </>
  );
}
