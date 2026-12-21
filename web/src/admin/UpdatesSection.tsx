import { useState, type FormEvent } from 'react';
import { Button, Input, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { formatTime } from '../components/common';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast } from './ui';

const RELEASES_URL = 'https://api.github.com/repos/s7net/MonitorFlare-installer/commits?path=public/worker-bundle.js&per_page=1';

export function UpdatesSection({ settings, save }: SettingsProps) {
  const toast = useToast();
  const [cfApiToken, setToken] = useState(settings.cfApiToken || '');
  const [cfAccountId, setAccount] = useState(settings.cfAccountId || '');
  const [cfWorkerName, setWorker] = useState(settings.cfWorkerName || '');
  const [corsProxyUrl, setProxy] = useState(settings.corsProxyUrl || '');
  const [autoUpdateGithub, setAuto] = useState(Boolean(settings.autoUpdateGithub));
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [published, setPublished] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await save(
      {
        cfApiToken: cfApiToken.trim(),
        cfAccountId: cfAccountId.trim(),
        cfWorkerName: cfWorkerName.trim(),
        corsProxyUrl: corsProxyUrl.trim(),
        autoUpdateGithub,
      },
      'Update settings saved',
    );
    setSaving(false);
  };

  const checkRelease = async () => {
    setChecking(true);
    try {
      const res = await fetch(RELEASES_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
      const [latest] = (await res.json()) as Array<{ commit: { committer: { date: string } } }>;
      setPublished(latest?.commit.committer.date || 'available');
    } catch (err) {
      toast.error('Could not reach GitHub', errorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  const update = async () => {
    try {
      const res = await api<{ message: string; scriptName: string }>('/api/admin/system-update', { method: 'POST' });
      toast.success('Update installed', `Worker ${res.scriptName} now runs the latest release. Reload in a few seconds.`);
    } catch (err) {
      toast.error('Update failed', errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader title="Updates" description="Install the latest MonitorFlare release from GitHub. Data and settings are kept." />
      <div className="grid gap-8">
        <Section
          title="Latest release"
          footer={
            <>
              <Button icon={<ArrowsClockwiseIcon />} loading={checking} onClick={checkRelease}>Check GitHub</Button>
              <ConfirmButton
                variant="primary"
                size="base"
                disabled={!settings.cfApiToken}
                title="Update MonitorFlare now?"
                description="The Worker is replaced with the latest release. Services, history and settings stay in the database."
                confirmLabel="Update now"
                onConfirm={update}
              >
                Update now
              </ConfirmButton>
            </>
          }
        >
          <Text variant="secondary">
            {published
              ? `Latest release published ${published === 'available' ? 'and available' : formatTime(published)}.`
              : 'Check GitHub to see when the latest release was published.'}
          </Text>
          {!settings.cfApiToken && <Text variant="secondary" size="sm">Save a Cloudflare API token below to enable updates.</Text>}
        </Section>

        <form onSubmit={submit}>
          <Section
            title="Cloudflare access"
            description="Used by the Worker itself to replace its own code. The token needs Workers Scripts edit permission."
            footer={<Button type="submit" variant="primary" loading={saving}>Save</Button>}
          >
            <SensitiveInput label="API token" value={cfApiToken} onChange={(e) => setToken(e.target.value)} />
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label="Account ID" required={false} value={cfAccountId} onChange={(e) => setAccount(e.target.value)} placeholder="Detected automatically" />
              <Input label="Worker name" required={false} value={cfWorkerName} onChange={(e) => setWorker(e.target.value)} placeholder="Detected from the hostname" />
            </div>
            <Input
              label="CORS proxy URL"
              required={false}
              value={corsProxyUrl}
              onChange={(e) => setProxy(e.target.value)}
              placeholder="https://monitorflare-cors-proxy.example.workers.dev"
            />
            <Switch
              label="Install new releases automatically every 24 hours"
              checked={autoUpdateGithub}
              onCheckedChange={(v) => setAuto(Boolean(v))}
            />
          </Section>
        </form>
      </div>
    </>
  );
}
