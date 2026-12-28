import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Checkbox, Empty, Input, Loader, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { BellIcon, BrowserIcon, DiscordLogoIcon, PaperPlaneTiltIcon, PlusIcon, SlackLogoIcon, TelegramLogoIcon, WebhooksLogoIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Notification } from '../types';
import { ConfirmButton, FormFooter, FormHeader, FormRow, PageHeader, useToast, NOT_A_PASSWORD } from './ui';
import { num } from '../format';
import { t, isFa } from '../i18n';

type Kind = Notification['type'];

export const KINDS: Record<Kind, string> = {
  telegram: t('Telegram bot'),
  slack: t('Slack webhook'),
  discord: t('Discord webhook'),
  webhook: t('Custom JSON webhook'),
  webpush: t('Browser push'),
};
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const browserLabel = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' · ');
};

export const summary = (n: Notification) =>
  n.type === 'telegram' ? `Chat ${n.config.chatId || '—'}` : n.type === 'webpush' ? n.config.label || t('Browser') : n.config.webhookUrl ? new URL(n.config.webhookUrl, location.origin).host : '—';

// How to get the address, in the words the other side uses.
const CARDS: { type: Kind; icon: ReactNode; title: string; hint: string; help: string; placeholder?: string }[] = [
  { type: 'telegram', icon: <TelegramLogoIcon size={20} />, title: t('Telegram'), hint: t('Bot message'), help: t('Make a bot with @BotFather and add it to your group or channel.') },
  { type: 'slack', icon: <SlackLogoIcon size={20} />, title: 'Slack', hint: 'Incoming webhook', help: t('In Slack, add Incoming Webhooks to a channel and copy its address.'), placeholder: 'https://hooks.slack.com/services/…' },
  { type: 'discord', icon: <DiscordLogoIcon size={20} />, title: 'Discord', hint: 'Webhook', help: t('In the channel settings open Integrations, then Webhooks, and copy the address.'), placeholder: 'https://discord.com/api/webhooks/…' },
  { type: 'webhook', icon: <WebhooksLogoIcon size={20} />, title: t('Your own server'), hint: 'JSON', help: t('Your server gets a POST request with JSON for each alert.'), placeholder: 'https://api.example.com/alerts' },
];
const ICONS: Record<Kind, ReactNode> = { ...Object.fromEntries(CARDS.map((c) => [c.type, c.icon])), webpush: <BrowserIcon size={20} /> } as Record<Kind, ReactNode>;

/** What arrives there when a service goes down. */
function Sample({ type }: { type: Kind }) {
  return (
    <div className="grid gap-5 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white [color-scheme:dark] xl:sticky xl:top-20">
      <p className="flex items-center gap-2.5 text-sm text-white/60">{ICONS[type]}{t('A sample alert')}</p>
      {type === 'webhook' ? (
        <pre dir="ltr" className="overflow-x-auto text-left text-xs leading-6 text-white/80">{`{
  "event": "service.down",
  "service": { "name": "API" },
  "checkResult": {
    "status": "unhealthy",
    "statusCode": 503,
    "responseTime": 842
  }
}`}</pre>
      ) : (
        type === 'telegram' ? (
          <div className="grid gap-3 text-[13px]">
            <p className="text-base font-medium">🔴 {t('Payments API')} {t('is down')}</p>
            <p dir="ltr" className="border-s-2 border-white/30 ps-3 text-start text-white/80">HTTP 503</p>
            <dl className="overflow-hidden rounded-lg border border-white/10">
              {[[t('Status code'), '503'], [t('Response time'), '842 ms'], [t('Check'), 'HTTP']].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 px-3 py-2 odd:bg-white/5"><dt className="text-white/60">{k}</dt><dd dir="ltr">{v}</dd></div>
              ))}
            </dl>
            <p className="rounded-lg bg-white/10 py-2 text-center">{t('Details')}</p>
          </div>
        ) : <div className="grid gap-2 border-s-2 border-[#ff4d4f] ps-4">
          <p className="font-medium">{t('Payments API')}</p>
          <p className="text-sm text-[#ff8a8c]">{t('Unhealthy')} <bdi dir="ltr">· 503 · 842 ms</bdi></p>
        </div>
      )}
      <p className="text-[13px] leading-6 text-white/60">{type === 'telegram' ? t('To send your own words instead, write them in Alert templates.') : t('A second one follows when the service is back.')}</p>
    </div>
  );
}

