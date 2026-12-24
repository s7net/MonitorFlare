import { useEffect, useState, type FormEvent } from 'react';
import { Button, ClipboardText, Input, InputArea, Select, Switch, Text } from '@cloudflare/kumo';
import { api, can } from '../api';
import type { Service, Settings } from '../types';
import type { SettingsProps } from './AdminApp';
import { PageHeader, Section } from './ui';
import { t, tItems, isFa } from '../i18n';
import { UploadSimpleIcon } from '@phosphor-icons/react';

/** The field shows a fixed https://, so a pasted address loses its own. */
const bareDomain = (value: string) => value.trimStart().replace(/^https?:\/\//i, '');

export function AppearanceSection({ settings, save }: SettingsProps) {
  const [domain, setDomain] = useState(bareDomain(settings.baseUrl || location.origin));
  const publicUrl = settings.baseUrl || location.origin;
  const [brandName, setBrandName] = useState(settings.brandName || '');
  const [brandNameFa, setBrandNameFa] = useState(settings.brandNameFa || '');
  const [brandLogoUrl, setBrandLogoUrl] = useState(settings.brandLogoUrl || '');
  const [previewUrl, setPreviewUrl] = useState(brandLogoUrl);
  const [logoError, setLogoError] = useState('');
  const [reading, setReading] = useState(false);
  const uploaded = brandLogoUrl.startsWith('data:');

  function chooseLogo(file: File) {
    const error = setLogoError;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 65536) {
      error('Choose a PNG, JPEG or WebP up to 64 KB.');
      return;
    }
    setPreviewUrl('');
    setReading(true);
    const reader = new FileReader();
    reader.onload = () => {
      setBrandLogoUrl(String(reader.result));
      setPreviewUrl(String(reader.result));
      error('');
    };
    reader.onerror = () => error('Could not read this file.');
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(file);
  }

  const [brandColor, setBrandColor] = useState(settings.brandColor || '#6366f1');
  const [faviconUrl, setFavicon] = useState(settings.faviconUrl || '');
  const [customCss, setCustomCss] = useState(settings.customCss || '');
  const [customJs, setCustomJs] = useState(settings.customJs || '');
  const [busy, setBusy] = useState<string | null>(null);

  const submit = (key: string, patch: Parameters<SettingsProps['save']>[0]) => async (e: FormEvent) => {
    e.preventDefault();
    setBusy(key);
    await save(patch);
    setBusy(null);
  };

  return (
    <>
      <PageHeader title={t('Status page')} description={t('Branding and custom code for the public status page.')} />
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
              {can('owner') && <a href="#updates" className="text-sm underline">{t('Worker name and update settings')}</a>}
            </div>
          </Section>
        </form>

        <form onSubmit={submit('brand', { brandName: brandName.trim(), brandNameFa: brandNameFa.trim(), brandLogoUrl: brandLogoUrl.trim(), brandColor, faviconUrl: faviconUrl.trim() })}>
          <Section
            title={t('Branding')}
            footer={<Button type="submit" variant="primary" disabled={reading || !brandName.trim() || !!logoError} loading={busy === 'brand'}>{t('Save branding')}</Button>}
          >
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label={t('Name')} required value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder={t('Acme status')} />
              <Input label={t('Persian name')} dir="auto" value={brandNameFa} onChange={(e) => setBrandNameFa(e.target.value)} placeholder="وضعیت Acme"
                description={t('Shown when the status page is in Persian. Empty: the name above is used.')} />
              <div className="grid gap-2">
                {!uploaded && <Input
                  label={t('Logo URL')}
                  type="url"
                  required={false}
                  value={brandLogoUrl}
                  disabled={reading}
                  onChange={(e) => {
                    setPreviewUrl('');
                    setBrandLogoUrl(e.target.value);
                    setLogoError('');
                  }}
                  onBlur={(e) => setPreviewUrl(e.target.value.trim())}
                  placeholder="https://example.com/logo.png"
                />}
                <label className={`inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-kumo-line px-3 py-1.5 text-sm hover:bg-kumo-fill ${reading ? 'pointer-events-none opacity-50' : ''}`}>
                  <UploadSimpleIcon size={16} className="text-kumo-subtle" />
                  {uploaded ? t('Replace logo') : t('Or upload a logo')} <span className="text-kumo-subtle">(PNG, JPEG, WebP · {t('up to 64 KB')})</span>
                  <input type="file" disabled={reading} accept="image/png,image/jpeg,image/webp" className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) chooseLogo(file);
                      e.target.value = '';
                    }} />
                </label>
                {logoError && <span role="alert" className="text-sm text-kumo-danger">{logoError}</span>}
                {(brandLogoUrl || logoError) && (
                  <div className="flex items-center gap-2">
                    {previewUrl && <img key={previewUrl} src={previewUrl} alt="Logo preview"
                      referrerPolicy="no-referrer" className="h-7 w-7 rounded-md object-contain"
                      onError={() => setLogoError('Could not display this logo.')} />}
                    <span className="truncate">{brandName}</span>
                    <Button type="button" disabled={reading} onClick={() => {
                      setPreviewUrl('');
                      setBrandLogoUrl('');
                      setLogoError('');
                    }}>{t('Remove logo')}</Button>
                  </div>
                )}
              </div>
              <Input label={t('Favicon URL')} type="url" required={false} value={faviconUrl}
                placeholder="https://example.com/favicon.png" description={t('Defaults to the uploaded logo.')}
                onChange={e => setFavicon(e.target.value)} />
              <label className="grid w-fit gap-1.5 text-sm font-medium">{t('Brand color')}
                <input type="color" value={brandColor} onChange={e => setBrandColor(e.target.value)}
                  className="h-9 w-16 cursor-pointer rounded-lg border border-kumo-line bg-transparent p-1" />
              </label>
            </div>
          </Section>
        </form>

        <Section
          title={t('Badges and feed')}
          description={t('Show the current status in a README or on your site, and follow incidents in a feed reader.')}
        >
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Overall status badge')}</Text>
            <ClipboardText text={`${publicUrl}/badge.svg`} />
            <img src="/badge.svg" alt="Status badge preview" className="h-5 self-start" />
          </div>
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Markdown')}</Text>
            <ClipboardText text={`[![Status](${publicUrl}/badge.svg)](${publicUrl}/)`} />
          </div>
          <Text variant="secondary" size="sm">
            {isFa ? <>هر سرویس نشان مخصوص خودش را هم دارد؛ آن را از پنجره ویرایش سرویس کپی کنید. برای تغییر برچسب{' '}
            <span dir="ltr" className="font-mono text-[0.9em]">?label=API</span> را اضافه کنید.</> : <>Each service has its own badge too; copy it from the service's edit dialog. Add{' '}
            <span className="font-mono text-[0.9em]">?label=API</span> to change the label.</>}
          </Text>
          <div className="grid gap-1.5">
            <Text bold size="sm">{t('Incidents RSS feed')}</Text>
            <ClipboardText text={`${publicUrl}/incidents.rss`} />
          </div>
        </Section>

        {can('owner') && <form onSubmit={submit('code', { customCss, customJs })}>
          <Section
            title={t('Custom code')}
            description={t('Added to every status page view. Use it for extra styles or an analytics snippet.')}
            footer={<Button type="submit" variant="primary" loading={busy === 'code'}>{t('Save custom code')}</Button>}
          >
            <InputArea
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
  const [downTemplate, setDown] = useState(settings.downTemplate || '');
  const [recoveryTemplate, setRecovery] = useState(settings.recoveryTemplate || '');
  const [confirmDown, setConfirm] = useState(settings.confirmDown !== false);
  const [reminderMinutes, setReminder] = useState(String(settings.reminderMinutes || 0));
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await save({ downTemplate, recoveryTemplate, confirmDown, reminderMinutes: Number(reminderMinutes) }, t('Alert settings saved'));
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
              Placeholders:{' '}
              {PLACEHOLDERS.map((p, i) => (
                <span key={p}>
                  {i > 0 && ', '}
                  <span className="font-mono text-[0.9em]">{`{{${p}}}`}</span>
                </span>
              ))}
            </>
          }
          footer={<Button type="submit" variant="primary" loading={busy}>{t('Save alert settings')}</Button>}
        >
          <InputArea label={t('Service down')} required autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={downTemplate} onChange={(e) => setDown(e.target.value)} />
          <InputArea label={t('Service recovered')} required autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={recoveryTemplate} onChange={(e) => setRecovery(e.target.value)} />
          <Text variant="secondary" size="sm">{t('Telegram messages support Markdown formatting.')}</Text>
        </Section>
      </form>
    </>
  );
}
