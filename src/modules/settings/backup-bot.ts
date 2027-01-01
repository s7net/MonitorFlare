import { getJson, setJson } from '@/shared/kv';
import type { Env } from '@/shared/types';
import type { NotificationService } from '../notifications/service';
import { restoreTables, readBackupText } from './backup';

// The bot of the backup section can also restore: from its last backups, or from files sent to it.
// Every key starts with backup_, so none of this is in a backup or changed by one.
const HOOK = 'backup_bot', LIST = 'backup_files', JOB = 'backup_restore', INBOX = 'backup_inbox:';
const PATH = '/api/telegram/backup';
const KEEP = 10;
/** A bot can download files of up to 20 MB. */
const MAX_FILE = 20 * 1024 * 1024;
/** A run that has not ended after this long was stopped, and its file is tried again. */
const STUCK = 2 * 60_000, TRIES = 3;

interface Hook { token: string; secret: string }
interface Part { part: number; last: boolean; id: string }
interface Saved { at: number; bot: string; kind: BackupKind; history: boolean; parts: Part[] }
interface Job { token: string; chat: string; message: number; files: string[]; i: number; copied: boolean; tries: number; busy: number; error?: string }
export type BackupKind = 'auto' | 'manual' | 'copy';

const KIND: Record<BackupKind, string> = { auto: 'خودکار', manual: 'دستی', copy: 'پیش از بازیابی' };
const fa = (n: number) => n.toLocaleString('fa-IR');
const when = (at: number) => new Date(at).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' });
/** A token starts with the bot's own number. File ids only work for the bot that sent them. */
const botOf = (token: string) => token.split(':')[0];
const complete = (parts: Part[]) => parts.some((p) => p.last && p.part === parts.length);
const inOrder = (parts: Part[]) => [...parts].sort((a, b) => a.part - b.part);

const LIST_BUTTON = { text: '🗂 فهرست پشتیبان‌ها', callback_data: 'list' };
const restoreButton = (from: 'l' | 'i', at: number) => ({ text: '♻️ بازیابی این پشتیبان', callback_data: `pick:${from}:${at}` });

async function telegram<T = any>(token: string, method: string, body: object = {}): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  const answer = await response.json().catch(() => ({})) as { ok?: boolean; result?: T; description?: string };
  if (!response.ok || !answer.ok) throw new Error(`Telegram API error: ${response.status} - ${answer.description ?? ''}`);
  return answer.result as T;
}

