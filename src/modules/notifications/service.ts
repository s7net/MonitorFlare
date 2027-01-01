import type { NotificationRepository } from './repository';
import type { Service, Env, SlackConfig, SystemSettings } from '@/shared/types';
import { TelegramProvider } from './providers/telegram';
import { composeAlert, sampleAlert } from '@/shared/alert-text';
import { downSince } from '@/shared/outage';
import { backupLimits, backupPart } from '../settings/backup';
import { backupButtons, rememberBackup, type BackupKind } from '../settings/backup-bot';
import type { BackupCursor } from '@/shared/backup';
import { NO_ALERTS, alertsTo } from '@/shared/alert-targets';
import { SlackProvider } from './providers/slack';
import { DiscordProvider } from './providers/discord';
import { CustomWebhookProvider } from './providers/webhook';
import { WebPushProvider, brandOf, iconOf, vapidSubject } from './providers/webpush';

export const SSL_TEMPLATE = `🔒 *SSL CERTIFICATE EXPIRING*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
⏳ *Details:* {{error}}
🕐 *Time:* \`{{time}}\``;

/** How long the test messages stay in the chat. */
export const TEST_SECONDS = 60;

export class NotificationService {
  constructor(
    private repository: NotificationRepository,
    private env?: Env,
    private settings?: SystemSettings
  ) {}

  async sendAlert(
    alertType: 'down' | 'recovery',
    service: Service,
    details: { responseTime: number; statusCode?: number; error?: string; region?: string },
    template: string,
    baseUrl: string,
    /** Set on a reminder: how long the service has been down. */
    minutesDown?: number
  ): Promise<void> {
    try {
      const ssl = template === SSL_TEMPLATE;
      const { text: messageText, card, reminder } = composeAlert(alertType, service, details, template, {
        lang: this.settings?.alertLang === 'en' ? 'en' : 'fa', minutesDown, ssl,
        wasDown: service.lastStatus === 'unhealthy' ? Math.max(0, Math.floor((Date.now() - downSince(service)) / 60_000)) : 0,
      });
      // The card and the message have it in their first line; the other destinations get it with the error.
      if (reminder) details = { ...details, error: `${reminder.plain} ${details.error ?? ''}`.trim() };

      const choice = this.settings?.alertTargets?.[service.id];
      if (choice?.includes(NO_ALERTS)) return;
      const dbNotifications = alertsTo(await this.repository.getAllNotifications(), choice).filter((n) => n.enabled);
      let sentCount = 0;
      const outages = this.outageMessages(service.id);
      const answers = alertType === 'recovery' ? await outages.read() : new Map<string, number>();
      const telegram = async (botToken: string, chatId: string) => {
        const id = await TelegramProvider.sendMessage(botToken, chatId, messageText, baseUrl, service.id,
          service.showUrl ? service.url : undefined, card, answers.get(String(chatId)));
        // A reminder is only kept when the first message is not known.
        if (id && alertType === 'down' && !ssl) await outages.save(chatId, id, !reminder);
      };

      // Send to registered integrations in database
      for (const notif of dbNotifications) {
        try {
          if (notif.type === 'telegram' && notif.config?.botToken && notif.config?.chatId) {
            await telegram(notif.config.botToken, notif.config.chatId);
            sentCount++;
          } else if (notif.type === 'slack' && notif.config?.webhookUrl) {
            await SlackProvider.send(
              notif.config as unknown as SlackConfig,
              service,
              { responseTime: details.responseTime, statusCode: details.statusCode || 0, error: details.error },
              baseUrl
            );
            sentCount++;
          } else if (notif.type === 'discord' && notif.config?.webhookUrl) {
            await DiscordProvider.send(
              notif.config.webhookUrl,
              alertType,
              service,
              details
            );
            sentCount++;
          } else if (notif.type === 'webhook' && notif.config?.webhookUrl) {
            await CustomWebhookProvider.send(
              notif.config.webhookUrl,
              notif.config.secretHeader,
              alertType,
              service,
              details
            );
            sentCount++;
          } else if (notif.type === 'webpush' && notif.config?.endpoint && this.env?.DB) {
            const down = alertType === 'down';
            const result = await WebPushProvider.send(this.env.DB, notif.config as any, {
              title: brandOf(this.settings),
              body: `${down ? '🔴' : '🟢'} ${service.name} ${down ? 'قطع شد' : 'دوباره در دسترس است'}\n`
                + (down ? (details.error || 'بررسی ناموفق بود') : `زمان پاسخ ${details.responseTime} میلی‌ثانیه`),
              icon: iconOf(this.settings),
              url: baseUrl ? `${baseUrl.replace(/\/$/, '')}/monitoring/${service.id}` : undefined,
              urgent: down,
            }, vapidSubject(baseUrl));
            // The browser unsubscribed or the user cleared site data: stop trying.
            if (result === 'gone') await this.repository.deleteNotification(notif.id);
            else sentCount++;
          }
        } catch (err) {
          console.error(`[NOTIFICATION] Failed to send to ${notif.type} integration:`, err);
        }
      }

      // Fallback: If no DB integrations, check env secrets TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID
      const botToken = this.env?.TELEGRAM_BOT_TOKEN;
      const chatId = this.env?.TELEGRAM_CHAT_ID;

      if (botToken && chatId && sentCount === 0) {
        try {
          await telegram(botToken, chatId);
          console.log('[NOTIFICATION] Sent alert via environment TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID');
        } catch (err) {
          console.error('[NOTIFICATION] Failed to send alert via env telegram secrets:', err);
        }
      }
      if (answers.size) await outages.forget();
    } catch (error) {
      console.error('[NOTIFICATION] Error in sendAlert:', error);
    }
  }

