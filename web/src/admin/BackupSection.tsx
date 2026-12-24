import { useRef, useState, type FormEvent } from 'react';
import { Button, Input, Select, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { DownloadSimpleIcon, PaperPlaneTiltIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { formatTime } from '../components/common';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast, NOT_A_PASSWORD } from './ui';
import { t, tItems } from '../i18n';

const INTERVALS = {
  '0.25': t('Every 6 hours'),
  '0.5': t('Every 12 hours'),
  '1': t('Every day'),
  '3': t('Every 3 days'),
  '7': t('Every week'),
};

export function BackupSection({ settings, save, reload }: SettingsProps) {
  const toast = useToast();
  const [auto, setAuto] = useState(Boolean(settings.autoBackupTelegram));
  const [interval, setIntervalDays] = useState(String(settings.autoBackupIntervalDays ?? 1));
  const [botToken, setBotToken] = useState('');
  const savedToken = settings.autoBackupBotTokenEnd;
  const [chatId, setChatId] = useState(settings.autoBackupChatId || '');
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const saveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const saved = await save(
      {
        autoBackupTelegram: auto,
        autoBackupIntervalDays: parseFloat(interval) || 1,
        ...(botToken.trim() && { autoBackupBotToken: botToken.trim() }),
        autoBackupChatId: chatId.trim(),
      },
      t('Backup schedule saved'),
    );
    if (saved) setBotToken('');
    setSaving(false);
  };

  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    try {
      await api('/api/admin/backup/telegram', { method: 'POST', json: { botToken: botToken.trim(), chatId: chatId.trim() } });
      toast.success(t('Test backup sent to Telegram'));
      reload();
    } catch (err) {
      toast.error(t('Test backup failed'), errorMessage(err));
    } finally {
      setTesting(false);
    }
  };


  const restore = async () => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await api('/api/admin/restore', { method: 'POST', json: data });
      toast.success(t('Backup restored'), 'Settings, services, integrations and incidents were imported.');
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      reload();
    } catch (err) {
      toast.error(t('Restore failed'), err instanceof SyntaxError ? t('The file is not valid JSON.') : errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader title={t('Backup and restore')} description={t('Export everything as JSON, send it to Telegram, or restore from a file.')} />
      <div className="grid gap-8">
        <Section
          title={t('Manual backup')}
          footer={
            <Button variant="primary" icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/backup')}>
              {t('Download JSON')}
            </Button>
          }
        >
          <Text variant="secondary">
            {t('Includes settings, services, integrations and incidents. The file contains secrets such as bot tokens, so store it safely.')}
          </Text>
        </Section>

        <form onSubmit={saveSchedule}>
          <Section
            title={t('Scheduled backup to Telegram')}
            footer={<>
              <Button icon={<PaperPlaneTiltIcon />} loading={testing} onClick={sendTest}>{t('Send to Telegram')}</Button>
              <Button type="submit" variant="primary" loading={saving}>{t('Save schedule')}</Button>
            </>}
          >
            <Text variant="secondary" size="sm">{t('Last Telegram backup')}: {formatTime(settings.lastBackupAt)}</Text>
            <Switch label={t('Send a backup automatically')} checked={auto} onCheckedChange={(v) => setAuto(Boolean(v))} />
            {auto && (
              <div className="grid items-start gap-4 md:grid-cols-3">
                <Select label={t('Frequency')} value={interval} onValueChange={(v) => setIntervalDays((v as string) ?? '1')} items={tItems(INTERVALS)} />
                <div className="grid justify-items-start gap-2">
                  <SensitiveInput {...NOT_A_PASSWORD}
                    label={savedToken ? t('New bot token') : t('Bot token')}
                    required={false}
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    description={savedToken
                      ? <>{t('Leave empty to keep the saved token')} <bdi className="font-mono">…{savedToken}</bdi></>
                      : t('Leave empty to use the alert bot.')}
                  />
                  {savedToken && (
                    <Button size="sm" onClick={() => save({ autoBackupBotToken: '' }, t('Backups now use the alert bot'))}>{t('Use the alert bot instead')}</Button>
                  )}
                </div>
                <Input
                  label={t('Chat ID')}
                  required={false}
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  placeholder="-100123456789"
                  description={t('Leave empty to use the backup chat of the Telegram integration.')}
                />
              </div>
            )}
          </Section>
        </form>

        <Section
          title={t('Restore')}
          description={t('Existing items with the same ID are overwritten; incidents are added.')}
          footer={
            <ConfirmButton
              variant="destructive"
              size="base"
              disabled={!file}
              title={t('Restore from this backup?')}
              description={t('Current settings and matching services and integrations are overwritten. This cannot be undone.')}
              confirmLabel={t('Restore backup')}
              onConfirm={restore}
            >
              {t('Restore backup')}
            </ConfirmButton>
          }
        >
          <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" id="restore-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <div className="flex items-center gap-3">
            <Button icon={<UploadSimpleIcon />} onClick={() => fileInput.current?.click()}>{t('Choose file')}</Button>
            <Text variant="secondary">{file ? file.name : t('No file chosen')}</Text>
          </div>
        </Section>
      </div>
    </>
  );
}
