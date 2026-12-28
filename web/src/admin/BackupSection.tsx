import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Select, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { CheckCircleIcon, DownloadSimpleIcon, PaperPlaneTiltIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { formatTime } from '../components/common';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast, NOT_A_PASSWORD } from './ui';
import { isFa, t, tItems } from '../i18n';
import { num } from '../format';
import type { Notification } from '../types';
import { describeBackup, downloadBackup, restoreBackup } from './backup-file';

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

  // Set in the Telegram integration before this page had its own; saving here moves it.
  useEffect(() => {
    if (settings.autoBackupChatId) return;
    api<Notification[]>('/api/notifications').then((all) => {
      const old = all.find((n) => n.type === 'telegram' && n.enabled && n.config.backupChatId)?.config.backupChatId;
      if (old) setChatId((id) => id || old);
    }, () => {});
  }, [settings.autoBackupChatId]);

  const [sending, setSending] = useState<'test' | 'file' | null>(null);
  const send = async (what: 'test' | 'file') => {
    setSending(what);
    try {
      await api('/api/admin/backup/telegram', { method: 'POST', json: { botToken: botToken.trim(), chatId: chatId.trim(), test: what === 'test' } });
      toast.success(t(what === 'test' ? 'Test message sent to the backup chat' : 'Backup sent to Telegram'));
      if (what === 'file') reload();
    } catch (err) {
      toast.error(t(what === 'test' ? 'Test message was not sent' : 'Backup was not sent'), errorMessage(err));
    } finally {
      setSending(null);
    }
  };

  // How far a download or a restore is, in percent.
  const [loaded, setLoaded] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const download = async () => {
    setLoaded(0);
    try {
      await downloadBackup(setLoaded);
      setSaved(true);
    } catch (err) {
      toast.error(t('Backup was not downloaded'), errorMessage(err));
    } finally {
      setLoaded(null);
    }
  };

  const [file, setFile] = useState<{ name: string; data: any } | null>(null);
  const about = file && describeBackup(file.data);
  const choose = async (chosen?: File) => {
    if (!chosen) return;
    setSaved(false);
    try {
      const data = JSON.parse(await chosen.text());
      if (!describeBackup(data)) throw new Error('Invalid backup file structure');
      setFile({ name: chosen.name, data });
    } catch (err) {
      setFile(null);
      toast.error(t('This file cannot be restored'), err instanceof SyntaxError ? t('The file is not valid JSON.') : errorMessage(err));
    }
  };
  const [restoring, setRestoring] = useState<number | null>(null);
  const restore = async () => {
    if (!file) return;
    setRestoring(0);
    // The downloaded copy is there either way, so an installation without a Telegram bot can go on.
    const copy = await api('/api/admin/backup/telegram', { method: 'POST', json: {} }).then(() => '', errorMessage);
    if (copy) toast.error(t('The copy for Telegram was not sent'), copy);
    try {
      await restoreBackup(file.data, setRestoring);
      toast.success(t('Backup restored'), t('Your sign-in did not change.'));
      setFile(null);
      setSaved(false);
      if (fileInput.current) fileInput.current.value = '';
      reload();
    } catch (err) {
      toast.error(t('Restore stopped partway'), errorMessage(err));
    } finally {
      setRestoring(null);
    }
  };
  const percent = (label: string, n: number | null) => (n === null ? t(label) : `${t(label)} ${isFa ? `${num(n)}٪` : `${n}%`}`);

  return (
    <>
      <PageHeader title={t('Backup and restore')} description={t('Export everything as JSON, send it to Telegram, or restore from a file.')} />
      <div className="grid gap-8">
        <Section
          title={t('Manual backup')}
          footer={
            <Button variant="primary" icon={<DownloadSimpleIcon />} loading={loaded !== null} disabled={restoring !== null} onClick={download}>
              {percent('Download JSON', loaded)}
            </Button>
          }
        >
          <Text variant="secondary">
            {t('Everything is in it: settings, services, groups, integrations, announcements, maintenance, servers, team accounts and 30 days of history. Only your own username, password and two-step sign-in are left out. The file has secrets such as bot tokens, so keep it safe.')}
          </Text>
        </Section>

        <form onSubmit={saveSchedule}>
          <Section
            title={t('Backup to Telegram')}
            description={t('Backups go through this bot to this chat, apart from the alerts.')}
            footer={<>
              <Button type="button" icon={<PaperPlaneTiltIcon />} loading={sending === 'test'} disabled={sending !== null} onClick={() => send('test')}>{t('Send a test message')}</Button>
              <Button type="button" loading={sending === 'file'} disabled={sending !== null} onClick={() => send('file')}>{t('Send a backup now')}</Button>
              <Button type="submit" variant="primary" loading={saving}>{t('Save')}</Button>
            </>}
          >
            <div className="grid items-start gap-4 md:grid-cols-2">
              <div className="grid justify-items-stretch gap-2">
                <div className="ltr-field">
                  <SensitiveInput {...NOT_A_PASSWORD}
                    label={savedToken ? t('New bot token') : t('Bot token')}
                    required={false}
                    placeholder="123456789:ABCdef…"
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    description={savedToken
                      ? <>{t('Leave empty to keep the saved token')} <bdi className="font-mono">…{savedToken}</bdi></>
                      : t('Leave empty to use the alert bot.')}
                  />
                </div>
                {savedToken && (
                  <Button type="button" size="sm" className="justify-self-start" onClick={() => save({ autoBackupBotToken: '' }, t('Backups now use the alert bot'))}>{t('Use the alert bot instead')}</Button>
                )}
              </div>
              <Input
                label={t('Backup chat ID')}
                required={false}
                dir="ltr"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="-100123456789"
                description={t('Left empty, backups go to the chat of the alerts.')}
              />
            </div>
            <Switch label={t('Send a backup automatically')} checked={auto} onCheckedChange={(v) => setAuto(Boolean(v))} />
            {auto && (
              <div className="md:w-1/2 md:pe-2">
                <Select label={t('Frequency')} value={interval} onValueChange={(v) => setIntervalDays((v as string) ?? '1')} items={tItems(INTERVALS)} />
              </div>
            )}
            <Text variant="secondary" size="sm">{t('Last Telegram backup')}: {formatTime(settings.lastBackupAt)}</Text>
            {settings.workersPlan !== 'paid' && <Text variant="secondary" size="sm">{t('On the free Workers plan the Telegram file has everything except the 30 days of chart history. The downloaded file has that too.')}</Text>}
          </Section>
        </form>

        <Section
          title={t('Restore')}
          description={t('Items with the same ID are replaced and the others stay. Your username, password, two-step sign-in and panel address do not change.')}
          footer={file && about ? (
            <ConfirmButton
              variant="destructive"
              size="base"
              disabled={!saved || restoring !== null}
              title={t('Restore from this backup?')}
              description={t('First a copy of the current state is sent to the backup chat in Telegram, then the file is restored. Keep this page open until it ends.')}
              confirmLabel={t('Restore backup')}
              onConfirm={restore}
            >
              {percent(restoring === null ? 'Restore backup' : 'Restoring', restoring)}
            </ConfirmButton>
          ) : undefined}
        >
          <input ref={fileInput} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label={t('Choose file')} onChange={(e) => choose(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-3">
            <Button icon={<UploadSimpleIcon />} disabled={restoring !== null} onClick={() => fileInput.current?.click()}>{t('Choose file')}</Button>
            <Text variant="secondary"><bdi>{file ? file.name : t('No file chosen')}</bdi></Text>
          </div>
          {file && about && <>
            <dl className="grid gap-px overflow-hidden rounded-lg border border-kumo-line bg-kumo-line text-sm sm:grid-cols-2">
              {([
                ['Made at', formatTime(about.at)], ['Services', num(about.services)], ['Notifications', num(about.notifications)], ['Announcements', num(about.incidents)],
                ['Servers', num(about.nodes)], ['Chart history', t(about.history ? 'Included' : 'Not in this file')],
              ] as const).map(([name, value]) => (
                <div key={name} className="flex items-center justify-between gap-3 bg-kumo-base px-3.5 py-2.5"><dt className="text-kumo-subtle">{t(name)}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            {about.old && <Text variant="secondary" size="sm">{t('This file is from an older version, which did not save servers, team accounts, maintenance or history.')}</Text>}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line bg-kumo-fill/40 px-4 py-3">
              <div className="grid gap-0.5">
                <p className="font-medium">{t('First save the current state')}</p>
                <p className="text-sm text-kumo-subtle">{t('If the result is not what you wanted, you can go back with this file.')}</p>
              </div>
              {saved
                ? <span role="status" className="flex items-center gap-2 text-sm"><CheckCircleIcon size={20} className="text-kumo-success" />{t('Downloaded')}</span>
                : <Button icon={<DownloadSimpleIcon />} loading={loaded !== null} onClick={download}>{percent('Download current state', loaded)}</Button>}
            </div>
          </>}
        </Section>
      </div>
    </>
  );
}
