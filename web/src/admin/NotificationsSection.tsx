import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, Empty, Input, LayerCard, LayerDialog, Loader, SensitiveInput, Select, Switch, Table, Text } from '@cloudflare/kumo';
import { BellIcon, BrowserIcon, PaperPlaneTiltIcon, PlusIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Notification } from '../types';
import { ConfirmButton, PageHeader, useToast, NOT_A_PASSWORD } from './ui';
import { t, tItems, isFa } from '../i18n';

type Kind = Notification['type'];

export const KINDS: Record<Kind, string> = {
  telegram: t('Telegram bot'),
  slack: t('Slack webhook'),
  discord: t('Discord webhook'),
  webhook: t('Custom JSON webhook'),
  webpush: t('Browser push'),
};
// Browser push is added from the browser itself, not from the dialog.
const { webpush: _push, ...DIALOG_KINDS } = KINDS;

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const browserLabel = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' · ');
};

export const summary = (n: Notification) =>
  n.type === 'telegram' ? `Chat ${n.config.chatId || '—'}` : n.type === 'webpush' ? n.config.label || t('Browser') : n.config.webhookUrl ? new URL(n.config.webhookUrl, location.origin).host : '—';

function NotificationDialog({
  open,
  notification,
  onClose,
  onSaved,
}: {
  open: boolean;
  notification: Notification | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [type, setType] = useState<Kind>('telegram');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setType(notification?.type ?? 'telegram');
      setConfig(notification?.config ?? {});
      setError('');
    }
  }, [open, notification]);

  const field = (key: string) => ({
    value: config[key] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setConfig((c) => ({ ...c, [key]: e.target.value })),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const keys = type === 'telegram' ? ['botToken', 'chatId', 'backupChatId'] : type === 'webhook' ? ['webhookUrl', 'secretHeader'] : ['webhookUrl'];
    const clean = Object.fromEntries(keys.map((k) => [k, (config[k] ?? '').trim()]));
    if (!clean.botToken) delete clean.botToken;
    setSaving(true);
    setError('');
    try {
      await api(notification ? `/api/notifications/${notification.id}` : '/api/notifications', {
        method: notification ? 'PATCH' : 'POST',
        json: { type, config: clean },
      });
      toast.success(notification ? t('Integration updated') : t('Integration added'));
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
        <LayerDialog.Title>{notification ? t('Edit integration') : t('Add integration')}</LayerDialog.Title>
        <LayerDialog.Description>{t('Where down and recovery alerts are sent.')}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="notification-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Select label={t('Type')} value={type} onValueChange={(v) => setType((v as Kind) ?? 'telegram')} items={tItems(DIALOG_KINDS)} disabled={!!notification} />
            {type === 'telegram' && (
              <>
                <SensitiveInput {...NOT_A_PASSWORD}
                  label={config.botTokenEnd ? t('New bot token') : t('Bot token')}
                  required={!config.botTokenEnd}
                  placeholder="123456789:ABCdef…"
                  description={config.botTokenEnd ? <>{t('Leave empty to keep the saved token')} <bdi className="font-mono">…{config.botTokenEnd}</bdi></> : undefined}
                  {...field('botToken')}
                />
                <Input label={t('Alert chat ID')} required placeholder="-100123456789" {...field('chatId')} />
                <Input
                  label={t('Backup chat ID')}
                  required={false}
                  placeholder="-100987654321"
                  description={t('Manual and scheduled backups are sent here.')}
                  {...field('backupChatId')}
                />
              </>
            )}
            {type !== 'telegram' && (
              <Input
                label={t('Webhook URL')}
                type="url"
                required
                placeholder={
                  type === 'slack'
                    ? 'https://hooks.slack.com/services/…'
                    : type === 'discord'
                      ? 'https://discord.com/api/webhooks/…'
                      : 'https://api.example.com/alerts'
                }
                {...field('webhookUrl')}
              />
            )}
            {type === 'webhook' && (
              <SensitiveInput {...NOT_A_PASSWORD}
                label={t('Secret header')}
                required={false}
                description={<>Sent as <span className="font-mono text-[0.9em]">{t('X-MonitorFlare-Secret')}</span>.</>}
                {...field('secretHeader')}
              />
            )}
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="notification-form" loading={saving}>
            {notification ? t('Save changes') : t('Add integration')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

export function NotificationsSection() {
  const toast = useToast();
  const [items, setItems] = useState<Notification[] | null>(null);
  const [editing, setEditing] = useState<Notification | null>(null);
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<Notification[]>('/api/notifications'));
    } catch (err) {
      toast.error(t('Could not load integrations'), errorMessage(err));
      setItems((i) => i ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const openDialog = (n: Notification | null) => {
    setEditing(n);
    setOpen(true);
  };

  const toggle = async (n: Notification, enabled: boolean) => {
    setItems((list) => list?.map((x) => (x.id === n.id ? { ...x, enabled } : x)) ?? null);
    try {
      await api(`/api/notifications/${n.id}`, { method: 'PATCH', json: { enabled } });
    } catch (err) {
      toast.error(t('Update failed'), errorMessage(err));
      load();
    }
  };

  const test = async (n: Notification) => {
    setTesting(n.id);
    try {
      await api(`/api/notifications/${n.id}/test`, { method: 'POST' });
      toast.success(t('Test notification sent'), isFa ? `${t(KINDS[n.type])} را بررسی کنید.` : `Check your ${KINDS[n.type]}.`);
    } catch (err: any) {
      if (err?.status === 410) {
        // The browser dropped the subscription (permission removed or site data cleared); the row is gone.
        toast.error(t('This browser is no longer subscribed'), t('It was removed from the list. Turn alerts on again to get them.'));
        if (n.config.label === browserLabel()) setPushLost(true);
        load();
      } else {
        toast.error(t('Test failed'), errorMessage(err));
      }
    } finally {
      setTesting(null);
    }
  };

  const [subscribing, setSubscribing] = useState(false);
  const [pushLost, setPushLost] = useState(false);
  // This browser was subscribed but its notification permission is gone: offer to turn it back on.
  useEffect(() => {
    if (!items || !pushSupported()) return;
    const listed = items.some((n) => n.type === 'webpush' && n.config.label === browserLabel());
    if (listed && Notification.permission !== 'granted') setPushLost(true);
  }, [items]);
  const subscribe = async () => {
    setSubscribing(true);
    try {
      if (await Notification.requestPermission() !== 'granted') throw new Error(t('Notifications are blocked for this site. Click the icon next to the address bar, set Notifications to Allow, then try again.'));
      const reg = await navigator.serviceWorker.register('/push-sw.js');
      await navigator.serviceWorker.ready;
      const { publicKey } = await api<{ publicKey: string }>('/api/push/key');
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await api('/api/push/subscribe', { method: 'POST', json: { subscription: sub.toJSON(), label: browserLabel() } });
      setPushLost(false);
      toast.success(t('Browser push turned on'), t('This browser now gets an alert when a service goes down or comes back.'));
      load();
    } catch (err) {
      toast.error(t('Could not turn on browser push'), errorMessage(err));
    } finally {
      setSubscribing(false);
    }
  };

  const remove = async (n: Notification) => {
    try {
      await api(`/api/notifications/${n.id}`, { method: 'DELETE' });
      toast.success(t('Integration deleted'));
      load();
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title={t('Notifications')}
        description={t('Telegram, Slack, Discord, webhook and browser push destinations for alerts.')}
        action={<div className="flex flex-wrap gap-2">
          {pushSupported() && <Button icon={<BrowserIcon />} loading={subscribing} onClick={subscribe}>{t('Alerts in this browser')}</Button>}
          <Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('Add integration')}</Button>
        </div>}
      />
      {pushLost && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-kumo-line bg-kumo-fill/40 px-4 py-3">
          <div className="grid gap-0.5">
            <Text bold>{t('Alerts in this browser are off')}</Text>
            <Text variant="secondary" size="sm">{t('Notification permission for this site was removed. Allow it again to keep getting alerts here.')}</Text>
          </div>
          <Button variant="primary" icon={<BrowserIcon />} loading={subscribing} onClick={subscribe}>{t('Turn on again')}</Button>
        </div>
      )}
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<BellIcon size={48} />}
          title={t('No integrations yet')}
          description={t('Add one to get alerted when a service goes down.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('Add integration')}</Button>}
        />
      ) : (
        <LayerCard className="p-0">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t('Integration')}</Table.Head>
                <Table.Head>{t('Destination')}</Table.Head>
                <Table.Head>{t('Enabled')}</Table.Head>
                <Table.Head><span className="sr-only">{t('Actions')}</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {items.map((n) => (
                <Table.Row key={n.id}>
                  <Table.Cell><Text bold>{KINDS[n.type] ?? n.type}</Text></Table.Cell>
                  <Table.Cell><Text variant="mono-secondary">{summary(n)}</Text></Table.Cell>
                  <Table.Cell>
                    <Switch size="sm" aria-label={`Enable ${KINDS[n.type]}`} checked={n.enabled} onCheckedChange={(v) => toggle(n, Boolean(v))} />
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" icon={<PaperPlaneTiltIcon />} loading={testing === n.id} onClick={() => test(n)}>{t('Send test')}</Button>
                      {n.type !== 'webpush' && <Button size="sm" onClick={() => openDialog(n)}>{t('Edit')}</Button>}
                      <ConfirmButton
                        title={t('Delete integration?')}
                        description={t('Alerts stop going to this destination.')}
                        confirmLabel={t('Delete integration')}
                        onConfirm={() => remove(n)}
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
      <NotificationDialog open={open} notification={editing} onClose={() => setOpen(false)} onSaved={load} />
    </>
  );
}
