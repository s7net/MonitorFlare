import { JalaliDateTime } from '../components/JalaliDateTime';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Badge, Banner, Button, Checkbox, Empty, Input, InputArea, LayerCard, LayerDialog, Loader, Table, Text } from '@cloudflare/kumo';
import { PlusIcon, WrenchIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { MaintenanceWindow, Service } from '../types';
import { Pager, formatTime, usePage } from '../components/common';
import { ConfirmButton, PageHeader, useToast } from './ui';
import { t, confirmDelete } from '../i18n';

// <input type="datetime-local"> works in local time without a zone; convert to and from ISO.
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value: string) => new Date(value).toISOString();

function windowState(w: MaintenanceWindow): 'active' | 'upcoming' | 'ended' {
  const now = Date.now();
  if (Date.parse(w.endAt) <= now) return 'ended';
  return Date.parse(w.startAt) <= now ? 'active' : 'upcoming';
}

const STATE_BADGE = {
  active: <Badge variant="info" appearance="dot">{t('In progress')}</Badge>,
  upcoming: <Badge variant="neutral" appearance="dot">{t('Scheduled')}</Badge>,
  ended: <Badge variant="secondary">{t('Ended')}</Badge>,
};

function WindowDialog({
  open,
  window: current,
  services,
  onClose,
  onSave,
}: {
  open: boolean;
  window: MaintenanceWindow | null;
  services: Service[];
  onClose: () => void;
  onSave: (w: MaintenanceWindow) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [startAt, setStart] = useState('');
  const [endAt, setEnd] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const start = current?.startAt ?? new Date(Date.now() + 60 * 60_000).toISOString();
    setTitle(current?.title ?? '');
    setMessage(current?.message ?? '');
    setStart(toLocalInput(start));
    setEnd(toLocalInput(current?.endAt ?? new Date(Date.parse(start) + 60 * 60_000).toISOString()));
    setServiceIds(current?.serviceIds ?? []);
    setError('');
  }, [open, current]);

  const toggle = (id: string, on: boolean) => setServiceIds((ids) => (on ? [...ids, id] : ids.filter((x) => x !== id)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (Date.parse(endAt) <= Date.parse(startAt)) {
      setError(t('The end must be after the start.'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        id: current?.id ?? '',
        title: title.trim(),
        message: message.trim(),
        startAt: fromLocalInput(startAt),
        endAt: fromLocalInput(endAt),
        serviceIds,
      });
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
        <LayerDialog.Title>{current ? t('Edit maintenance') : t('Schedule maintenance')}</LayerDialog.Title>
        <LayerDialog.Description>
          {t('During the window, checks and alerts pause for the chosen services and the status page shows a notice.')}
        </LayerDialog.Description>
        <LayerDialog.Body>
          <form id="maintenance-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Input label={t('Title')} required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Database upgrade')} />
            <InputArea
              dir="auto"
              label={t('Message')}
              required={false}
              autoResize
              minRows={3}
              maxRows={10}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t('Some requests may fail for a few minutes.')}
            />
            <div className="grid items-start gap-4 md:grid-cols-2">
              <JalaliDateTime label={t('Starts')} required value={startAt} onChange={setStart} />
              <JalaliDateTime label={t('Ends')} required value={endAt} onChange={setEnd} />
            </div>
            <div className="grid gap-2">
              <Text bold size="sm">{t('Services')}</Text>
              <Text variant="secondary" size="sm">{t('Leave all unticked to cover every service.')}</Text>
              {services.map((s) => (
                <Checkbox key={s.id} label={s.name} checked={serviceIds.includes(s.id)} onCheckedChange={(v) => toggle(s.id, Boolean(v))} />
              ))}
            </div>
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="maintenance-form" loading={saving}>
            {current ? t('Save changes') : t('Schedule')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

export function MaintenanceSection() {
  const toast = useToast();
  const [items, setItems] = useState<MaintenanceWindow[] | null>(null);
  const paged = usePage(items ?? []);
  const [services, setServices] = useState<Service[]>([]);
  const [editing, setEditing] = useState<MaintenanceWindow | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [windows, list] = await Promise.all([api<MaintenanceWindow[]>('/api/admin/maintenance'), api<Service[]>('/api/services')]);
      setItems(windows.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt)));
      setServices(list);
    } catch (err) {
      toast.error(t('Could not load maintenance'), errorMessage(err));
      setItems((i) => i ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // The API stores the whole list, so every change sends it back in full.
  const persist = async (next: MaintenanceWindow[]) => {
    setItems(await api<MaintenanceWindow[]>('/api/admin/maintenance', { method: 'PUT', json: next }));
  };

  const save = async (w: MaintenanceWindow) => {
    const list = items ?? [];
    await persist(w.id ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w]);
    toast.success(w.id ? t('Maintenance updated') : t('Maintenance scheduled'));
  };

  const remove = async (w: MaintenanceWindow) => {
    try {
      await persist((items ?? []).filter((x) => x.id !== w.id));
      toast.success(t('Maintenance deleted'));
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  const openDialog = (w: MaintenanceWindow | null) => {
    setEditing(w);
    setOpen(true);
  };

  const names = (ids: string[]) =>
    ids.length === 0 ? t('All services') : ids.map((id) => services.find((s) => s.id === id)?.name ?? t('Removed service')).join(', ');

  return (
    <>
      <PageHeader
        title={t('Maintenance')}
        description={t('Planned work: pauses checks and alerts, and tells visitors in advance.')}
        action={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('Schedule maintenance')}</Button>}
      />
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<WrenchIcon size={48} />}
          title={t('No maintenance scheduled')}
          description={t('Scheduled windows show on the status page up to 14 days ahead.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('Schedule maintenance')}</Button>}
        />
      ) : (
        <LayerCard className="p-0">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t('Maintenance')}</Table.Head>
                <Table.Head>{t('When')}</Table.Head>
                <Table.Head>{t('Status')}</Table.Head>
                <Table.Head><span className="sr-only">{t('Actions')}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {paged.slice.map((w) => (
                <Table.Row key={w.id}>
                  <Table.Cell>
                    <div className="grid gap-0.5">
                      <Text bold>{w.title}</Text>
                      <Text variant="secondary" size="sm">{names(w.serviceIds)}</Text>
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="grid gap-0.5">
                      <Text size="sm">{formatTime(w.startAt)}</Text>
                      <Text variant="secondary" size="sm">to {formatTime(w.endAt)}</Text>
                    </div>
                  </Table.Cell>
                  <Table.Cell>{STATE_BADGE[windowState(w)]}</Table.Cell>
                  <Table.Cell>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" onClick={() => openDialog(w)}>{t('Edit')}</Button>
                      <ConfirmButton
                        size="sm"
                        variant="secondary-destructive"
                        title={confirmDelete(w.title)}
                        description={t('Checks and alerts resume right away if it is in progress.')}
                        confirmLabel={t('Delete')}
                        onConfirm={() => remove(w)}
                      >
                        {t('Delete')}
                      </ConfirmButton>
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}
      <Pager page={paged.page} pages={paged.pages} onPage={paged.setPage} />
      <WindowDialog open={open} window={editing} services={services} onClose={() => setOpen(false)} onSave={save} />
    </>
  );
}
