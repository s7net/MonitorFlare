import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Banner, Button, Checkbox, Empty, Input, InputArea, LayerCard, LayerDialog, Loader, Select, Table, Text } from '@cloudflare/kumo';
import { MegaphoneIcon, PlusIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Incident } from '../types';
import { formatTime } from '../components/common';
import { ConfirmButton, PageHeader, useToast } from './ui';

const SEVERITY = { info: 'Info', warning: 'Warning', critical: 'Critical outage' };
const SEVERITY_BADGE = { info: 'info', warning: 'warning', critical: 'error' } as const;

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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setTitle(incident?.title ?? '');
      setMessage(incident?.message ?? '');
      setSeverity(incident?.severity ?? 'warning');
      setIsActive(incident?.isActive ?? true);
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
        json: { title: title.trim(), message: message.trim(), severity, isActive },
      });
      toast.success(incident ? 'Incident updated' : 'Incident published');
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
        <LayerDialog.Title>{incident ? 'Edit incident' : 'New incident'}</LayerDialog.Title>
        <LayerDialog.Description>Active incidents show as a banner on the status page.</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="incident-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Scheduled maintenance" />
            <InputArea label="Message" required autoResize minRows={4} maxRows={12} value={message} onChange={(e) => setMessage(e.target.value)} />
            <Select label="Severity" value={severity} onValueChange={(v) => setSeverity((v as Incident['severity']) ?? 'warning')} items={SEVERITY} />
            <Checkbox label="Show on the status page" checked={isActive} onCheckedChange={(v) => setIsActive(Boolean(v))} />
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel="Cancel">
          <LayerDialog.Action type="submit" form="incident-form" loading={saving}>
            {incident ? 'Save changes' : 'Publish incident'}
          </LayerDialog.Action>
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
      toast.success('Incident deleted');
      load();
    } catch (err) {
      toast.error('Delete failed', errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="Incidents"
        description="Maintenance and outage notices shown on the status page."
        action={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>New incident</Button>}
      />
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<MegaphoneIcon size={48} />}
          title="No incidents"
          description="Publish a notice when there is maintenance or an outage."
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>New incident</Button>}
        />
      ) : (
        <LayerCard className="p-0">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Incident</Table.Head>
                <Table.Head>Severity</Table.Head>
                <Table.Head>Started</Table.Head>
                <Table.Head>Visibility</Table.Head>
                <Table.Head><span className="sr-only">Actions</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {items.map((i) => (
                <Table.Row key={i.id}>
                  <Table.Cell className="max-w-sm">
                    <div className="grid gap-0.5">
                      <Text bold truncate>{i.title}</Text>
                      <Text variant="secondary" size="sm" truncate>{i.message}</Text>
                    </div>
                  </Table.Cell>
                  <Table.Cell><Badge variant={SEVERITY_BADGE[i.severity]}>{SEVERITY[i.severity]}</Badge></Table.Cell>
                  <Table.Cell>{formatTime(i.startAt)}</Table.Cell>
                  <Table.Cell>
                    {i.isActive ? <Badge variant="success" appearance="dot">Shown</Badge> : <Badge variant="neutral" appearance="dot">Hidden</Badge>}
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" onClick={() => openDialog(i)}>Edit</Button>
                      <ConfirmButton
                        title="Delete incident?"
                        description="It is removed from the status page and from this list."
                        confirmLabel="Delete incident"
                        onConfirm={() => remove(i)}
                      >
                        Delete
                      </ConfirmButton>
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
      <IncidentDialog open={open} incident={editing} onClose={() => setOpen(false)} onSaved={load} />
    </>
  );
}
