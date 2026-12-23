import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Banner, Button, Checkbox, Empty, Input, InputArea, LayerCard, LayerDialog, Loader, Select, Text } from '@cloudflare/kumo';
import { MegaphoneIcon, PlusIcon, PushPinIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Incident, IncidentStage } from '../types';
import { STAGES, StageBadge, Timeline } from '../components/Incidents';
import { formatTime } from '../components/common';
import { num } from '../format';
import { ConfirmButton, PageHeader, useToast } from './ui';

const SEVERITY = { info: 'Info', warning: 'Warning', critical: 'Critical outage' };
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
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
        json: incident ? { title: title.trim(), severity, isActive } : { title: title.trim(), message: message.trim(), severity, isActive, status: stage },
      });
      toast.success(incident ? 'Announcement saved' : 'Announcement published');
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
        <LayerDialog.Title>{incident ? 'Edit announcement' : 'New announcement'}</LayerDialog.Title>
        <LayerDialog.Description>Pinned announcements show under the overall status; the rest are in the history.</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="incident-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Scheduled maintenance" />
            {!incident && <>
              <InputArea label="First update" required autoResize minRows={4} maxRows={12} value={message} onChange={(e) => setMessage(e.target.value)} />
              <Select label="Status" value={stage} onValueChange={(v) => setStage((v as IncidentStage) ?? 'investigating')} items={STAGE_ITEMS} />
            </>}
            <Select label="Severity" value={severity} onValueChange={(v) => setSeverity((v as Incident['severity']) ?? 'warning')} items={SEVERITY} />
            <Checkbox label="Pin to the status page" checked={isActive} onCheckedChange={(v) => setIsActive(Boolean(v))} />
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel="Cancel">
          <LayerDialog.Action type="submit" form="incident-form" loading={saving}>
            {incident ? 'Save changes' : 'Publish announcement'}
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
      toast.success(`${incident.title} marked ${STAGES[stage].label.toLowerCase()}`);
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
        <LayerDialog.Title>Post update</LayerDialog.Title>
        <LayerDialog.Description>{incident?.title}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="update-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Select label="Status" value={stage} onValueChange={(v) => setStage((v as IncidentStage) ?? stage)} items={STAGE_ITEMS} />
            <InputArea label="What changed" required autoResize minRows={3} maxRows={10} value={message} onChange={(e) => setMessage(e.target.value)} />
          </form>
          {incident && <div className="mt-6 grid gap-3 border-t border-kumo-line pt-4">
            <Text bold>Timeline</Text>
            <Timeline updates={incident.updates} />
          </div>}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel="Cancel">
          <LayerDialog.Action type="submit" form="update-form" loading={saving}>Post update</LayerDialog.Action>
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
      toast.error('Could not load incidents', errorMessage(err));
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
      toast.error('Delete failed', errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Outage and maintenance notices with a status timeline. Pinned ones show on the status page."
        action={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>New announcement</Button>}
      />
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<MegaphoneIcon size={48} />}
          title="No announcements"
          description="Publish a notice when there is maintenance or an outage."
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>New announcement</Button>}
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
                        {i.isActive && <Badge variant="neutral"><PushPinIcon size={12} weight="fill" className="me-1 inline" />Pinned</Badge>}
                      </div>
                      {latest && <Text variant="secondary" size="sm" truncate><span dir="auto">{latest.message}</span></Text>}
                      <p className="font-mono text-xs text-kumo-subtle">
                        {num(i.updates.length)} {i.updates.length === 1 ? 'update' : 'updates'} · last {formatTime(latest?.createdAt ?? i.startAt)}
                        {i.endAt ? ' · resolved ' + formatTime(i.endAt) : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <Button size="sm" variant="primary" onClick={() => setUpdating(i)}>Post update</Button>
                      <Button size="sm" onClick={() => openDialog(i)}>Edit</Button>
                      <ConfirmButton
                        title={`Delete “${i.title}”?`}
                        description="Its page and timeline are removed from the status page and from this list."
                        confirmLabel="Delete announcement"
                        onConfirm={() => remove(i)}
                      >
                        Delete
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
