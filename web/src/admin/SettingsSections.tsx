import { useState, type FormEvent } from 'react';
import { Button, ClipboardText, Input, InputArea, Select, Text } from '@cloudflare/kumo';
import type { SettingsProps } from './AdminApp';
import { PageHeader, Section } from './ui';

export function AppearanceSection({ settings, save }: SettingsProps) {
  const [brandName, setBrandName] = useState(settings.brandName || '');
  const [brandLogoUrl, setBrandLogoUrl] = useState(settings.brandLogoUrl || '');
  const [previewUrl, setPreviewUrl] = useState(brandLogoUrl);
  const [logoError, setLogoError] = useState('');
  const [reading, setReading] = useState(false);
  const uploaded = brandLogoUrl.startsWith('data:');

  function chooseLogo(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 65536) {
      setLogoError('Choose a PNG, JPEG or WebP up to 64 KB.');
      return;
    }
    setPreviewUrl('');
    setReading(true);
    const reader = new FileReader();
    reader.onload = () => {
      setBrandLogoUrl(String(reader.result));
      setPreviewUrl(String(reader.result));
      setLogoError('');
    };
    reader.onerror = () => setLogoError('Could not read this file.');
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(file);
  }

  const [statusLanguage, setStatusLanguage] = useState<'en' | 'fa'>(settings.statusLanguage === 'fa' ? 'fa' : 'en');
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
      <PageHeader title="Status page" description="Branding and custom code for the public status page." />
      <div className="grid gap-8">
        <form onSubmit={submit('brand', { brandName: brandName.trim(), brandLogoUrl: brandLogoUrl.trim(), statusLanguage })}>
          <Section
            title="Branding"
            footer={<Button type="submit" variant="primary" disabled={reading || !brandName.trim() || !!logoError} loading={busy === 'brand'}>Save branding</Button>}
          >
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label="Name" required value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Acme status" />
              <div className="grid gap-2">
                {!uploaded && <Input
                  label="Logo URL"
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
                <label className="grid gap-1 text-sm">
                  {uploaded ? 'Replace logo' : 'Or upload a logo'} (PNG, JPEG, WebP, up to 64 KB)
                  <input type="file" disabled={reading} accept="image/png,image/jpeg,image/webp"
                    className="w-full file:cursor-pointer file:rounded-md file:border file:border-kumo-line file:px-3 file:py-1"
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
                    }}>Remove logo</Button>
                  </div>
                )}
              </div>
              <Select
                label="Language"
                value={statusLanguage}
                onValueChange={(v) => setStatusLanguage(v === 'fa' ? 'fa' : 'en')}
                items={{ en: 'English', fa: 'فارسی (راست‌به‌چپ)' }}
                description="For the public status and service pages. The admin panel stays in English."
              />
            </div>
          </Section>
        </form>

        <Section
          title="Badges and feed"
          description="Show the current status in a README or on your site, and follow incidents in a feed reader."
        >
          <div className="grid gap-1.5">
            <Text bold size="sm">Overall status badge</Text>
            <ClipboardText text={`${location.origin}/badge.svg`} />
            <img src="/badge.svg" alt="Status badge preview" className="h-5 self-start" />
          </div>
          <div className="grid gap-1.5">
            <Text bold size="sm">Markdown</Text>
            <ClipboardText text={`[![Status](${location.origin}/badge.svg)](${location.origin}/)`} />
          </div>
          <Text variant="secondary" size="sm">
            Each service has its own badge too; copy it from the service's edit dialog. Add{' '}
            <span className="font-mono text-[0.9em]">?label=API</span> to change the label.
          </Text>
          <div className="grid gap-1.5">
            <Text bold size="sm">Incidents RSS feed</Text>
            <ClipboardText text={`${location.origin}/incidents.rss`} />
          </div>
        </Section>

        <form onSubmit={submit('code', { customCss, customJs })}>
          <Section
            title="Custom code"
            description="Added to every status page view. Use it for extra styles or an analytics snippet."
            footer={<Button type="submit" variant="primary" loading={busy === 'code'}>Save custom code</Button>}
          >
            <InputArea
              label="Custom CSS"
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
              label="Custom JavaScript"
              required={false}
              autoResize
              minRows={6}
              maxRows={20}
              className="font-mono text-[13px]"
              value={customJs}
              onChange={(e) => setCustomJs(e.target.value)}
              placeholder="console.log('status page loaded')"
            />
          </Section>
        </form>
      </div>
    </>
  );
}

const PLACEHOLDERS = ['service_name', 'service_url', 'time', 'status_code', 'response_time', 'check_type', 'region', 'error'];

export function TemplatesSection({ settings, save }: SettingsProps) {
  const [downTemplate, setDown] = useState(settings.downTemplate || '');
  const [recoveryTemplate, setRecovery] = useState(settings.recoveryTemplate || '');
  const [reminderMinutes, setReminder] = useState(String(settings.reminderMinutes || 0));
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await save({ downTemplate, recoveryTemplate, reminderMinutes: Number(reminderMinutes) }, 'Alert settings saved');
    setBusy(false);
  };

  return (
    <>
      <PageHeader title="Alert templates" description="The text sent to every notification integration." />
      <form onSubmit={submit} className="grid gap-8">
        <Section
          title="Reminders"
          description="Repeat the down alert while a service stays down, so a long outage is not lost in the chat."
        >
          <Select
            label="Remind every"
            value={reminderMinutes}
            onValueChange={(v) => setReminder(String(v))}
            items={{ '0': 'Off', '15': '15 minutes', '30': '30 minutes', '60': '1 hour', '120': '2 hours', '360': '6 hours' }}
          />
        </Section>
        <Section
          title="Messages"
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
          footer={<Button type="submit" variant="primary" loading={busy}>Save alert settings</Button>}
        >
          <InputArea label="Service down" required autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={downTemplate} onChange={(e) => setDown(e.target.value)} />
          <InputArea label="Service recovered" required autoResize minRows={8} maxRows={20} className="font-mono text-[13px]" value={recoveryTemplate} onChange={(e) => setRecovery(e.target.value)} />
          <Text variant="secondary" size="sm">Telegram messages support Markdown formatting.</Text>
        </Section>
      </form>
    </>
  );
}
