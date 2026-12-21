import { fetchLatestRelease, updateWorkerFromGithub } from './update';
import { BUILD_ID, BUILD_TIME } from '@/version.generated';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { SettingsRepository } from './repository';
import { MonitoringRepository } from '../monitoring/repository';
import { NotificationRepository } from '../notifications/repository';
import { IncidentsRepository } from '../incidents/repository';
import { NotificationService } from '../notifications/service';
import { AuthService } from '../auth/service';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';

// Secrets that never go to the browser, and fields with their own verified routes
// (password: /admin/password, 2FA: /admin/2fa/*). Backup/restore still carries them.
const HIDDEN = ['adminPasswordHash', 'totpSecret'] as const;
const PROTECTED = ['adminPasswordHash', 'totpSecret', 'totpEnabled'] as const;

function withoutSecrets<T extends object>(settings: T) {
  const copy: any = { ...settings };
  for (const key of HIDDEN) delete copy[key];
  return copy as Omit<T, (typeof HIDDEN)[number]>;
}

function writable(body: unknown) {
  const copy: any = { ...((body as object) || {}) };
  for (const key of PROTECTED) delete copy[key];
  return copy;
}

// The release check downloads the whole bundle (~2 MB), so keep the answer for a minute.
let latestCache: { at: number; buildId?: string; commit?: string } | undefined;

