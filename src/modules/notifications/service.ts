import type { NotificationRepository } from './repository';
import type { Service, Env, SlackConfig, SystemSettings } from '@/shared/types';
import { TelegramProvider, type AlertCard } from './providers/telegram';
import { faDuration, isReadyMade, stillDown } from '@/shared/alert-text';
import { downSince } from '@/shared/outage';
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

  compileTemplate(
    template: string,
    data: {
      service_name: string;
      service_url: string;
      time: string;
      status_code: string | number;
      error: string;
      response_time: number;
      check_type: string;
      region: string;
    }
  ): string {
    let result = template;
    for (const [key, val] of Object.entries(data)) {
      const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
      result = result.replace(regex, String(val ?? ''));
    }
    return result;
  }

  /** The text of an alert, and the Telegram card when the template is a ready-made one. */
  private compose(
    alertType: 'down' | 'recovery',
    service: Service,
    details: { responseTime: number; statusCode?: number; error?: string; region?: string },
    template: string,
    minutesDown?: number
  ) {
    const en = this.settings?.alertLang === 'en';
    const reminder = minutesDown === undefined ? undefined : stillDown(en ? 'en' : 'fa', minutesDown);
    const timeStr = new Date().toLocaleString(en ? 'en-US' : 'fa-IR', {
      timeZone: 'Asia/Tehran',
      dateStyle: 'medium',
      timeStyle: 'medium',
    });

    const messageText = (reminder ? `${reminder.title}\n\n` : '') + this.compileTemplate(template, {
      service_name: service.name,
      service_url: service.showUrl ? service.url : en ? 'Hidden' : 'پنهان',
      time: timeStr,
      status_code: details.statusCode || (alertType === 'down' ? (en ? 'Failed' : 'بدون پاسخ') : 200),
      error: details.error || 'N/A',
      response_time: details.responseTime,
      check_type: service.checkType.toUpperCase(),
      region: details.region || 'Direct',
    });

    // Someone's own template is sent as they wrote it; the built-in ones become a Telegram card.
    const builtIn = template === SSL_TEMPLATE || isReadyMade(template);
    const wasDown = service.lastStatus === 'unhealthy' ? Math.max(0, Math.floor((Date.now() - downSince(service)) / 60_000)) : 0;
    const ssl = template === SSL_TEMPLATE;
    const card: AlertCard | undefined = builtIn ? {
      title: ssl ? `🔒 گواهی ${service.name} رو به پایان است`
        : alertType === 'recovery' ? `🟢 ${service.name} دوباره در دسترس است`
        : wasDown ? `🔁 ${service.name} هنوز قطع است (${faDuration(wasDown)})` : `🔴 ${service.name} قطع شد`,
      error: alertType === 'recovery' ? (wasDown ? `${faDuration(wasDown)} قطع بود.` : undefined) : details.error,
      url: service.showUrl ? service.url : undefined,
      statusCode: details.statusCode,
      responseTime: details.responseTime,
      checkType: ssl ? undefined : service.checkType.toUpperCase(),
      region: details.region,
      brand: brandOf(this.settings),
    } : undefined;
    return { messageText, card, reminder, ssl };
  }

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
      const { messageText, card, reminder, ssl } = this.compose(alertType, service, details, template, minutesDown);
      // The card and the message have it in their first line; the other destinations get it with the error.
      if (reminder) details = { ...details, error: `${reminder.plain} ${details.error ?? ''}`.trim() };

      // The service's own destinations; when all of them were deleted it alerts everywhere again, never nowhere.
      const all = await this.repository.getAllNotifications();
      const chosen = all.filter((n) => this.settings?.alertTargets?.[service.id]?.includes(n.id));
      const dbNotifications = (chosen.length ? chosen : all).filter((n) => n.enabled);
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
    const now = Date.now();
    const fa = this.settings?.alertLang !== 'en';
    const service = (lastStatus: string) => ({
      id: 'test', name: fa ? 'سرویس آزمایشی' : 'Test service', url: 'https://example.com', showUrl: true, checkType: 'direct',
      lastStatus, lastCheckedAt: new Date(now - 5 * 60_000), createdAt: new Date(now),
    }) as Service;
    const down = this.compose('down', service('healthy'), { responseTime: 150, statusCode: 500, error: 'HTTP 500' }, templates.down);
    const recovery = this.compose('recovery', service('unhealthy'), { responseTime: 120, statusCode: 200 }, templates.recovery);
    const due = now + TEST_SECONDS * 1000;
    let sent = 0, error: string | undefined;
    await Promise.all([...await this.telegramChats()].map(async ([id, { botToken, chatId }]) => {
      try {
        let first: number | undefined;
        for (const [kind, message] of Object.entries({ down, recovery })) {
          const messageId = await TelegramProvider.sendMessage(botToken, chatId, message.messageText, baseUrl, undefined, 'https://example.com', message.card, first);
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
    const telegram = (botToken: string, chatId: string) => TelegramProvider.sendMessage(botToken, chatId, text, baseUrl, undefined, undefined, { title, error: details, brand: brandOf(this.settings) });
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

  async sendBackupToTelegram(
    backupJson: string,
    filename: string = 'monitorflare-backup.json'
  ): Promise<boolean> {
    const dbNotifications = await this.repository.getEnabledNotifications();
    
    // Dedicated backup bot token and chat ID with fallbacks
    let botToken = this.settings?.autoBackupBotToken || this.env?.TELEGRAM_BOT_TOKEN;
    let backupChatId = this.settings?.autoBackupChatId || this.env?.TELEGRAM_BACKUP_CHAT_ID || this.env?.TELEGRAM_CHAT_ID;

    // Check if any DB telegram integration has explicit botToken or backupChatId/chatId
    for (const notif of dbNotifications) {
      if (notif.type === 'telegram' && notif.config?.botToken) {
        if (!botToken) botToken = notif.config.botToken;
        if (!backupChatId) {
          backupChatId = notif.config.backupChatId || notif.config.chatId;
        }
      }
    }

    if (!botToken || !backupChatId) {
      console.warn('[BACKUP] Cannot send Telegram backup: Dedicated/Fallback Bot token or Chat ID missing.');
      return false;
    }

    try {
      await TelegramProvider.sendDocument(botToken, backupChatId, backupJson, filename, `📦 ${brandOf(this.settings)} backup`);
      console.log(`[BACKUP] Successfully sent backup file to Telegram chat ID: ${backupChatId}`);
      return true;
    } catch (err) {
      console.error('[BACKUP] Failed to send Telegram backup document:', err);
      return false;
    }
  }
}
