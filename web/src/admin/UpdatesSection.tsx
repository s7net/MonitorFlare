import { useState, type FormEvent } from 'react';
import { CheckCircleIcon } from '@phosphor-icons/react';
import { Button, Input, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import type { SettingsProps } from './AdminApp';
import { UpdateStatus } from './UpdateBar';
import { PageHeader, Section } from './ui';
import { t } from '../i18n';

export function UpdatesSection({ settings, save, update }: SettingsProps) {
  // A saved token is never shown back, not even masked: the field only takes a new one.
  const savedToken = settings.cfApiToken || '';
  const [cfApiToken, setToken] = useState('');
  const [replacing, setReplacing] = useState(!savedToken);
  const [cfAccountId, setAccount] = useState(settings.cfAccountId || '');
  const [cfWorkerName, setWorker] = useState(settings.cfWorkerName || '');
  const [autoUpdateGithub, setAuto] = useState(Boolean(settings.autoUpdateGithub));
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await save(
      {
        ...(!settings.hasWorkerToken && cfApiToken.trim() && { cfApiToken: cfApiToken.trim() }),
        cfAccountId: cfAccountId.trim(),
        cfWorkerName: cfWorkerName.trim(),
        autoUpdateGithub,
      },
      t('Update settings saved'),
    );
    setSaving(false);
    if (cfApiToken.trim()) { setToken(''); setReplacing(false); }
  };

  return (
    <>
      <PageHeader title={t('Updates')} description={t('Install the latest MonitorFlare release from GitHub. Data and settings are kept.')} />
      <div className="grid gap-8">
        <Section title={t('Latest release')}>
          <UpdateStatus controller={update} canUpdate={!!(settings.hasWorkerToken || settings.cfApiToken)} />
          {!settings.hasWorkerToken && !settings.cfApiToken && <Text variant="secondary" size="sm">{t('Save a Cloudflare API token below to enable updates.')}</Text>}
        </Section>

        <form onSubmit={submit}>
          <Section
            title={t('Cloudflare access')}
            description={t('Used by the Worker itself to replace its own code. The token needs Workers Scripts edit permission.')}
            footer={<Button type="submit" variant="primary" loading={saving}>{t('Save')}</Button>}
          >
            {settings.hasWorkerToken ? (
              <Text size="sm">{t('Updates use the saved Worker secret CF_API_TOKEN. To replace it, edit the secret in Cloudflare.')}</Text>
            ) : (
              <div className="grid gap-2">
                {savedToken && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line px-3 py-2.5">
                    <span className="flex items-center gap-2 text-sm">
                      <CheckCircleIcon size={18} weight="fill" className="text-kumo-success" />
                      {t('Cloudflare API token saved')}
                      <bdi className="font-mono text-xs text-kumo-subtle">…{savedToken.slice(-4)}</bdi>
                    </span>
                    {!replacing && <Button size="sm" onClick={() => setReplacing(true)}>{t('Replace token')}</Button>}
                  </div>
                )}
                {replacing && (
                  <div className="ltr-field">
                    <SensitiveInput label={savedToken ? t('New API token') : t('API token')} value={cfApiToken}
                      required={!savedToken} placeholder={t('Paste the Cloudflare API token here')}
                      onChange={(e) => setToken(e.target.value)} />
                  </div>
                )}
              </div>
            )}
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label={t('Account ID')} required={false} value={cfAccountId} onChange={(e) => setAccount(e.target.value)} placeholder={t('Detected automatically')} />
              <Input label={t('Worker name')} required={false} value={cfWorkerName} onChange={(e) => setWorker(e.target.value)} placeholder="my-status-worker" description={t('Use the actual Worker script name, even on a custom domain.')} />
            </div>
            <Switch
              label={t('Install new releases automatically every hour')}
              checked={autoUpdateGithub}
              onCheckedChange={(v) => setAuto(Boolean(v))}
            />
          </Section>
        </form>
      </div>
    </>
  );
}
