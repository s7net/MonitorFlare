import { useState, type FormEvent } from 'react';
import { Button, Input, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import type { SettingsProps } from './AdminApp';
import { UpdateStatus } from './UpdateBar';
import { PageHeader, Section } from './ui';

export function UpdatesSection({ settings, save, update }: SettingsProps) {
  const [cfApiToken, setToken] = useState(settings.cfApiToken || '');
  const [cfAccountId, setAccount] = useState(settings.cfAccountId || '');
  const [cfWorkerName, setWorker] = useState(settings.cfWorkerName || '');
  const [corsProxyUrl, setProxy] = useState(settings.corsProxyUrl || '');
  const [autoUpdateGithub, setAuto] = useState(Boolean(settings.autoUpdateGithub));
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await save(
      {
        ...(!settings.hasWorkerToken && { cfApiToken: cfApiToken.trim() }),
        cfAccountId: cfAccountId.trim(),
        cfWorkerName: cfWorkerName.trim(),
        corsProxyUrl: corsProxyUrl.trim(),
        autoUpdateGithub,
      },
      'Update settings saved',
    );
    setSaving(false);
  };

  return (
    <>
      <PageHeader title="Updates" description="Install the latest MonitorFlare release from GitHub. Data and settings are kept." />
      <div className="grid gap-8">
        <Section title="Latest release">
          <UpdateStatus controller={update} canUpdate={!!(settings.hasWorkerToken || settings.cfApiToken)} />
          {!settings.hasWorkerToken && !settings.cfApiToken && <Text variant="secondary" size="sm">Save a Cloudflare API token below to enable updates.</Text>}
        </Section>

        <form onSubmit={submit}>
          <Section
            title="Cloudflare access"
            description="Used by the Worker itself to replace its own code. The token needs Workers Scripts edit permission."
            footer={<Button type="submit" variant="primary" loading={saving}>Save</Button>}
          >
            {settings.hasWorkerToken ? (
              <Text size="sm">Updates use the saved Worker secret CF_API_TOKEN. To replace it, edit the secret in Cloudflare.</Text>
            ) : (
              <SensitiveInput label="API token" value={cfApiToken} onChange={(e) => setToken(e.target.value)} />
            )}
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label="Account ID" required={false} value={cfAccountId} onChange={(e) => setAccount(e.target.value)} placeholder="Detected automatically" />
              <Input label="Worker name" required={false} value={cfWorkerName} onChange={(e) => setWorker(e.target.value)} placeholder="my-status-worker" description="Use the actual Worker script name, even on a custom domain." />
            </div>
            <Input
              label="CORS proxy URL"
              required={false}
              value={corsProxyUrl}
              onChange={(e) => setProxy(e.target.value)}
              placeholder="https://monitorflare-cors-proxy.example.workers.dev"
            />
            <Switch
              label="Install new releases automatically every hour"
              checked={autoUpdateGithub}
              onCheckedChange={(v) => setAuto(Boolean(v))}
            />
          </Section>
        </form>
      </div>
    </>
  );
}