export const settingsRoutes = new Elysia({ prefix: '/api' })
  .derive(({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const settingsRepo = new SettingsRepository(db);
    const monitoringRepo = new MonitoringRepository(db);
    const notificationRepo = new NotificationRepository(db);
    const incidentsRepo = new IncidentsRepository(db);
    const authService = new AuthService(env);
    const notificationService = new NotificationService(notificationRepo, env);

    return {
      settingsRepo,
      monitoringRepo,
      notificationRepo,
      incidentsRepo,
      authService,
      notificationService,
      env,
    };
  })

  // Public: Get settings (brand info, color)
  .get('/settings', async ({ settingsRepo }) => {
    const s = await settingsRepo.getAllSettings();
    return {
      brandName: s.brandName,
      brandLogoUrl: s.brandLogoUrl,
      brandColor: s.brandColor,
      faviconUrl: s.faviconUrl,
      serviceAppearance: s.serviceAppearance,
      checkInterval: s.checkInterval,
      customCss: s.customCss,
      customJs: s.customJs,
    };
  })

  // Public: build running right now (polled while an update rolls out)
  .get('/version', ({ set }) => {
    set.headers['Cache-Control'] = 'no-store';
    return { build: BUILD_ID, builtAt: BUILD_TIME };
  })

  // Admin: running build vs the latest release on GitHub
  .get('/admin/version', async ({ headers, query, settingsRepo, authService, set }) => {
    set.headers['Cache-Control'] = 'no-store';
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const settings = await settingsRepo.getAllSettings();
    try {
      if (!latestCache || query.refresh || Date.now() - latestCache.at > 60_000) {
        const { buildId, commit } = await fetchLatestRelease();
        latestCache = { at: Date.now(), buildId, commit };
      }
    } catch (err: any) {
      return ResponseHelper.error(err.message || 'Could not check GitHub', 502);
    }
    return {
      current: BUILD_ID,
      builtAt: BUILD_TIME,
      latest: latestCache.buildId ?? null,
      commit: latestCache.commit ?? null,
      upToDate: latestCache.buildId === BUILD_ID,
      canUpdate: Boolean(settings.cfApiToken),
    };
  })

  // Admin: Get all settings including templates & backup config
  .get('/admin/settings', async ({ headers, settingsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);
    return withoutSecrets(await settingsRepo.getAllSettings());
  })

  // Admin: Update settings (Supports both PUT and POST methods)
  .put('/admin/settings', async ({ headers, body, settingsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const updated = await settingsRepo.updateSettings(writable(body));
    return { success: true, settings: withoutSecrets(updated) };
  })
  .post('/admin/settings', async ({ headers, body, settingsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const updated = await settingsRepo.updateSettings(writable(body));
    return { success: true, settings: withoutSecrets(updated) };
  })

  // Admin: Export backup JSON
  .get('/admin/backup', async ({ headers, settingsRepo, monitoringRepo, notificationRepo, incidentsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const backupData = {
      version: '2.0.0',
      exportedAt: new Date().toISOString(),
      settings: await settingsRepo.getAllSettings(),
      services: await monitoringRepo.getAllServices(),
      notifications: await notificationRepo.getAllNotifications(),
      incidents: await incidentsRepo.getAllIncidents(),
    };

    return new Response(JSON.stringify(backupData, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="monitorflare-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  })

  // Admin: Restore backup JSON
  .post('/admin/restore', async ({ headers, body, settingsRepo, monitoringRepo, notificationRepo, incidentsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const data = body as any;
    if (!data || (!data.services && !data.settings)) {
      return ResponseHelper.error('Invalid backup file structure', 400);
    }

    // 1. Restore settings
    if (data.settings) {
      await settingsRepo.updateSettings(data.settings);
    }

    // 2. Restore services
    if (Array.isArray(data.services)) {
      for (const s of data.services) {
        const existing = await monitoringRepo.getServiceById(s.id);
        if (existing) {
          await monitoringRepo.updateService(s.id, s);
        } else {
          await monitoringRepo.createService(s);
        }
      }
    }

    // 3. Restore notifications
    if (Array.isArray(data.notifications)) {
      for (const n of data.notifications) {
        const existing = await notificationRepo.getNotificationById(n.id);
        if (existing) {
          await notificationRepo.updateNotification(n.id, { config: n.config, enabled: n.enabled });
        } else {
          await notificationRepo.createNotification(n.type, n.config);
        }
      }
    }

    // 4. Restore incidents
    if (Array.isArray(data.incidents)) {
      for (const inc of data.incidents) {
        await incidentsRepo.createIncident(inc);
      }
    }

    return { success: true, message: 'System restored successfully' };
  })

  // Admin: Manually trigger Telegram backup
  .post('/admin/backup/telegram', async ({ headers, settingsRepo, monitoringRepo, notificationRepo, incidentsRepo, authService, notificationService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const backupData = {
      version: '2.0.0',
      exportedAt: new Date().toISOString(),
      settings: await settingsRepo.getAllSettings(),
      services: await monitoringRepo.getAllServices(),
      notifications: await notificationRepo.getAllNotifications(),
      incidents: await incidentsRepo.getAllIncidents(),
    };

    const backupJson = JSON.stringify(backupData, null, 2);
    const filename = `monitorflare-manual-backup-${new Date().toISOString().slice(0, 10)}.json`;

    const sent = await notificationService.sendBackupToTelegram(backupJson, filename);

    if (sent) {
      await settingsRepo.updateSettings({ lastBackupAt: new Date().toISOString() });
      return { success: true, message: 'Backup file sent to Telegram backup chat' };
    } else {
      return ResponseHelper.error('Failed to send backup file to Telegram. Check bot token and backup chat ID.', 500);
    }
  })

  // Admin: 1-Click System Update (Runs 100% server-side inside Worker, NO CORS Proxy needed!)
  .post('/admin/system-update', async ({ headers, settingsRepo, authService, env }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const settings = await settingsRepo.getAllSettings();
      const apiToken = (settings.cfApiToken || (env as any).CF_API_TOKEN || '').trim();
      if (!apiToken) {
        return ResponseHelper.error('Cloudflare API Token not found. Please enter and save your token in Cloudflare Update Authorization section first.', 400);
      }

      let scriptName = (settings.cfWorkerName || '').trim();
      if (!scriptName) {
        // <name>.<subdomain>.workers.dev
        const host = (headers['host'] || '').split(':')[0];
        if (host.endsWith('.workers.dev')) scriptName = host.split('.')[0];
      }
      const accountId = (settings.cfAccountId || (env as any).CF_ACCOUNT_ID || '').trim() || undefined;
      const result = await updateWorkerFromGithub({ apiToken, accountId, scriptName });
      latestCache = undefined;
      return { success: true, message: 'MonitorFlare updated to the latest release.', scriptName: result.scriptName, buildId: result.buildId ?? null };
    } catch (err: any) {
      return ResponseHelper.error(err.message || 'System update error', 500);
    }
  });