async function openFile(token: string, id: string): Promise<Response> {
  const { file_path } = await telegram<{ file_path: string }>(token, 'getFile', { file_id: id });
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${file_path}`);
  if (!response.ok || !response.body) throw new Error(`Telegram API error: ${response.status}`);
  return response;
}

/** Only the start of the file: which backup it belongs to, and which part it is. */
async function readHead(token: string, id: string): Promise<{ at: number; part: number; last: boolean } | undefined> {
  const reader = (await openFile(token, id)).body!.getReader(), decoder = new TextDecoder();
  let head = '';
  while (head.length < 300) {
    const { done, value } = await reader.read();
    if (done) break;
    head += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  const found = /^\{"version":"4[^"]*","exportedAt":"([^"]+)","history":(?:true|false)(?:,"part":(\d+),"last":(true|false))?,"tables":/.exec(head);
  const at = Date.parse(found?.[1] ?? '');
  return found && !isNaN(at) ? { at, part: Number(found[2] ?? 1), last: found[3] !== 'false' } : undefined;
}

/** Buttons for a backup that was just sent, or none when the bot does not answer. */
export async function backupButtons(db: D1Database, token: string, at: string) {
  return (await getJson<Hook | null>(db, HOOK, null))?.token === token ? [[restoreButton('l', Date.parse(at))], [LIST_BUTTON]] : undefined;
}

/** Keeps where the last backups are in Telegram. */
export async function rememberBackup(db: D1Database, token: string, kind: BackupKind, history: boolean, at: string, part: Part): Promise<void> {
  const time = Date.parse(at), bot = botOf(token);
  const list = await getJson<Saved[]>(db, LIST, []);
  let saved = list.find((b) => b.at === time && b.bot === bot);
  if (!saved) list.unshift(saved = { at: time, bot, kind, history, parts: [] });
  saved.parts = [...saved.parts.filter((p) => p.part !== part.part), part];
  await setJson(db, LIST, list.slice(0, KEEP));
}

export class BackupBot {
  private db: D1Database;
  constructor(env: Env, private sender: NotificationService, private paid: boolean) { this.db = env.DB; }

  async isOn(): Promise<boolean> {
    const hook = await getJson<Hook | null>(this.db, HOOK, null);
    return Boolean(hook) && (await this.sender.backupTarget().catch(() => null))?.botToken === hook!.token;
  }

  async turnOn(origin: string): Promise<void> {
    const { botToken: token, chatId } = await this.sender.backupTarget();
    // A bot sends its messages to one address only, so taking it over would break the other program.
    const { url } = await telegram<{ url?: string }>(token, 'getWebhookInfo');
    if (url && !url.endsWith(PATH)) throw new Error('This bot already answers for another program. Make a separate bot for backups.');
    const before = await getJson<Hook | null>(this.db, HOOK, null);
    const secret = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
    await telegram(token, 'setWebhook', { url: origin + PATH, secret_token: secret, allowed_updates: ['message', 'channel_post', 'callback_query'], drop_pending_updates: true });
    await setJson(this.db, HOOK, { token, secret } satisfies Hook);
    if (before && before.token !== token) await telegram(before.token, 'deleteWebhook').catch(() => {});
    // A channel has no commands.
    await telegram(token, 'setMyCommands', { commands: [{ command: 'backups', description: 'بازیابی از پشتیبان' }], scope: { type: 'chat', chat_id: chatId } }).catch(() => {});
    await telegram(token, 'sendMessage', { chat_id: chatId, reply_markup: { inline_keyboard: [[LIST_BUTTON]] },
      text: '♻️ بازیابی از تلگرام روشن شد\n\nاز فهرست زیر یکی از ۱۰ پشتیبان آخر را برگردانید، یا فایل پشتیبان را همین‌جا بفرستید. اگر پشتیبان چند بخش دارد، همه‌ی بخش‌ها را بفرستید.\n\nفهرست با دستور /backups هم باز می‌شود.' });
  }

  async turnOff(): Promise<void> {
    const hook = await getJson<Hook | null>(this.db, HOOK, null);
    if (!hook) return;
    await this.db.prepare('DELETE FROM settings WHERE key = ?').bind(HOOK).run();
    await telegram(hook.token, 'deleteWebhook').catch((err) => console.error('[BACKUP] Webhook was not removed:', err));
  }

  /** What Telegram sends. False when it did not come from Telegram. */
  async receive(secret: string | undefined, update: any): Promise<boolean> {
    const hook = await getJson<Hook | null>(this.db, HOOK, null);
    if (!hook || !secret || secret !== hook.secret) return false;
    const target = await this.sender.backupTarget().catch(() => null);
    if (target?.botToken !== hook.token) return true;
    const press = update?.callback_query, message = press?.message ?? update?.message ?? update?.channel_post;
    const chat = message?.chat;
    if (!chat || ![String(chat.id), `@${chat.username}`.toLowerCase()].includes(String(target.chatId).trim().toLowerCase())) return true;
    const asked = /^\/(start|backups?|restore)(@\w+)?\b/i.test(message.text ?? '');
    if (!press && !asked && !message.document) return true;

    // In a group only its admins. Only they can write in a channel, but everyone in it can press a button.
    const trusted = chat.type === 'private' || (!press && (update.channel_post || message.sender_chat?.id === chat.id))
      || ['creator', 'administrator'].includes((await telegram(hook.token, 'getChatMember', { chat_id: chat.id, user_id: (press ?? message).from?.id }).catch(() => null))?.status);
    const say = (text: string, buttons: object[][] = []) => telegram(hook.token, press ? 'editMessageText' : 'sendMessage', {
      chat_id: chat.id, text, ...(press ? { message_id: message.message_id } : message.document && { reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } }),
      reply_markup: { inline_keyboard: buttons },
    });
    if (press) await telegram(hook.token, 'answerCallbackQuery', { callback_query_id: press.id, ...(!trusted && { text: 'فقط مدیرهای این چت می‌توانند بازیابی کنند.', show_alert: true }) }).catch(() => {});
    if (!trusted) return true;

    if (message.document && !press) return await this.takeFile(hook.token, message.document, say), true;
    const [what, from, time] = String(press?.data ?? 'list').split(':');
    // The file of a backup keeps its caption; what follows comes as a new message.
    const open = (text: string, buttons: object[][]) => (press && message.document
      ? telegram(hook.token, 'sendMessage', { chat_id: chat.id, text, reply_markup: { inline_keyboard: buttons } }) : say(text, buttons));
    const list = (await getJson<Saved[]>(this.db, LIST, [])).filter((b) => b.bot === botOf(hook.token));

    if (what === 'no') {
      if (from === 'i') await this.clearInbox(Number(time));
      await say('بازیابی لغو شد و چیزی تغییر نکرد.', [[LIST_BUTTON]]);
    } else if (what === 'pick' || what === 'go') {
      const at = Number(time), saved = list.find((b) => b.at === at);
      const parts = from === 'i' ? await this.inbox(at) : saved?.parts ?? [];
      if (!parts.length) return await open('این پشتیبان دیگر در فهرست نیست. فایلش را همین‌جا بفرستید تا بازیابی شود.', [[LIST_BUTTON]]), true;
      if (what === 'pick') {
        await open([`♻️ بازیابی از پشتیبان ${when(at)}؟`,
          [`${fa(parts.length)} فایل`, saved && from === 'l' && KIND[saved.kind], saved && from === 'l' && !saved.history && 'بدون تاریخچه‌ی نمودارها'].filter(Boolean).join(' · '),
          !complete(parts) && '⚠️ بعضی از بخش‌های این پشتیبان نیست و فقط همین‌ها برمی‌گردد.',
          'اول یک نسخه از وضعیت فعلی به همین چت می‌آید. بعد موارد هم‌شناسه جایگزین می‌شوند و بقیه می‌مانند. نام کاربری، رمز و آدرس پنل شما تغییر نمی‌کند.'].filter(Boolean).join('\n\n'),
        [[{ text: '✅ بله، بازیابی کن', callback_data: `go:${from}:${at}` }], [{ text: 'لغو', callback_data: `no:${from}:${at}` }]]);
        return true;
      }
      const job: Job = { token: hook.token, chat: String(chat.id), message: message.message_id, files: inOrder(parts).map((p) => p.id), i: 0, copied: false, tries: 0, busy: 0 };
      // Only one at a time, however often the button is pressed.
      const { meta } = await this.db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(JOB, JSON.stringify(job)).run();
      if (!meta.changes) return true;
      if (from === 'i') await this.clearInbox(at);
      await say('⏳ بازیابی شروع شد. اول از وضعیت فعلی نسخه گرفته می‌شود.').catch(() => {});
      await this.step();
    } else if (!list.length) {
      await open('هنوز پشتیبانی در فهرست نیست. پشتیبان‌های بعدی اینجا می‌آیند. برای فایل‌های قبلی، خود فایل را همین‌جا بفرستید.', []);
    } else {
      await open('کدام پشتیبان را برمی‌گردانید؟', list.map((b) => [{
        text: [when(b.at), KIND[b.kind], !b.history && 'بدون تاریخچه', !complete(b.parts) && 'ناقص'].filter(Boolean).join(' · '), callback_data: `pick:l:${b.at}`,
      }]));
    }
    return true;
  }

  private async takeFile(token: string, file: { file_id: string; file_size?: number }, say: (text: string, buttons?: object[][]) => Promise<unknown>) {
    if ((file.file_size ?? 0) > MAX_FILE) return say('این فایل از ۲۰ مگابایت بزرگ‌تر است و ربات نمی‌تواند دانلودش کند. آن را از پنل بازیابی کنید.');
    const head = await readHead(token, file.file_id);
    if (!head) return say('این فایل پشتیبان MonitorFlare نیست یا مال نسخه‌ی قدیمی است. فایل‌های قدیمی را از پنل بازیابی کنید.');
    // One row for each file: several sent together arrive at the same moment.
    await this.db.batch([
      this.db.prepare('DELETE FROM settings WHERE key GLOB ? AND value ->> ? < ?').bind(INBOX + '*', '$.got', Date.now() - 24 * 3600_000),
      this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(`${INBOX}${head.at}:${head.part}`, JSON.stringify({ part: head.part, last: head.last, id: file.file_id, got: Date.now() })),
    ]);
    const parts = await this.inbox(head.at);
    if (complete(parts)) return say(`✅ پشتیبان ${when(head.at)} کامل رسید (${fa(parts.length)} فایل).`, [[restoreButton('i', head.at)]]);
    const end = parts.find((p) => p.last)?.part ?? Math.max(...parts.map((p) => p.part));
    const lack = Array.from({ length: end }, (_, i) => i + 1).filter((n) => !parts.some((p) => p.part === n));
    return say(`بخش ${fa(head.part)} از پشتیبان ${when(head.at)} رسید.\n${[lack.length && `بخش ${lack.map(fa).join('، ')}`, !parts.some((p) => p.last) && 'بخش‌های بعدی تا آخرین بخش'].filter(Boolean).join(' و ')} را هم بفرستید.`);
  }

  private async inbox(at: number): Promise<Part[]> {
    const { results } = await this.db.prepare('SELECT value FROM settings WHERE key GLOB ?').bind(`${INBOX}${at}:*`).all<{ value: string }>();
    return results.map((r) => JSON.parse(r.value));
  }
  private async clearInbox(at: number) {
    await this.db.prepare('DELETE FROM settings WHERE key GLOB ?').bind(`${INBOX}${at}:*`).run();
  }

  private async botSettings(): Promise<string> {
    const { results } = await this.db.prepare("SELECT key, value FROM settings WHERE key IN ('auto_backup_bot_token', 'auto_backup_chat_id') ORDER BY key").all();
    return JSON.stringify(results);
  }

  /** Restores the next file of a started restore. The free plan does one in a run and the cron goes on with the rest. */
  async step(): Promise<void> {
    const until = Date.now() + (this.paid ? 15_000 : 0);
    do {
      const job = await getJson<Job | null>(this.db, JOB, null);
      if (!job || Date.now() - job.busy < STUCK) return;
      const tell = (text: string, buttons: object[][] = []) => telegram(job.token, 'editMessageText', { chat_id: job.chat, message_id: job.message, text, reply_markup: { inline_keyboard: buttons } })
        .catch((err) => console.error('[BACKUP] Restore message failed:', err));
      const total = job.files.length;
      const giveUp = async (error = 'زمان اجرا کافی نبود') => {
        await this.db.prepare('DELETE FROM settings WHERE key = ?').bind(JOB).run();
        await tell(`❌ بازیابی متوقف شد.\n\n${job.copied ? `${fa(job.i)} از ${fa(total)} فایل برگشت و بقیه نه. نسخه‌ی قبل از بازیابی در همین چت هست.` : 'نسخه‌ی وضعیت فعلی فرستاده نشد، پس چیزی تغییر نکرد.'}\n\nخطا: ${error}`, [[LIST_BUTTON]]);
      };
      if (job.tries >= TRIES) return giveUp(job.error);
      // Counted before the work, so a file that ends the run is not tried forever.
      job.tries++;
      await setJson(this.db, JOB, { ...job, busy: Date.now() });
      try {
        if (!job.copied) {
          await this.sender.sendBackupToTelegram('copy', null, false);
          job.copied = true;
          await setJson(this.db, JOB, { ...job, busy: Date.now() });
        }
        const before = await this.botSettings();
        await restoreTables(this.db, readBackupText(await (await openFile(job.token, job.files[job.i])).text()));
        // A backup of another installation has its own bot; the one that is being used here stays.
        if (await this.botSettings() !== before) {
          const put = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
          await this.db.batch([put.bind('auto_backup_bot_token', job.token), put.bind('auto_backup_chat_id', job.chat)]);
        }
      } catch (err) {
        console.error('[BACKUP] Restore from Telegram failed:', err);
        job.error = err instanceof Error ? err.message : 'Unknown error';
        if (job.tries >= TRIES) return giveUp(job.error);
        await setJson(this.db, JOB, { ...job, busy: 0 });
        return void await tell(`⏳ فایل ${fa(job.i + 1)} از ${fa(total)} برنگشت. تا یک دقیقه‌ی دیگر دوباره تلاش می‌شود.`);
      }
      job.i++;
      if (job.i >= total) {
        await this.db.prepare('DELETE FROM settings WHERE key = ?').bind(JOB).run();
        return void await tell(`✅ بازیابی تمام شد (${fa(total)} فایل).\n\nنام کاربری و رمز شما تغییری نکرد. اگر نتیجه آن چیزی نبود که می‌خواستید، از فهرست نسخه‌ی «${KIND.copy}» را برگردانید.`, [[LIST_BUTTON]]);
      }
      await setJson(this.db, JOB, { ...job, tries: 0, busy: 0, error: undefined });
      await tell(`⏳ ${fa(job.i)} از ${fa(total)} فایل برگشت. ${this.paid ? '' : 'هر دقیقه یک فایل برمی‌گردد.'}`);
    } while (Date.now() < until);
  }
}
