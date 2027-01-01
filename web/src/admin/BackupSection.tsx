import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banner, Button, Input, Select, SensitiveInput, Switch, Text } from '@cloudflare/kumo';
import { CheckCircleIcon, DownloadSimpleIcon, PaperPlaneTiltIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { formatTime } from '../components/common';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast, NOT_A_PASSWORD } from './ui';
import { isFa, t, tItems } from '../i18n';
import { num } from '../format';
import type { Notification } from '../types';
import { BACKUP_MINUTES } from '../../../src/shared/backup';
import { describeBackup, downloadBackup, restoreBackup, sendBackup } from './backup-file';

// In minutes.
const INTERVALS = {
  '30': t('Every half hour'),
  '60': t('Every hour'),
  '360': t('Every 6 hours'),
  '720': t('Every 12 hours'),
  '1440': t('Every day'),
  '10080': t('Every week'),
  custom: t('Custom'),
};
const UNITS = { '1': t('Minutes'), '60': t('Hours'), '1440': t('Days') };

export function BackupSection({ settings, save, reload }: SettingsProps) {
  const toast = useToast();
  const [auto, setAuto] = useState(Boolean(settings.autoBackupTelegram));
  const savedMinutes = Math.round((settings.autoBackupIntervalDays || 1) * 1440);
  const [choice, setChoice] = useState(String(savedMinutes) in INTERVALS ? String(savedMinutes) : 'custom');
  const [unit, setUnit] = useState(savedMinutes % 1440 === 0 ? '1440' : savedMinutes % 60 === 0 ? '60' : '1');
  const [amount, setAmount] = useState(String(savedMinutes / Number(unit)));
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
        autoBackupIntervalDays: (choice === 'custom' ? Number(amount) * Number(unit) : Number(choice)) / 1440,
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
      const form = { botToken: botToken.trim(), chatId: chatId.trim() };
      if (what === 'file') await sendBackup(form);
      else await api('/api/admin/backup/telegram', { method: 'POST', json: { ...form, test: true } });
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

  // Restoring from Telegram; null until the server has answered.
  const [bot, setBot] = useState<boolean | null>(null);
  const [turning, setTurning] = useState(false);
  useEffect(() => {
    api<{ on: boolean }>('/api/admin/backup/bot').then((r) => setBot(r.on), () => setBot(false));
  }, [settings.autoBackupBotTokenEnd]);
  const turnBot = async () => {
    setTurning(true);
    try {
      const { on } = await api<{ on: boolean }>('/api/admin/backup/bot', { method: 'POST', json: { on: !bot } });
      setBot(on);
      toast.success(t(on ? 'Restore from Telegram is on' : 'Restore from Telegram is off'), on ? t('The bot sent a message with the list of backups.') : undefined);
    } catch (err) {
      toast.error(t('Nothing changed'), errorMessage(err));
    } finally {
      setTurning(false);
    }
  };

  const [files, setFiles] = useState<{ name: string; data: any }[]>([]);
  const about = files.length ? describeBackup(files.map((f) => f.data)) : undefined;
  const partOf = (data: any): number => data.part ?? 1;
  const [over, setOver] = useState(false);
  const choose = async (chosen: File[]) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!chosen.length) return;
    try {
      const added = await Promise.all(chosen.map(async (f) => ({ name: f.name, data: JSON.parse(await f.text()) })));
      describeBackup(added.map((f) => f.data));
      // Parts of the same backup join the ones already here; another backup takes their place.
      const numbers = added.map((f) => partOf(f.data));
      const stay = files.filter((f) => f.data.tables && f.data.exportedAt === added[0].data.exportedAt && !numbers.includes(partOf(f.data)));
      if (!stay.length) setSaved(false);
      setFiles([...stay, ...added.filter((_, i) => numbers.indexOf(numbers[i]) === i)].sort((a, b) => partOf(a.data) - partOf(b.data)));
    } catch (err) {
      toast.error(t('This file cannot be restored'), err instanceof SyntaxError ? t('The file is not valid JSON.') : errorMessage(err));
    }
  };
  const [restoring, setRestoring] = useState<number | null>(null);
  const restore = async () => {
    if (!files.length) return;
    setRestoring(0);
    // The downloaded copy is there either way, so an installation without a Telegram bot can go on.
    const copy = await sendBackup({}).then(() => '', errorMessage);
    if (copy) toast.error(t('The copy for Telegram was not sent'), copy);
    try {
      await restoreBackup(files.map((f) => f.data), setRestoring);
      toast.success(t('Backup restored'), t('Your sign-in did not change.'));
      setFiles([]);
      setSaved(false);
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
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Select label={t('Frequency')} value={choice} onValueChange={(v) => setChoice(String(v ?? '1440'))} items={tItems(INTERVALS)} />
                {choice === 'custom' && (
                  <div className="grid grid-cols-2 items-start gap-4">
                    <Input label={t('Every')} type="number" inputMode="decimal" dir="ltr" required step="any"
                      min={BACKUP_MINUTES.min / Number(unit)} max={BACKUP_MINUTES.max / Number(unit)}
                      value={amount} onChange={(e) => setAmount(e.target.value)} description={t('At least half an hour')} />
                    <Select label={t('Unit')} value={unit} onValueChange={(v) => setUnit(String(v ?? '60'))} items={tItems(UNITS)} />
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line bg-kumo-fill/40 px-4 py-3">
              <div className="grid max-w-xl gap-0.5">
                <p className="font-medium">{t('Restore from Telegram')}</p>
                <p className="text-sm text-kumo-subtle">{t(bot
                  ? 'It is on. Send /backups to the bot for the last 10 backups, or send it the backup files.'
                  : 'The bot lists the last 10 backups with a restore button, and restores the files you send it. It only works in the backup chat, and in a group only for its admins. Save the bot and chat first. Do not use a bot that another program reads.')}</p>
              </div>
              <Button type="button" loading={turning} disabled={bot === null} onClick={turnBot}>{t(bot ? 'Turn off' : 'Turn on')}</Button>
            </div>
            <Text variant="secondary" size="sm">{t('Last Telegram backup')}: {formatTime(settings.lastBackupAt)}</Text>
            {settings.workersPlan !== 'paid' && <Text variant="secondary" size="sm">{t('The chart history is included. When it is large, the backup comes in several files, and with short intervals the history comes with only some of the backups.')}</Text>}
          </Section>
        </form>

        <Section
          title={t('Restore')}
          description={t('Items with the same ID are replaced and the others stay. Your username, password, two-step sign-in and panel address do not change. If the backup is several files, choose them together or add them one by one.')}
          footer={about ? (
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
          <input ref={fileInput} type="file" multiple accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label={t('Choose file')} onChange={(e) => choose([...(e.target.files ?? [])])} />
          <div
            className={`grid justify-items-center gap-3 rounded-lg border border-dashed px-4 py-6 text-center ${over ? 'border-kumo-brand bg-kumo-fill' : 'border-kumo-line'}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); if (restoring === null) void choose([...e.dataTransfer.files]); }}
          >
            <p className="text-sm text-kumo-subtle">{t(files.length ? 'Drop the other parts here, or choose them.' : 'Drop all parts of the backup here, or choose them.')}</p>
            <Button icon={<UploadSimpleIcon />} disabled={restoring !== null} onClick={() => fileInput.current?.click()}>{t(files.length ? 'Add files' : 'Choose files')}</Button>
          </div>
          {about && <>
            <ul className="grid divide-y divide-kumo-line overflow-hidden rounded-lg border border-kumo-line text-sm">
              {files.map((f) => (
                <li key={partOf(f.data)} className="flex items-center gap-3 px-3.5 py-2">
                  <span className="shrink-0">{isFa ? `بخش ${num(partOf(f.data))}` : `Part ${partOf(f.data)}`}</span>
                  <span dir="ltr" className="min-w-0 flex-1 truncate text-left font-mono text-kumo-subtle">{f.name}</span>
                  <Button type="button" size="sm" variant="ghost" shape="square" icon={<XIcon />} disabled={restoring !== null} aria-label={`${t('Remove')} ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))} />
                </li>
              ))}
            </ul>
            <dl className="grid gap-px overflow-hidden rounded-lg border border-kumo-line bg-kumo-line text-sm sm:grid-cols-2">
              {([
                ['Made at', formatTime(about.at)], ['Services', num(about.services)], ['Notifications', num(about.notifications)], ['Announcements', num(about.incidents)],
                ['Servers', num(about.nodes)], ['Chart history', t(about.history ? 'Included' : 'Not in this file')],
              ] as const).map(([name, value]) => (
                <div key={name} className="flex items-center justify-between gap-3 bg-kumo-base px-3.5 py-2.5"><dt className="text-kumo-subtle">{t(name)}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            {(about.lack.length > 0 || about.more) && <Banner variant="alert" size="sm" description={[
              about.lack.length > 0 && (isFa ? `بخش ${about.lack.map(num).join('، ')} انتخاب نشده.` : `Part ${about.lack.join(', ')} is not chosen.`),
              about.more && t('The last part is not chosen.'), t('Add the rest, or go on with only these.'),
            ].filter(Boolean).join(' ')} />}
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
