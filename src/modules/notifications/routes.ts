import { ALERT_TEMPLATES } from '@/shared/alert-text';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { NotificationRepository } from './repository';
import { NotificationService, TEST_SECONDS } from './service';
import { ResponseHelper } from '@/shared/response';
import { TelegramProvider } from './providers/telegram';
import { SlackProvider } from './providers/slack';
import { SettingsRepository } from '../settings/repository';
import { AuthService } from '../auth/service';
import { levelOf } from '@/shared/access';
import type { Notification, Service, Env } from '@/shared/types';
import { WebPushProvider, brandOf, iconOf, isPushEndpoint, vapidKeys, vapidSubject } from './providers/webpush';
import { NO_ALERTS, alertsTo } from '@/shared/alert-targets';
import { ensureStorage } from '@/shared/database/storage';

/** The bot token stays on the server; the panel gets its last four characters. */
function withoutToken(n: Notification) {
  if (n.type !== 'telegram') return n;
  const { botToken, ...config } = n.config as Record<string, any>;
  return { ...n, config: { ...config, botTokenEnd: String(botToken || '').slice(-4) } };
}

/** Sends a sample to one destination, saved or still in the form. A response means it did not go out. */
async function sendTest(notification: Pick<Notification, 'id' | 'type' | 'config'>, env: Env, repository: NotificationRepository): Promise<Response | void> {
  const testService: Service = {
    id: 'test',
    name: 'Test Service',
    url: 'https://example.com',
    method: 'GET',
    timeout: 10000,
    expectedStatus: 200,
    checkType: 'direct',
    checkRegions: null,
    showUrl: true,
    createdAt: new Date(),
  };

  const testIncident = {
    responseTime: 150,
    statusCode: 500,
    error: 'This is a test notification',
  };

  const settingsRepo = new SettingsRepository(createDatabase(env.DB));
  const siteSettings = await settingsRepo.getAllSettings();
  const baseUrl = siteSettings.baseUrl || 'http://localhost:3000';

  if (notification.type === 'telegram') {
    const botToken = notification.config?.botToken;
    const chatId = notification.config?.chatId;
    if (!botToken || !chatId) {
      return ResponseHelper.error('Missing Telegram botToken or chatId', 400);
    }
    await TelegramProvider.sendMessage(
      botToken,
      chatId,
      `🧪 *${brandOf(siteSettings)}*\n\nاعلان آزمایشی: اتصال تلگرام درست کار می‌کند.`,
      baseUrl,
      testService.id,
      testService.url,
      { title: '🧪 اعلان آزمایشی', error: 'اتصال تلگرام درست کار می‌کند. هشدارها به همین شکل می‌رسند.', url: testService.url, statusCode: 200, responseTime: testIncident.responseTime, checkType: 'HTTP' }
    );
  } else if (notification.type === 'slack') {
    await SlackProvider.send(notification.config as any, testService, testIncident, baseUrl);
  } else if (notification.type === 'discord') {
    const { DiscordProvider } = await import('./providers/discord');
    await DiscordProvider.send(notification.config?.webhookUrl, 'down', testService, { responseTime: 120, statusCode: 500, error: 'Test Notification' });
  } else if (notification.type === 'webpush') {
    const result = await WebPushProvider.send(env.DB, notification.config as any,
      { title: brandOf(siteSettings), body: '🧪 اعلان آزمایشی: اعلان مرورگر درست کار می‌کند.', url: baseUrl, icon: iconOf(siteSettings) }, vapidSubject(baseUrl));
    if (result === 'gone') {
      await repository.deleteNotification(notification.id);
      return ResponseHelper.error('This browser is no longer subscribed', 410);
    }
  } else if (notification.type === 'webhook') {
    const { CustomWebhookProvider } = await import('./providers/webhook');
    await CustomWebhookProvider.send(notification.config?.webhookUrl, notification.config?.secretHeader, 'down', testService, { responseTime: 120, statusCode: 500, error: 'Test Notification' });
  }
}