  /** The Telegram messages about a service's outage. An alert goes out even when the database does not answer. */
  private outageMessages(serviceId: string) {
    const db = this.env?.DB;
    const failed = (err: unknown) => { console.error('[NOTIFICATION] Outage message id:', err); };
    return {
      read: async () => new Map((await db?.prepare('SELECT chat_id, message_id FROM alert_messages WHERE service_id = ?').bind(serviceId)
        .all<{ chat_id: string; message_id: number }>().catch(failed))?.results.map((r) => [r.chat_id, r.message_id])),
      save: (chatId: string, messageId: number, replace: boolean) => db?.prepare(`INSERT OR ${replace ? 'REPLACE' : 'IGNORE'} INTO alert_messages VALUES (?, ?, ?)`)
        .bind(serviceId, String(chatId), messageId).run().catch(failed),
      forget: () => db?.prepare('DELETE FROM alert_messages WHERE service_id = ?').bind(serviceId).run().catch(failed),
    };
  }

  /**
   * Sends a sample outage and its recovery to every enabled Telegram chat, and takes them back after TEST_SECONDS:
   * the panel asks for that when its countdown ends, and the cron does it when the panel was closed.
   */
  async sendTest(templates: { down: string; recovery: string }, baseUrl: string): Promise<{ sent: number; error?: string }> {
    const lang = this.settings?.alertLang === 'en' ? 'en' : 'fa';
    const down = sampleAlert('down', templates.down, lang);
    const recovery = sampleAlert('recovery', templates.recovery, lang);
    const due = Date.now() + TEST_SECONDS * 1000;
    let sent = 0, error: string | undefined;
    await Promise.all([...await this.telegramChats()].map(async ([id, { botToken, chatId }]) => {
      try {
        let first: number | undefined;
        for (const [kind, message] of Object.entries({ down, recovery })) {
          const messageId = await TelegramProvider.sendMessage(botToken, chatId, message.text, baseUrl, undefined, 'https://example.com', message.card, first);
          first ??= messageId;
          if (messageId) await this.env!.DB.prepare('INSERT INTO alert_messages VALUES (?, ?, ?)').bind(`test:${due}:${id}:${kind}`, chatId, messageId).run();
        }
        sent++;
      } catch (err) {
        console.error('[NOTIFICATION] Test message:', err);
        error = err instanceof Error ? err.message : String(err);
      }
    }));
    return { sent, error };
  }

  /** Takes back the test messages whose time is over, or all of them. Returns why one could not be deleted. */
  async deleteTests(all = false): Promise<string | undefined> {
    const db = this.env!.DB;
    const { results } = await db.prepare(`SELECT service_id AS key, chat_id AS chat, message_id AS id FROM alert_messages
      WHERE service_id >= 'test:' AND service_id < 'test;'`).all<{ key: string; chat: string; id: number }>();
    const due = results.filter((r) => all || Number(r.key.split(':')[1]) <= Date.now());
    if (!due.length) return;
    const chats = await this.telegramChats(false);
    let error: string | undefined;
    await Promise.all(due.map(async ({ key, chat, id }) => {
      const [, at, notification] = key.split(':');
      const botToken = chats.get(notification)?.botToken;
      const problem = botToken && await TelegramProvider.deleteMessage(botToken, chat, id);
      error ||= problem || undefined;
      // The next cron tries again, for an hour.
      if (!problem || Number(at) < Date.now() - 3_600_000) await db.prepare('DELETE FROM alert_messages WHERE service_id = ? AND chat_id = ?').bind(key, chat).run();
    }));
    return error;
  }

  /** Telegram destinations by id; the one from the Worker's secrets, 'env', only counts when there is no other. */
  private async telegramChats(enabledOnly = true) {
    const chats = new Map<string, { botToken: string; chatId: string }>();
    for (const { id, type, enabled, config } of await this.repository.getAllNotifications()) {
      if (type === 'telegram' && (enabled || !enabledOnly) && config?.botToken && config?.chatId) chats.set(id, { botToken: config.botToken, chatId: String(config.chatId) });
    }
    const { TELEGRAM_BOT_TOKEN: botToken, TELEGRAM_CHAT_ID: chatId } = this.env ?? {};
    if (botToken && chatId && (!chats.size || !enabledOnly)) chats.set('env', { botToken, chatId: String(chatId) });
    return chats;
  }