function NotificationForm({ notification, onClose, onSaved }: { notification: Notification | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const top = useRef<HTMLFormElement>(null);
  const [type, setType] = useState<Kind>(notification?.type ?? 'telegram');
  const [config, setConfig] = useState<Record<string, string>>(notification?.config ?? {});
  const [everywhere, setEverywhere] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const card = CARDS.find((c) => c.type === type)!;
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);

  const field = (key: string) => ({
    value: config[key] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setConfig((c) => ({ ...c, [key]: e.target.value })),
  });

  const typed = () => {
    const keys = type === 'telegram' ? ['botToken', 'chatId'] : type === 'webhook' ? ['webhookUrl', 'secretHeader'] : ['webhookUrl'];
    const clean = Object.fromEntries(keys.map((k) => [k, (config[k] ?? '').trim()]));
    if (!clean.botToken) delete clean.botToken;
    return clean;
  };

  // Tries what is in the form now, before it is saved.
  const [testing, setTesting] = useState(false);
  const test = async () => {
    if (!top.current?.reportValidity()) return;
    setTesting(true);
    setError('');
    try {
      await api('/api/notifications/test', { method: 'POST', json: { id: notification?.id, type, config: typed() } });
      toast.success(t('Test notification sent'), isFa ? `${t(KINDS[type])} را بررسی کنید.` : `Check your ${KINDS[type]}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = typed();
    setSaving(true);
    setError('');
    try {
      await api(notification ? `/api/notifications/${notification.id}` : '/api/notifications', {
        method: notification ? 'PATCH' : 'POST',
        json: { type, config: clean, ...(!notification && { everywhere }) },
      });
      toast.success(notification ? t('Integration updated') : t('Integration added'));
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to notifications')} title={notification ? t('Edit integration') : t('Add integration')} subtitle={t('Where down and recovery alerts are sent.')} disabled={saving} onClose={onClose} />

      {!notification && (
        <fieldset className="min-w-0">
          <legend className="mb-3 text-sm font-medium">{t('Where to')}</legend>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {CARDS.map((c) => (
              <label key={c.type} className="grid cursor-pointer content-start gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 text-kumo-subtle transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
                <input type="radio" name="kind" className="sr-only" checked={type === c.type} onChange={() => { setType(c.type); setConfig({}); setError(''); }} />
                {c.icon}
                <span className="grid gap-0.5">
                  <span className={`text-sm font-medium ${type === c.type ? '' : 'text-kumo-default'}`}>{c.title}</span>
                  <span className="text-xs opacity-75">{c.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          <FormRow title={t('Connection')} hint={card.help}>
            {type === 'telegram' ? <>
              <div className="ltr-field">
                <SensitiveInput {...NOT_A_PASSWORD} label={config.botTokenEnd ? t('New bot token') : t('Bot token')} required={!config.botTokenEnd} placeholder="123456789:ABCdef…"
                  description={config.botTokenEnd ? <>{t('Leave empty to keep the saved token')} <bdi className="font-mono">…{config.botTokenEnd}</bdi></> : undefined}
                  {...field('botToken')} />
              </div>
              <Input label={t('Alert chat ID')} required dir="ltr" placeholder="-100123456789" {...field('chatId')} />
            </> : (
              <Input key={type} label={t('Webhook URL')} type="url" required placeholder={card.placeholder} {...field('webhookUrl')} />
            )}
          </FormRow>
          {type === 'webhook' && (
            <FormRow title={t('Secret')} hint={t('Lets your server know the request is really from here.')}>
              <div className="ltr-field">
                <SensitiveInput {...NOT_A_PASSWORD} label={t('Secret header')} required={false} description={<bdi dir="ltr" className="font-mono text-[0.9em]">X-MonitorFlare-Secret</bdi>} {...field('secretHeader')} />
              </div>
            </FormRow>
          )}
          {!notification && (
            <FormRow title={t('Services')} hint={t('Can be changed later in each service.')}>
              <Checkbox label={t('Turn on for all services')} checked={everywhere} onCheckedChange={(v) => setEverywhere(Boolean(v))} />
              {!everywhere && <p className="text-sm text-kumo-subtle">{t('It gets no alerts until you select it in a service.')}</p>}
            </FormRow>
          )}
        </div>
        <Sample type={type} />
      </div>

      <FormFooter error={error} saving={saving} label={notification ? t('Save changes') : t('Add integration')} onClose={onClose}
        extra={<Button type="button" icon={<PaperPlaneTiltIcon />} loading={testing} disabled={saving} onClick={test}>{t('Send test')}</Button>} />
    </form>
  );
}

export function NotificationsSection({ reload }: { reload: () => Promise<void> }) {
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

  const openForm = (n: Notification | null) => {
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

  const [spreading, setSpreading] = useState<string | null>(null);
  const spread = async (n: Notification) => {
    setSpreading(n.id);
    try {
      await api(`/api/notifications/${n.id}`, { method: 'PATCH', json: { enabled: true, everywhere: true } });
      toast.success(t('On for all services'));
      // The service form reads the choices from the settings.
      await Promise.all([load(), reload()]);
    } catch (err) {
      toast.error(t('Update failed'), errorMessage(err));
    } finally {
      setSpreading(null);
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

  if (open) return <NotificationForm notification={editing} onClose={() => setOpen(false)} onSaved={() => { load(); void reload(); }} />;

  const live = items?.filter((n) => n.enabled).length ?? 0;

  return (
    <>
      <PageHeader
        title={t('Notifications')}
        description={t('Telegram, Slack, Discord, webhook and browser push destinations for alerts.')}
        action={<div className="flex flex-wrap gap-2">
          {pushSupported() && <Button icon={<BrowserIcon />} loading={subscribing} onClick={subscribe}>{t('Alerts in this browser')}</Button>}
          <Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>{t('Add integration')}</Button>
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
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>{t('Add integration')}</Button>}
        />
      ) : (
        <div className="grid gap-6">
          {/* One cell for each destination: green gets alerts, a test makes it beat. */}
          <div className="grid gap-6 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white sm:p-7">
            <div className="grid gap-1.5">
              <p className="text-2xl font-medium">{live ? (isFa ? `هشدارها به ${num(live)} جا می‌رود` : `Alerts go to ${live} ${live === 1 ? 'place' : 'places'}`) : t('No alert goes anywhere')}</p>
              <p className="text-sm text-white/60">{live ? t('When a service goes down and when it is back.') : t('Turn one on, or nobody hears about an outage.')}</p>
            </div>
            <div aria-hidden dir="ltr" className="flex h-16 gap-[3px] sm:gap-1">
              {items.map((n) => <span key={n.id} className={`flex-1 rounded-[2px] transition-colors duration-500 ${n.enabled ? 'bg-[#0a9c63]' : 'bg-white/25'} ${testing === n.id ? 'animate-pulse' : ''}`} />)}
              {Array.from({ length: Math.max(0, 30 - items.length) }, (_, i) => <span key={i} className="flex-1 rounded-[2px] bg-white/8" />)}
            </div>
          </div>

          <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {items.map((n) => (
              <li key={n.id} className="grid min-w-0 content-between gap-5 rounded-xl border border-kumo-line bg-kumo-base p-5">
                <div className="flex items-start gap-3">
                  <span className={`grid size-10 shrink-0 place-items-center rounded-lg transition-colors ${n.enabled ? 'bg-kumo-contrast text-kumo-inverse' : 'bg-kumo-fill text-kumo-subtle'}`}>{ICONS[n.type]}</span>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="font-medium">{KINDS[n.type] ?? n.type}</p>
                    <p className="truncate text-[13px] text-kumo-subtle"><bdi dir="ltr">{summary(n)}</bdi></p>
                    <p className="text-[13px] text-kumo-subtle">{!n.skippedBy ? t('On for all services') : isFa ? `${num(n.skippedBy)} سرویس به اینجا هشدار نمی‌دهد` : `${n.skippedBy} ${n.skippedBy === 1 ? 'service does' : 'services do'} not alert here`}</p>
                  </div>
                  <Switch size="sm" aria-label={`${t('Enabled')}: ${KINDS[n.type]}`} checked={n.enabled} onCheckedChange={(v) => toggle(n, Boolean(v))} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" icon={<PaperPlaneTiltIcon />} loading={testing === n.id} onClick={() => test(n)}>{t('Send test')}</Button>
                  {!!n.skippedBy && <Button size="sm" loading={spreading === n.id} onClick={() => spread(n)}>{t('Turn on for all services')}</Button>}
                  {n.type !== 'webpush' && <Button size="sm" variant="ghost" onClick={() => openForm(n)}>{t('Edit')}</Button>}
                  <span className="ms-auto">
                    <ConfirmButton title={t('Delete integration?')} description={t('Alerts stop going to this destination.')} confirmLabel={t('Delete integration')} onConfirm={() => remove(n)}>{t('Delete')}</ConfirmButton>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