/** Adds an integration to every service's choice, or takes it out of all of them, those that alert everywhere included. */
async function setEverywhere(env: Env, repository: NotificationRepository, id: string, on: boolean) {
  const all = await repository.getAllNotifications();
  const settingsRepo = new SettingsRepository(createDatabase(env.DB));
  const alertTargets = { ...(await settingsRepo.readSettings()).alertTargets };
  const { results } = await env.DB.prepare('SELECT id FROM services').all<{ id: string }>();
  let changed = false;
  for (const service of results) {
    const now = alertsTo(all, alertTargets[service.id]).map((n) => n.id);
    if (now.includes(id) === on) continue;
    const next = on ? [...now, id] : now.filter((x) => x !== id);
    alertTargets[service.id] = next.length ? next : [NO_ALERTS];
    changed = true;
  }
  if (changed) await settingsRepo.updateSettings({ alertTargets });
}

export const notificationRoutes = new Elysia({ prefix: '/api' })
  .derive(({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const repository = new NotificationRepository(db);
    const service = new NotificationService(repository, env);
    return { notificationService: service, notificationRepository: repository };
  })

  // Visitors get none of these: configs hold bot tokens and webhook secrets.
  .onBeforeHandle(async ({ headers, store }) => {
    const isAdmin = await new AuthService(store as unknown as Env).verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);
  })

  // Browser push: the public VAPID key, then one integration row per subscribed browser.
  .get('/push/key', async ({ store }) => ({ publicKey: (await vapidKeys((store as unknown as Env).DB)).publicKey }))

  .post('/push/subscribe', async ({ body, notificationRepository }) => {
    const { subscription, label } = (body ?? {}) as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; label?: string };
    const endpoint = subscription?.endpoint;
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;
    if (!endpoint || !/^https:\/\//.test(endpoint) || !p256dh || !auth) return ResponseHelper.error('Invalid push subscription', 400);
    const existing = (await notificationRepository.getAllNotifications()).find(n => n.type === 'webpush' && n.config?.endpoint === endpoint);
    if (existing) return { success: true, notification: existing };
    const notification = await notificationRepository.createNotification('webpush', {
      endpoint, p256dh, auth, label: String(label || 'Browser').slice(0, 80),
    });
    return { success: true, notification };
  })

  .post('/notifications', async ({ body, store, notificationRepository }) => {
    try {
      const data = body as any;
      const notification = await notificationRepository.createNotification(
        data.type,
        data.config
      );
      if (typeof data.everywhere === 'boolean') await setEverywhere(store as unknown as Env, notificationRepository, notification.id, data.everywhere);
      return { success: true, notification: withoutToken(notification) };
    } catch (error) {
      console.error('[Notifications] Create error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .get('/notifications', async ({ headers, store, notificationRepository }) => {
    try {
      const list = await notificationRepository.getAllNotifications();
      const mayChange = levelOf(await new AuthService(store as unknown as Env).session(headers.cookie), 'notifications') === 2;
      // Webhook addresses and push keys let their holder send messages, so someone who only looks does not get them.
      const { DB } = store as unknown as Env;
      const { alertTargets } = await new SettingsRepository(createDatabase(DB)).readSettings();
      const { results } = await DB.prepare('SELECT id FROM services').all<{ id: string }>();
      const reached = results.map((s) => new Set(alertsTo(list, alertTargets?.[s.id]).map((n) => n.id)));
      return list.map((n) => ({
        ...(mayChange ? withoutToken(n) : { ...n, config: { chatId: n.config?.chatId, label: n.config?.label } }),
        // How many services do not alert this one.
        skippedBy: reached.filter((ids) => !ids.has(n.id)).length,
      }));
    } catch (error) {
      console.error('[Notifications] Get all error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .patch('/notifications/:id', async ({ params, body, store, notificationRepository }) => {
    try {
      const { everywhere, ...data } = body as { enabled?: boolean; config?: Record<string, any>; everywhere?: boolean };
      const saved = data.config && await notificationRepository.getNotificationById(params.id);
      if (data.config && saved?.type === 'telegram') {
        const { botToken, backupChatId } = saved.config as Record<string, any>;
        // The form leaves the token empty when it was not replaced.
        data.config.botToken ||= botToken;
        // No longer in this form; without it backups that still rely on it would go to the alert chat.
        data.config.backupChatId ??= backupChatId;
      }
      await notificationRepository.updateNotification(params.id, data);
      if (everywhere === true) await setEverywhere(store as unknown as Env, notificationRepository, params.id, true);
      return { success: true };
    } catch (error) {
      console.error('[Notifications] Update error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .delete('/notifications/:id', async ({ params, notificationRepository }) => {
    try {
      await notificationRepository.deleteNotification(params.id);
      return { success: true };
    } catch (error) {
      console.error('[Notifications] Delete error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  // The alert templates as they are in the form, sent to Telegram for a minute.
  .post('/admin/alert-test', async ({ body, store, notificationRepository }) => {
    const { downTemplate, recoveryTemplate, alertLang } = (body ?? {}) as Record<string, unknown>;
    const text = (value: unknown, ready: string) => (typeof value === 'string' && value.trim() ? value.slice(0, 4000) : ready);
    const env = store as unknown as Env;
    const lang = alertLang === 'en' ? 'en' : 'fa';
    const settings = { ...await new SettingsRepository(createDatabase(env.DB)).getAllSettings(), alertLang: lang } as const;
    const { sent, error } = await new NotificationService(notificationRepository, env, settings)
      .sendTest({ down: text(downTemplate, ALERT_TEMPLATES[lang].down), recovery: text(recoveryTemplate, ALERT_TEMPLATES[lang].recovery) }, settings.baseUrl || '');
    if (!sent) return ResponseHelper.error(error ?? 'Add a Telegram integration and turn it on first.', 400);
    return { success: true, seconds: TEST_SECONDS };
  })
  .delete('/admin/alert-test', async ({ store, notificationRepository }) => {
    const error = await new NotificationService(notificationRepository, store as unknown as Env).deleteTests(true);
    return error ? ResponseHelper.error(error, 502) : { success: true };
  })

  // The form's test button: what is typed there, with the saved token when that field was left empty.
  .post('/notifications/test', async ({ body, store, notificationRepository }) => {
    const { id, type, config } = (body ?? {}) as { id?: string; type?: string; config?: Record<string, any> };
    if (!config || typeof config !== 'object' || !['telegram', 'slack', 'discord', 'webhook'].includes(type ?? '')) return ResponseHelper.error('Unknown integration type', 400);
    if (type !== 'telegram' && !/^https?:\/\//i.test(config.webhookUrl ?? '')) return ResponseHelper.error('Enter the webhook URL first.', 400);
    try {
      if (type === 'telegram' && !config.botToken && id) {
        const saved = await notificationRepository.getNotificationById(id);
        if (saved?.type === 'telegram') config.botToken = (saved.config as Record<string, any>).botToken;
      }
      return await sendTest({ id: id ?? '', type, config } as Notification, store as unknown as Env, notificationRepository) ?? { success: true };
    } catch (error) {
      console.error('[Notifications] Test error:', error);
      return ResponseHelper.error(error instanceof Error ? error.message : 'Unknown error', 502);
    }
  })

  .post('/notifications/:id/test', async ({ params, store, notificationRepository }) => {
    try {
      const notification = await notificationRepository.getNotificationById(params.id);

      if (!notification) {
        return { success: false, error: 'Notification not found' };
      }

      return await sendTest(notification, store as unknown as Env, notificationRepository) ?? { success: true };
    } catch (error) {
      console.error('[Notifications] Test error:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  });

// Public: visitors subscribe their browser to announcement pushes from the status page.
export const visitorPushRoutes = new Elysia({ prefix: '/api/push' })
  .get('/public-key', async ({ store }) => ({ publicKey: (await vapidKeys((store as unknown as Env).DB)).publicKey }))
  .post('/visitors', async ({ body, store }) => {
    const db = (store as unknown as Env).DB;
    const sub = (body as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } })?.subscription;
    const endpoint = sub?.endpoint ?? '';
    const { p256dh = '', auth = '' } = sub?.keys ?? {};
    if (endpoint.length > 1000 || !isPushEndpoint(endpoint) || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,30}$/.test(auth)) {
      return ResponseHelper.error('Invalid push subscription', 400);
    }
    await ensureStorage(db);
    await db.prepare(`INSERT INTO push_subscribers (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`).bind(endpoint, p256dh, auth, Date.now()).run();
    return { success: true };
  })
  .delete('/visitors', async ({ body, store }) => {
    const endpoint = (body as { endpoint?: string })?.endpoint;
    if (typeof endpoint !== 'string') return ResponseHelper.error('Missing endpoint', 400);
    const db = (store as unknown as Env).DB;
    await ensureStorage(db);
    await db.prepare('DELETE FROM push_subscribers WHERE endpoint = ?').bind(endpoint).run();
    return { success: true };
  });