  /** News about a server, to every enabled destination. */
  async sendNotice(notice: { bad: boolean; title: string; details: string; server: { id: string; name: string } }, baseUrl: string): Promise<void> {
    const { bad, details, server } = notice;
    const title = `${bad ? '🔴' : '🟢'} ${notice.title}`;
    const text = `${title}\n${details}`;
    const telegram = (botToken: string, chatId: string) => TelegramProvider.sendMessage(botToken, chatId, text, baseUrl, undefined, undefined, { title, error: details });
    const post = async (url: string, body: object, headers = {}) => {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    };
    let sent = 0;
    for (const { id, type, config, enabled } of await this.repository.getAllNotifications()) {
      if (!enabled) continue;
      try {
        if (type === 'telegram' && config?.botToken && config?.chatId) await telegram(config.botToken, config.chatId);
        else if (type === 'slack' && config?.webhookUrl) await post(config.webhookUrl, { text });
        else if (type === 'discord' && config?.webhookUrl) await post(config.webhookUrl, { embeds: [{ title, description: details, color: bad ? 15548997 : 2067276 }] });
        else if (type === 'webhook' && config?.webhookUrl) {
          await post(config.webhookUrl, { event: bad ? 'server.problem' : 'server.ok', timestamp: new Date().toISOString(), server, title: notice.title, details },
            config.secretHeader?.trim() ? { 'X-MonitorFlare-Secret': config.secretHeader.trim() } : {});
        } else if (type === 'webpush' && config?.endpoint && this.env?.DB) {
          const result = await WebPushProvider.send(this.env.DB, config as any, {
            title: brandOf(this.settings), body: text, icon: iconOf(this.settings), url: baseUrl || undefined, urgent: bad,
          }, vapidSubject(baseUrl));
          if (result === 'gone') { await this.repository.deleteNotification(id); continue; }
        } else continue;
        sent++;
      } catch (err) {
        console.error(`[NOTIFICATION] Failed to send to ${type} integration:`, err);
      }
    }
    if (!sent && this.env?.TELEGRAM_BOT_TOKEN && this.env.TELEGRAM_CHAT_ID) {
      await telegram(this.env.TELEGRAM_BOT_TOKEN, this.env.TELEGRAM_CHAT_ID).catch((err) => console.error('[NOTIFICATION] Failed to send alert via env telegram secrets:', err));
    }
  }

  /** The bot and chat of the backup section; what is empty there comes from the Worker's secrets or the Telegram integration. */
  async backupTarget(): Promise<{ botToken: string; chatId: string }> {
    let botToken = this.settings?.autoBackupBotToken || this.env?.TELEGRAM_BOT_TOKEN;
    let chatId = this.settings?.autoBackupChatId || this.env?.TELEGRAM_BACKUP_CHAT_ID || this.env?.TELEGRAM_CHAT_ID;
    for (const { type, config } of await this.repository.getEnabledNotifications()) {
      if (type !== 'telegram' || !config?.botToken) continue;
      botToken ||= config.botToken as string;
      // backupChatId was set in the integration before the backup section had its own.
      chatId ||= config.backupChatId || config.chatId;
    }
    if (!botToken || !chatId) throw new Error('Enter the backup bot token and chat ID first.');
    return { botToken, chatId };
  }

  /** Sends one file and gives where the next goes on from, or null after the last. */
  async sendBackupToTelegram(kind: BackupKind, from: BackupCursor | null, history: boolean): Promise<BackupCursor | null> {
    const { botToken, chatId } = await this.backupTarget();
    const { json, at, part, next } = await backupPart(this.env!.DB, from, history, backupLimits(this.settings?.workersPlan === 'paid'));
    const several = part > 1 || next;
    const file = await TelegramProvider.sendDocument(botToken, chatId, json,
      `monitorflare-${kind}-backup-${at.slice(0, 16).replace(':', '-')}${several ? `-part-${part}` : ''}.json`,
      [`📦 پشتیبان ${brandOf(this.settings)}${kind === 'copy' ? ' (وضعیت پیش از بازیابی)' : ''}`,
        several && `بخش ${part.toLocaleString('fa-IR')}${next ? '' : ' (آخرین بخش)\nبرای بازیابی، همه‌ی بخش‌ها را با هم انتخاب کنید.'}`,
        !history && kind !== 'copy' && 'تاریخچه‌ی نمودارها با یکی از پشتیبان‌های بعدی می‌آید.'].filter(Boolean).join('\n'),
      next ? undefined : await backupButtons(this.env!.DB, botToken, at));
    // The file is already sent, so a list that is not written must not send it again.
    if (file) await rememberBackup(this.env!.DB, botToken, kind, history, at, { part, last: !next, id: file }).catch((err) => console.error('[BACKUP] List failed:', err));
    return next;
  }

  /** Only says that the bot reaches the backup chat; it holds nothing of the backup. */
  async sendBackupTest(): Promise<void> {
    const { botToken, chatId } = await this.backupTarget();
    await TelegramProvider.sendMessage(botToken, chatId, `🧪 *${brandOf(this.settings)}*\n\nپیام آزمایشی: فایل‌های پشتیبان به همین چت می‌آیند.`);
  }
}
