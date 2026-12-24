import { useState, type FormEvent } from 'react';
import { CheckCircleIcon } from '@phosphor-icons/react';
import { Button, Input, SensitiveInput, Switch } from '@cloudflare/kumo';
import type { SettingsProps } from './AdminApp';
import { UpdateStatus } from './UpdateBar';
import { FormRow, PageHeader, NOT_A_PASSWORD } from './ui';
import { t } from '../i18n';

export function UpdatesSection({ settings, save, update }: SettingsProps) {
  // The server sends only the saved token's last four characters; the field only takes a new one.
  const savedToken = settings.cfApiTokenEnd || '';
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
        <UpdateStatus controller={update} canUpdate={!!(settings.hasWorkerToken || savedToken)} />

        <form onSubmit={submit} className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
          <div className="divide-y divide-kumo-line">
            <FormRow title={t('Automatic updates')} hint={t('Checks for a new release every hour.')}>
              <Switch label={t('Install new releases automatically')} checked={autoUpdateGithub} onCheckedChange={(v) => setAuto(Boolean(v))} />
            </FormRow>
            <FormRow title={t('Cloudflare access')} hint={t('The Worker replaces its own code with this token. It needs Workers Scripts edit permission.')}>
              {settings.hasWorkerToken ? (
                <>
                  <p className="flex items-center gap-2 text-sm font-medium"><CheckCircleIcon size={18} weight="fill" className="shrink-0 text-kumo-success" />{t('Cloudflare API token saved')}</p>
                  <p className="text-[13px] text-kumo-subtle">{t('Updates use the saved Worker secret CF_API_TOKEN. To replace it, edit the secret in Cloudflare.')}</p>
                </>
              ) : (
                <>
                  {savedToken && (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <CheckCircleIcon size={18} weight="fill" className="shrink-0 text-kumo-success" />
                        {t('Cloudflare API token saved')}
                        <bdi className="text-xs text-kumo-subtle">…{savedToken}</bdi>
                      </span>
                      {!replacing && <Button type="button" size="sm" onClick={() => setReplacing(true)}>{t('Replace token')}</Button>}
                    </div>
                  )}
                  {replacing && (
                    <div className="ltr-field words-hint">
                      <SensitiveInput {...NOT_A_PASSWORD} label={savedToken ? t('New API token') : t('API token')} value={cfApiToken}
                        required={!savedToken} placeholder={t('Paste the Cloudflare API token here')}
                        onChange={(e) => setToken(e.target.value)} />
                    </div>
                  )}
                </>
              )}
            </FormRow>
            <FormRow title={t('Where it is installed')} hint={t('Only fill these in if an update cannot find your Worker.')}>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <Input className="words-hint" label={t('Account ID')} required={false} dir="ltr" value={cfAccountId} onChange={(e) => setAccount(e.target.value)} placeholder={t('Detected automatically')} />
                <Input label={t('Worker name')} required={false} dir="ltr" value={cfWorkerName} onChange={(e) => setWorker(e.target.value)} placeholder="my-status-worker" description={t('Use the actual Worker script name, even on a custom domain.')} />
              </div>
            </FormRow>
          </div>
          <div className="flex justify-end border-t border-kumo-line bg-kumo-fill/30 px-5 py-3 sm:px-6">
            <Button type="submit" variant="primary" loading={saving}>{t('Save changes')}</Button>
          </div>
        </form>
      </div>
    </>
  );
}
