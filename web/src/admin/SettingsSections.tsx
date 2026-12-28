import { useEffect, useState, type FormEvent } from 'react';
import { Button, ClipboardText, Input, InputArea, Select, Switch, Text } from '@cloudflare/kumo';
import { api, errorMessage, isOwner, keepSession } from '../api';
import { SESSION_HOURS } from '../../../src/shared/session';
import type { Service, Settings } from '../types';
import type { SettingsProps } from './AdminApp';
import { LogoPicker } from './LogoPicker';
import { PanelPathSection } from './SecuritySection';
import { FormRow, PageHeader, Section, useToast } from './ui';
import { t, tItems, isFa, lang } from '../i18n';
import { ALERT_TEMPLATES, isReadyMade } from '../../../src/shared/alert-text';
import { num } from '../format';
import { PulseIcon } from '@phosphor-icons/react';

/** The field shows a fixed https://, so a pasted address loses its own. */
const bareDomain = (value: string) => value.trimStart().replace(/^https?:\/\//i, '');

/** The top of the status page as visitors will see it, in both languages, before anything is saved. */
function BrandPreview({ name, nameFa, logo, favicon, color }: { name: string; nameFa: string; logo: string; favicon: string; color: string }) {
  // The unchanged default color counts as none, as on the page itself.
  const mark = (size: number) => <PulseIcon size={size} className="shrink-0" style={color.toLowerCase() === '#6366f1' ? undefined : { color }} />;
  const icon = favicon || logo;
  const pages = [{ dir: 'rtl', title: nameFa || name || 'وضعیت Acme', words: ['اطلاعیه‌ها', 'تاریخچه'] }, { dir: 'ltr', title: name || 'Acme Status', words: ['Announcements', 'History'] }];
  return (
    <div className="grid gap-4 border-b border-kumo-line bg-[#0a0a0a] p-5 sm:p-7">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-base font-semibold text-white">{t('Branding')}</h2>
        <span className="text-[13px] text-white/60">{t('Live preview')}</span>
      </div>
      <div aria-hidden className="grid gap-4 sm:grid-cols-2">
        {pages.map((page) => (
          <div key={page.dir} dir={page.dir} className="min-w-0 overflow-hidden rounded-lg bg-[#232323]">
            <div className="flex px-2 pt-2">
              <span className="flex max-w-[75%] min-w-0 items-center gap-2 rounded-t-md bg-kumo-base px-3 py-1.5 text-xs text-kumo-default">
                {icon ? <img key={icon} src={icon} alt="" referrerPolicy="no-referrer" className="size-3.5 shrink-0 rounded-[3px] object-contain" /> : mark(14)}
                <span className="truncate">{page.title}</span>
              </span>
            </div>
            <div className="flex h-14 items-center justify-between gap-3 bg-kumo-base px-4 text-kumo-default">
              <span className="flex min-w-0 items-center gap-2.5">
                {logo ? <img key={logo} src={logo} alt="" referrerPolicy="no-referrer" className="size-6 shrink-0 rounded-md object-contain" /> : mark(20)}
                <span className="truncate text-[15px] font-semibold">{page.title}</span>
              </span>
              <span className="flex shrink-0 gap-3 text-xs text-kumo-subtle max-md:hidden">{page.words.map((w) => <span key={w}>{w}</span>)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AppearanceSection({ settings, save }: SettingsProps) {
  const [domain, setDomain] = useState(bareDomain(settings.baseUrl || location.origin));
  const publicUrl = settings.baseUrl || location.origin;
  const [brandName, setBrandName] = useState(settings.brandName || '');
  const [brandNameFa, setBrandNameFa] = useState(settings.brandNameFa || '');
  const [brandLogoUrl, setBrandLogoUrl] = useState(settings.brandLogoUrl || '');
  const [logoInvalid, setLogoInvalid] = useState(false);
  const [brandColor, setBrandColor] = useState(settings.brandColor || '#6366f1');
  const [faviconUrl, setFavicon] = useState(settings.faviconUrl || '');
  const [customCss, setCustomCss] = useState(settings.customCss || '');
  const [customJs, setCustomJs] = useState(settings.customJs || '');
  const [sessionHours, setSessionHours] = useState(String(settings.sessionHours ?? 24));
  const [busy, setBusy] = useState<string | null>(null);

  const submit = (key: string, patch: Parameters<SettingsProps['save']>[0]) => async (e: FormEvent) => {
    e.preventDefault();
    setBusy(key);
    await save(patch);
    setBusy(null);
  };

  return (
    <>
      <PageHeader title={t('Settings')} description={t('The domain, the panel address, branding and custom code.')} />
      <div className="grid gap-8">
        <form onSubmit={submit('domain', { baseUrl: domain.trim() })}>
          <Section title={t('Public domain')}
            description={t('Connect the domain to your Worker in Cloudflare first. This address is used for alerts, heartbeat URLs, badges and RSS.')}
            footer={<Button type="submit" variant="primary" loading={busy === 'domain'}>{t('Save domain')}</Button>}>
            <div className="grid gap-2">
              <label htmlFor="public-domain" className="text-sm font-medium">{t('Status page domain')}</label>
              <div dir="ltr" className="flex h-9 overflow-hidden rounded-lg border border-kumo-line bg-kumo-control focus-within:outline-2 focus-within:outline-kumo-focus">
                <span className="flex items-center border-e border-kumo-line bg-kumo-fill px-3 text-sm text-kumo-subtle select-none">https://</span>
                <input id="public-domain" required dir="ltr" autoCapitalize="none" spellCheck={false} aria-describedby="public-domain-help" placeholder="status.example.com"
                  className="min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-kumo-default outline-none" value={domain} onChange={(e) => setDomain(bareDomain(e.target.value))} />
              </div>
              <p id="public-domain-help" className="text-sm text-kumo-subtle">{t('Enter only the domain, without a path. Changing this does not rename your Worker.')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" size="sm" onClick={() => setDomain(bareDomain(location.origin))}>{t('Use current domain')}</Button>
              {isOwner && <a href="#updates" className="text-sm underline">{t('Worker name and update settings')}</a>}
            </div>
          </Section>
        </form>

        {isOwner && <PanelPathSection settings={settings} save={save} />}

        {isOwner && <form onSubmit={async (e) => { await submit('session', { sessionHours: Number(sessionHours) })(e); void keepSession(true); }}>
          <Section title={t('Staying signed in')}
            description={t('Every use of the panel starts this time again. Someone who does not use it for this long is signed out. Applies to every admin.')}
            footer={<Button type="submit" variant="primary" loading={busy === 'session'}>{t('Save')}</Button>}>
            <Select label={t('Sign out after')} value={sessionHours} onValueChange={(v) => setSessionHours(String(v))}
              items={Object.fromEntries(SESSION_HOURS.map((h) => [String(h), h < 48 ? (h === 1 ? t('1 hour') : isFa ? `${num(h)} ساعت` : `${h} hours`) : isFa ? `${num(h / 24)} روز` : `${h / 24} days`]))} />
          </Section>
        </form>}

        <form onSubmit={submit('brand', { brandName: brandName.trim(), brandNameFa: brandNameFa.trim(), brandLogoUrl: brandLogoUrl.trim(), brandColor, faviconUrl: faviconUrl.trim() })}>
          <section className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            <BrandPreview name={brandName.trim()} nameFa={brandNameFa.trim()} logo={logoInvalid ? '' : brandLogoUrl.trim()} favicon={faviconUrl.trim()} color={brandColor} />
            <div className="divide-y divide-kumo-line">
              <FormRow title={t('Name')} hint={t('Shown on the page, in the browser tab and in notifications.')}>
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <Input label={t('English')} required dir="ltr" value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Acme Status" />
                  <Input label={t('Persian')} required={false} dir="rtl" value={brandNameFa} onChange={(e) => setBrandNameFa(e.target.value)} placeholder="وضعیت Acme" />
                </div>
                <p className="text-[13px] text-kumo-subtle">{t('Without a Persian name, the English one is shown everywhere.')}</p>
              </FormRow>
              <FormRow title={t('Logo')} hint={t('Next to the name, at the top of every page.')}>
                <LogoPicker value={brandLogoUrl} onChange={setBrandLogoUrl} onInvalid={setLogoInvalid} />
              </FormRow>
              <FormRow title={t('Favicon')} hint={t('The small icon in the browser tab.')}>
                <Input aria-label={t('Favicon URL')} type="url" value={faviconUrl}
                  placeholder="https://example.com/favicon.png" description={t('Empty: the logo is used.')} onChange={(e) => setFavicon(e.target.value)} />
              </FormRow>
              <FormRow title={t('Brand color')} hint={t('Colors the default mark while there is no logo.')}>
                <label className="flex h-9 w-fit cursor-pointer items-center gap-2.5 rounded-lg border border-kumo-line ps-1.5 pe-3 transition-colors hover:bg-kumo-fill/50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
                  <span aria-hidden className="size-6 rounded-md" style={{ background: brandColor }} />
                  <span dir="ltr" className="font-mono text-[13px] uppercase">{brandColor}</span>
                  <input type="color" aria-label={t('Brand color')} value={brandColor} onChange={(e) => setBrandColor(e.target.value)} className="sr-only" />
                </label>
              </FormRow>
            </div>
            <div className="flex justify-end border-t border-kumo-line bg-kumo-fill/30 px-5 py-3 sm:px-6">
              <Button type="submit" variant="primary" disabled={!brandName.trim() || logoInvalid} loading={busy === 'brand'}>{t('Save branding')}</Button>
            </div>
          </section>
        </form>

        <Section
          title={t('Badges and feed')}
          description={t('Show the current status in a README or on your site, and follow incidents in a feed reader.')}
        >
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Overall status badge')}</Text>
            <div dir="ltr" className="min-w-0"><ClipboardText text={`${publicUrl}/badge.svg`} /></div>
            <img src="/badge.svg" alt="Status badge preview" className="h-5 self-start" />
          </div>
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Markdown')}</Text>
            <div dir="ltr" className="min-w-0"><ClipboardText text={`[![Status](${publicUrl}/badge.svg)](${publicUrl}/)`} /></div>
          </div>
          <Text variant="secondary" size="sm">
            {isFa ? <>هر سرویس نشان مخصوص خودش را هم دارد؛ آن را از صفحه ویرایش سرویس کپی کنید. برای تغییر برچسب{' '}
            <span dir="ltr" className="font-mono text-[0.9em]">?label=API</span> را اضافه کنید.</> : <>Each service has its own badge too; copy it from the service's edit page. Add{' '}
            <bdi dir="ltr" className="font-mono text-[0.9em]">?label=API</bdi> to change the label.</>}
          </Text>
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Incidents RSS feed')}</Text>
            <div dir="ltr" className="min-w-0"><ClipboardText text={`${publicUrl}/incidents.rss`} /></div>
          </div>
        </Section>

        {isOwner && <form onSubmit={submit('code', { customCss, customJs })}>
          <Section
            title={t('Custom code')}
            description={t('Added to every status page view. Use it for extra styles or an analytics snippet.')}
            footer={<Button type="submit" variant="primary" loading={busy === 'code'}>{t('Save custom code')}</Button>}
          >
            <InputArea
              dir="ltr"
              label={t('Custom CSS')}
              required={false}
              autoResize
              minRows={6}
              maxRows={20}
              className="font-mono text-[13px]"
              value={customCss}
              onChange={(e) => setCustomCss(e.target.value)}
              placeholder="header { border-color: #f38020; }"
            />
            <InputArea
              dir="ltr"
              label={t('Custom JavaScript')}
              required={false}
              autoResize
              minRows={6}
              maxRows={20}
              className="font-mono text-[13px]"
              value={customJs}
              onChange={(e) => setCustomJs(e.target.value)}
              placeholder={t('console.log(\'status page loaded\')')}
            />
          </Section>
        </form>}
      </div>
    </>
  );
}

const PLACEHOLDERS = ['service_name', 'service_url', 'time', 'status_code', 'response_time', 'check_type', 'region', 'error'];

export function TemplatesSection({ settings, save }: SettingsProps) {
  // A ready-made text shows in the panel's own language, whichever one was saved.
  const ready = ALERT_TEMPLATES[lang];
  const [downTemplate, setDown] = useState(!settings.downTemplate || isReadyMade(settings.downTemplate) ? ready.down : settings.downTemplate);
  const [recoveryTemplate, setRecovery] = useState(!settings.recoveryTemplate || isReadyMade(settings.recoveryTemplate) ? ready.recovery : settings.recoveryTemplate);
  const [confirmDown, setConfirm] = useState(settings.confirmDown !== false);
  const [reminderMinutes, setReminder] = useState(String(settings.reminderMinutes || 0));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const [sending, setSending] = useState(false);
  // When the test messages leave the chat, and the seconds until then.
  const [until, setUntil] = useState(0);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const seconds = Math.ceil((until - Date.now()) / 1000);
      setLeft(Math.max(0, seconds));
      if (seconds > 0) return;
      clearInterval(timer);
      api('/api/admin/alert-test', { method: 'DELETE' })
        .then(() => toast.success('Test messages deleted'), (err) => toast.error('Test messages were not deleted', errorMessage(err)))
        .finally(() => setUntil(0));
    }, 250);
    return () => clearInterval(timer);
  }, [until, toast]);
  const test = async () => {
    setSending(true);
    try {
      const { seconds } = await api<{ seconds: number }>('/api/admin/alert-test', { method: 'POST', json: { downTemplate, recoveryTemplate, alertLang: lang } });
      setLeft(seconds);
      setUntil(Date.now() + seconds * 1000);
    } catch (err) {
      toast.error('Test messages were not sent', errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await save({ downTemplate, recoveryTemplate, alertLang: lang, confirmDown, reminderMinutes: Number(reminderMinutes) }, t('Alert settings saved'));
    setBusy(false);
  };

  return (
    <>
      <PageHeader title={t('Alert templates')} description={t('The text sent to every notification integration.')} />
      <form onSubmit={submit} className="grid gap-8">
        <Section
          title={t('Confirm before alerting')}
          description={t('When a check fails, check twice more, 20 seconds apart, and alert only if both fail too. A short network problem then sends nothing; a real outage is reported about 40 seconds later.')}
        >
          <Switch label={t('Check twice more before a down alert')} checked={confirmDown} onCheckedChange={(v) => setConfirm(Boolean(v))} />
        </Section>
        <Section
          title={t('Reminders')}
          description={t('Repeat the down alert while a service stays down, so a long outage is not lost in the chat.')}
        >
          <Select
            label={t('Remind every')}
            value={reminderMinutes}
            onValueChange={(v) => setReminder(String(v))}
            items={tItems({ '0': 'Off', '15': '15 minutes', '30': '30 minutes', '60': '1 hour', '120': '2 hours', '360': '6 hours' })}
          />
        </Section>
        <Section
          title={t('Messages')}
          description={
            <>
              {t('Replaced with the real values when the alert is sent:')}{' '}
              {PLACEHOLDERS.map((p, i) => (
                <span key={p}>
                  {i > 0 && ' '}
                  <bdi dir="ltr" className="font-mono text-[0.9em]">{`{{${p}}}`}</bdi>
                </span>
              ))}
            </>
          }
          footer={<>
            <Button type="submit" variant="primary" loading={busy}>{t('Save alert settings')}</Button>
            <Button type="button" variant="secondary" disabled={downTemplate === ready.down && recoveryTemplate === ready.recovery}
              onClick={() => { setDown(ready.down); setRecovery(ready.recovery); }}>{t('Use the default messages')}</Button>
            <Button type="button" variant="secondary" loading={sending} disabled={until > 0} onClick={test}>{t('Send test messages')}</Button>
            {until > 0 && <span role="timer" className="text-sm text-kumo-subtle tabular-nums">
              {left > 0 ? (isFa ? `هر دو پیام رفت؛ تا ${num(left)} ثانیه‌ی دیگر از تلگرام پاک می‌شوند` : `Both messages sent; they leave Telegram in ${left} s`) : t('Deleting…')}
            </span>}
          </>}
        >
          <InputArea label={t('Service down')} required={false} dir="auto" placeholder={t('Empty: the ready-made text is sent.')} autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={downTemplate} onChange={(e) => setDown(e.target.value)} />
          <InputArea label={t('Service recovered')} required={false} dir="auto" placeholder={t('Empty: the ready-made text is sent.')} autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={recoveryTemplate} onChange={(e) => setRecovery(e.target.value)} />
          <Text variant="secondary" size="sm">{t('Left empty or unchanged, Telegram gets a ready-made card. Your own text is sent as you wrote it, with Markdown.')}</Text>
        </Section>
      </form>
    </>
  );
}
