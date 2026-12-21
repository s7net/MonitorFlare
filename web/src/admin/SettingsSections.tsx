import { useState, type FormEvent } from 'react';
import { Button, Input, InputArea, Text } from '@cloudflare/kumo';
import type { SettingsProps } from './AdminApp';
import { PageHeader, Section } from './ui';

export function AppearanceSection({ settings, save }: SettingsProps) {
  const [brandName, setBrandName] = useState(settings.brandName || '');
  const [brandLogoUrl, setBrandLogoUrl] = useState(settings.brandLogoUrl || '');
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
        <form onSubmit={submit('brand', { brandName: brandName.trim(), brandLogoUrl: brandLogoUrl.trim() })}>
          <Section
            title="Branding"
            footer={<Button type="submit" variant="primary" loading={busy === 'brand'}>Save branding</Button>}
          >
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label="Name" required value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Acme status" />
              <Input
                label="Logo URL"
                type="url"
                required={false}
                value={brandLogoUrl}
                onChange={(e) => setBrandLogoUrl(e.target.value)}
                placeholder="https://example.com/logo.png"
              />
            </div>
          </Section>
        </form>

        <form onSubmit={submit('code', { customCss, customJs })}>
          <Section
            title="Custom code"
            description="Added to every status page view. Use it for extra styles or an analytics snippet."
            footer={<Button type="submit" variant="primary" loading={busy === 'code'}>Save custom code</Button>}
          >
            <InputArea
              label="Custom CSS"
              required={false}
              minRows={5}
              className="font-mono text-[13px]"
              value={customCss}
              onChange={(e) => setCustomCss(e.target.value)}
              placeholder="header { border-color: #f38020; }"
            />
            <InputArea
              label="Custom JavaScript"
              required={false}
              minRows={5}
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
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await save({ downTemplate, recoveryTemplate }, 'Templates saved');
    setBusy(false);
  };

  return (
    <>
      <PageHeader title="Alert templates" description="The text sent to every notification integration." />
      <form onSubmit={submit}>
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
          footer={<Button type="submit" variant="primary" loading={busy}>Save templates</Button>}
        >
          <InputArea label="Service down" required minRows={6} value={downTemplate} onChange={(e) => setDown(e.target.value)} />
          <InputArea label="Service recovered" required minRows={6} value={recoveryTemplate} onChange={(e) => setRecovery(e.target.value)} />
          <Text variant="secondary" size="sm">Telegram messages support Markdown formatting.</Text>
        </Section>
      </form>
    </>
  );
}
