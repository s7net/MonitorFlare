import { useRef, useState, type FormEvent } from 'react';
import { Button, Input, Select, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { DownloadSimpleIcon, PaperPlaneTiltIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { formatTime } from '../components/common';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast } from './ui';

const INTERVALS = {
  '0.25': 'Every 6 hours',
  '0.5': 'Every 12 hours',
  '1': 'Every day',
  '3': 'Every 3 days',
  '7': 'Every week',
};

export function BackupSection({ settings, save, reload }: SettingsProps) {
  const toast = useToast();
  const [auto, setAuto] = useState(Boolean(settings.autoBackupTelegram));
  const [interval, setIntervalDays] = useState(String(settings.autoBackupIntervalDays ?? 1));
  const [botToken, setBotToken] = useState(settings.autoBackupBotToken || '');
  const [chatId, setChatId] = useState(settings.autoBackupChatId || '');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const saveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await save(
      {
        autoBackupTelegram: auto,
        autoBackupIntervalDays: parseFloat(interval) || 1,
        autoBackupBotToken: botToken.trim(),
        autoBackupChatId: chatId.trim(),
      },
      'Backup schedule saved',
    );
    setSaving(false);
  };

  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    try {
      await api('/api/admin/backup/telegram', { method: 'POST', json: { botToken: botToken.trim(), chatId: chatId.trim() } });
      toast.success('Test backup sent to Telegram');
      reload();
    } catch (err) {
      toast.error('Test backup failed', errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const sendNow = async () => {
    setSending(true);
    try {
      await api('/api/admin/backup/telegram', { method: 'POST' });
      toast.success('Backup sent to Telegram');
      reload();
    } catch (err) {
      toast.error('Backup failed', errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const restore = async () => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await api('/api/admin/restore', { method: 'POST', json: data });
      toast.success('Backup restored', 'Settings, services, integrations and incidents were imported.');
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      reload();
    } catch (err) {
      toast.error('Restore failed', err instanceof SyntaxError ? 'The file is not valid JSON.' : errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader title="Backup and restore" description="Export everything as JSON, send it to Telegram, or restore from a file." />
      <div className="grid gap-8">
        <Section
          title="Manual backup"
          footer={
            <>
              <Button icon={<PaperPlaneTiltIcon />} loading={sending} onClick={sendNow}>Send to Telegram</Button>
              <Button variant="primary" icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/backup')}>
                Download JSON
              </Button>
            </>
          }
        >
          <Text variant="secondary">
            Includes settings, services, integrations and incidents. The file contains secrets such as bot tokens, so store it safely.
          </Text>
          <Text variant="secondary" size="sm">Last Telegram backup: {formatTime(settings.lastBackupAt)}</Text>
        </Section>

        <form onSubmit={saveSchedule}>
          <Section
            title="Scheduled backup to Telegram"
            footer={<>
              <Button icon={<PaperPlaneTiltIcon />} loading={testing} onClick={sendTest}>Send test backup</Button>
              <Button type="submit" variant="primary" loading={saving}>Save schedule</Button>
            </>}
          >
            <Switch label="Send a backup automatically" checked={auto} onCheckedChange={(v) => setAuto(Boolean(v))} />
            {auto && (
              <div className="grid items-start gap-4 md:grid-cols-3">
                <Select label="Frequency" value={interval} onValueChange={(v) => setIntervalDays((v as string) ?? '1')} items={INTERVALS} />
                <SensitiveInput
                  label="Bot token"
                  required={false}
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  description="Leave empty to use the alert bot."
                />
                <Input
                  label="Chat ID"
                  required={false}
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  placeholder="-100123456789"
                  description="Leave empty to use the backup chat of the Telegram integration."
                />
              </div>
            )}
          </Section>
        </form>

        <Section
          title="Restore"
          description="Existing items with the same ID are overwritten; incidents are added."
          footer={
            <ConfirmButton
              variant="destructive"
              size="base"
              disabled={!file}
              title="Restore from this backup?"
              description="Current settings and matching services and integrations are overwritten. This cannot be undone."
              confirmLabel="Restore backup"
              onConfirm={restore}
            >
              Restore backup
            </ConfirmButton>
          }
        >
          <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" id="restore-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <div className="flex items-center gap-3">
            <Button icon={<UploadSimpleIcon />} onClick={() => fileInput.current?.click()}>Choose file</Button>
            <Text variant="secondary">{file ? file.name : 'No file chosen'}</Text>
          </div>
        </Section>
      </div>
    </>
  );
}
