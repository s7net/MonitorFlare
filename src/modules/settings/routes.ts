import { readUsage } from './usage';
import { fetchLatestRelease, updateToken, updateWorkerFromGithub, workerName } from './update';
import { BUILD_ID, BUILD_TIME } from '@/version.generated';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { SettingsRepository } from './repository';
import { MonitoringRepository } from '../monitoring/repository';
import { NotificationRepository } from '../notifications/repository';
import { BackupBot } from './backup-bot';
import { backupPart, readCursor, oldBackupTables, readTable, restoreTables } from './backup';
import { BACKUP_TABLES, cleanBackupDays, type BackupTable } from '@/shared/backup';
import { NotificationService } from '../notifications/service';
import { AuthService } from '../auth/service';
import { settingsAllowed } from '../auth/access';
import { ResponseHelper } from '@/shared/response';
import { cleanSessionHours } from '@/shared/session';
import type { Env } from '@/shared/types';

// Secrets that never go to the browser, and fields with their own verified routes
// (password: /admin/password, panel address: /admin/panel-path, 2FA: /admin/2fa/*). A backup leaves them out.
const HIDDEN = ['adminPasswordHash', 'totpSecret'] as const;
const PROTECTED = ['adminUsername', 'adminPasswordHash', 'totpSecret', 'totpEnabled', 'adminPanelPath'] as const;

function withoutSecrets<T extends object>(settings: T, env: Env) {
  const copy: any = { ...settings };
  for (const key of HIDDEN) delete copy[key];
  const hasWorkerToken = Boolean(env.CF_API_TOKEN?.trim());
  // Only the ending, so the admin can tell which token is saved.
  const cfApiTokenEnd = hasWorkerToken ? '' : String(copy.cfApiToken || '').trim().slice(-4);
  delete copy.cfApiToken;
  const autoBackupBotTokenEnd = String(copy.autoBackupBotToken || '').trim().slice(-4);
  delete copy.autoBackupBotToken;
  const globalpingTokenEnd = String(copy.globalpingToken || '').trim().slice(-4);
  delete copy.globalpingToken;
  return { ...copy, hasWorkerToken, cfApiTokenEnd, autoBackupBotTokenEnd, globalpingTokenEnd };
}

function normalizeDomain(value: unknown): string {
  if (typeof value !== 'string') throw new Error();
  const raw = value.trim().replace(/^https:\/\//i, '').replace(/\/$/, '');
  if (!raw || /[\s/?#@:\\%]/.test(raw)) throw new Error();
  const url = new URL('https://' + raw);
  if (!url.hostname.includes('.') || url.hostname.length > 253 ||
      url.hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) throw new Error();
  return url.origin;
}

// Minutes between checks. Each check writes one D1 row per service, so 1 minute uses 1,440 writes per service a day.
const CHECK_INTERVALS = [1, 2, 3, 5, 10];

function writable(body: unknown) {
  const copy: any = { ...((body as object) || {}) };
  for (const key of PROTECTED) delete copy[key];
  delete copy.serviceGroups;
  delete copy.groupParents;
  delete copy.serviceOrder;
  // Saved with the service, see saveAlertTargets().
  delete copy.alertTargets;
  if ('baseUrl' in copy) copy.baseUrl = normalizeDomain(copy.baseUrl);
  if ('workersPlan' in copy) copy.workersPlan = copy.workersPlan === 'paid' ? 'paid' : 'free';
  if ('globalpingToken' in copy) copy.globalpingToken = String(copy.globalpingToken ?? '').trim();
  if ('sessionHours' in copy) copy.sessionHours = cleanSessionHours(copy.sessionHours);
  if ('autoBackupIntervalDays' in copy) copy.autoBackupIntervalDays = cleanBackupDays(copy.autoBackupIntervalDays);
  if ('confirmDown' in copy) copy.confirmDown = Boolean(copy.confirmDown);
  if ('alertLang' in copy) copy.alertLang = copy.alertLang === 'en' ? 'en' : 'fa';
  if ('showLogin' in copy) copy.showLogin = Boolean(copy.showLogin);
  if ('checkInterval' in copy) copy.checkInterval = CHECK_INTERVALS.includes(Number(copy.checkInterval)) ? Number(copy.checkInterval) : 1;
  return copy;
}

async function saveSettings(repo: SettingsRepository, body: unknown, env: Env) {
  let patch;
  try { patch = writable(body); }
  catch { return ResponseHelper.error('Enter a domain such as status.example.com without a path or port.', 400); }
  if (env.CF_API_TOKEN?.trim()) delete patch.cfApiToken;
  const updated = await repo.updateSettings(patch);
  return { success: true, settings: withoutSecrets(updated, env) };
}

async function backupBot(env: Env, settingsRepo: SettingsRepository, notificationRepo: NotificationRepository) {
  const settings = await settingsRepo.getAllSettings();
  return new BackupBot(env, new NotificationService(notificationRepo, env, settings), settings.workersPlan === 'paid');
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
    const authService = new AuthService(env);
    const notificationService = new NotificationService(notificationRepo, env);

    return {
      settingsRepo,
      monitoringRepo,
      notificationRepo,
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
      brandNameFa: s.brandNameFa,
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
  .get('/admin/version', async ({ headers, query, settingsRepo, authService, set, env }) => {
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
      canUpdate: Boolean(updateToken(env, settings)),
    };
  })

  // Owner: how much of Cloudflare's daily quota the account has used
  .get('/admin/usage', async ({ headers, settingsRepo, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return readUsage(env, await settingsRepo.getAllSettings(), (headers['host'] || '').split(':')[0]);
  })

  // Admin: Get all settings including templates & backup config
  .get('/admin/settings', async ({ env, headers, settingsRepo, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);
    return withoutSecrets(await settingsRepo.getAllSettings(), env);
  })

  // Admin: Update settings (Supports both PUT and POST methods)
  .put('/admin/settings', async ({ env, headers, body, settingsRepo, authService }) => {
    const session = await authService.session(headers.cookie);
    if (!session) return ResponseHelper.error('Unauthorized', 401);
    if (!settingsAllowed(session, body)) return ResponseHelper.error('Your account does not have access to this.', 403);

    return saveSettings(settingsRepo, body, env);
  })
  .post('/admin/settings', async ({ env, headers, body, settingsRepo, authService }) => {
    const session = await authService.session(headers.cookie);
    if (!session) return ResponseHelper.error('Unauthorized', 401);
    if (!settingsAllowed(session, body)) return ResponseHelper.error('Your account does not have access to this.', 403);

    return saveSettings(settingsRepo, body, env);
  })

  .put('/admin/service-order', async ({ headers, body, settingsRepo, authService, monitoringRepo }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { group, order, moved } = (body ?? {}) as { group?: string; order?: string[]; moved?: string };
    if (typeof group !== 'string' || !Array.isArray(order) || !order.length) {
      return ResponseHelper.error('Select a group and its services.', 400);
    }
    const services = await monitoringRepo.getAllServices();
    const members = new Set(services.filter(s => (s.groupName || '') === group).map(s => s.id));
    // A service dragged in from another group joins this one.
    const incoming = typeof moved === 'string' ? services.find(s => s.id === moved && (s.groupName || '') !== group) : undefined;
    if (moved !== undefined && !incoming) return ResponseHelper.error('Group membership changed. Reload and try again.', 409);
    if (incoming) members.add(incoming.id);
    if (members.size !== order.length || new Set(order).size !== order.length || !order.every(id => members.has(id))) {
      return ResponseHelper.error('Group membership changed. Reload and try again.', 409);
    }
    const settings = await settingsRepo.readSettings();
    const live = new Set(services.map(s => s.id));
    const other = (settings.serviceOrder ?? []).filter(id => live.has(id) && !members.has(id));
    if (incoming) await monitoringRepo.updateService(incoming.id, { groupName: group || undefined });
    await settingsRepo.updateSettings({ serviceOrder: [...other, ...order] });
    return { success: true };
  })

  .put('/admin/groups', async ({ headers, body, settingsRepo, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const settings = await settingsRepo.readSettings();
    const existing = await env.DB.prepare("SELECT DISTINCT group_name FROM services WHERE group_name IS NOT NULL AND group_name != ''").all<{ group_name: string }>();
    const groups = new Set([...(settings.serviceGroups ?? []), ...existing.results.map(r => r.group_name)]);
    const { order } = (body ?? {}) as { order?: unknown };
    if (order !== undefined) {
      if (!Array.isArray(order) || order.length !== groups.size || new Set(order).size !== groups.size ||
          !order.every(item => groups.has(item))) {
        return ResponseHelper.error('Group list changed. Reload and try again.', 409);
      }
      await settingsRepo.updateSettings({ serviceGroups: order });
      return { success: true };
    }
    const { previous, name } = (body ?? {}) as { previous?: string; name?: string | null };
    if ((previous !== undefined && (typeof previous !== 'string' || !previous)) ||
        (name === null ? !previous : typeof name !== 'string' || !name.trim() || name.trim().length > 80)) {
      return ResponseHelper.error('Enter a group name of up to 80 characters.', 400);
    }
    const next = name?.trim() ?? null;
    const ordered = [...groups];
    if (previous && !groups.delete(previous)) return ResponseHelper.error('Group no longer exists.', 409);
    if (next && [...groups].some(g => g.trim().toLowerCase() === next.toLowerCase())) {
      return ResponseHelper.error('That group already exists.', 409);
    }
    if (previous) ordered.splice(ordered.indexOf(previous), 1, ...(next ? [next] : []));
    else if (next) ordered.push(next);
    const parents = new Map(Object.entries(settings.groupParents ?? {}));
    const { parent } = (body ?? {}) as { parent?: string };
    const oldParent = previous ? parents.get(previous) || '' : '';
    const target = parent === undefined ? oldParent : parent;
    if (typeof target !== 'string' || (target && !groups.has(target))) {
      return ResponseHelper.error('Invalid parent group.', 400);
    }
    const seen = new Set([previous, next]);
    for (let ancestor = target; ancestor; ancestor = parents.get(ancestor) || '') {
      if (seen.has(ancestor)) return ResponseHelper.error('A group cannot be placed inside itself or a descendant.', 400);
      seen.add(ancestor);
    }
    if (previous) {
      parents.delete(previous);
      for (const [child, owner] of parents) {
        if (owner !== previous) continue;
        const replacement = next || oldParent;
        if (replacement) parents.set(child, replacement);
        else parents.delete(child);
      }
    }
    if (next && target) parents.set(next, target);
    const writes = [
      env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('service_groups', ?)").bind(JSON.stringify(ordered)),
      env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('group_parents', ?)").bind(JSON.stringify(Object.fromEntries(parents))),
    ];
    if (previous) writes.push(env.DB.prepare('UPDATE services SET group_name = ? WHERE group_name = ?').bind(next, previous));
    await env.DB.batch(writes);
    return { success: true };
  })

  // Admin: the backup file. The panel asks for one table at a time and builds the file itself, because the
  // history is too much work for one request on the free plan; without a table everything but the history comes at once.
  .get('/admin/backup', async ({ headers, query, authService, env }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const { table, after } = query as { table?: string; after?: string };
    if (table !== undefined) {
      if (!Object.hasOwn(BACKUP_TABLES, table)) return ResponseHelper.error('Unknown table', 400);
      const { key } = BACKUP_TABLES[table as BackupTable];
      let from: unknown;
      // Elysia may have parsed it already.
      try { from = typeof after === 'string' ? JSON.parse(after) : after; } catch { from = 0; }
      if (from !== undefined && !(Array.isArray(from) && from.length === key.length)) return ResponseHelper.error('Invalid page', 400);
      return Response.json(await readTable(env.DB, table as BackupTable, from as unknown[] | undefined), { headers: { 'Cache-Control': 'no-store' } });
    }
    const { json } = await backupPart(env.DB, null, false);
    return new Response(json, {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="monitorflare-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  })

  // Admin: restore a backup, whole or in parts. Nothing is deleted, and the owner's sign-in stays as it is.
  .post('/admin/restore', async ({ headers, body, settingsRepo, authService, env }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    const data = body as any;
    const parts = data?.tables && typeof data.tables === 'object';
    if (!data || (!parts && !data.services && !data.settings)) return ResponseHelper.error('Invalid backup file structure', 400);
    try {
      if (!parts && data.settings) {
        const settings = { ...data.settings };
        for (const key of [...PROTECTED, 'lastBackupAt']) delete settings[key];
        if (settings.baseUrl) {
          try { settings.baseUrl = normalizeDomain(settings.baseUrl); }
          catch { return ResponseHelper.error('Invalid public domain in backup.', 400); }
        }
        await settingsRepo.updateSettings(settings);
      }
      await restoreTables(env.DB, parts ? data.tables : oldBackupTables(data));
    } catch (err) {
      console.error('[BACKUP] Restore failed:', err);
      return ResponseHelper.error(err instanceof Error ? err.message : 'Unknown error', 400);
    }
    return { success: true, message: 'System restored successfully' };
  })

  // Owner: whether the backup bot answers, and turning that on or off.
  .get('/admin/backup/bot', async ({ headers, settingsRepo, notificationRepo, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return { on: await (await backupBot(env, settingsRepo, notificationRepo)).isOn() };
  })
  .post('/admin/backup/bot', async ({ headers, body, request, settingsRepo, notificationRepo, authService, env }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const on = Boolean((body as { on?: unknown } | null)?.on);
    const bot = await backupBot(env, settingsRepo, notificationRepo);
    try { await (on ? bot.turnOn(new URL(request.url).origin) : bot.turnOff()); }
    catch (err) { return ResponseHelper.error(err instanceof Error ? err.message : 'Unknown error', 502); }
    return { on };
  })
  // Telegram: a button that was pressed or a file that was sent to the backup bot. It carries the secret given to Telegram.
  .post('/telegram/backup', async ({ headers, body, settingsRepo, notificationRepo, env }) => {
    try {
      const bot = await backupBot(env, settingsRepo, notificationRepo);
      if (!(await bot.receive(headers['x-telegram-bot-api-secret-token'], body))) return ResponseHelper.error('Unauthorized', 401);
    } catch (err) {
      // Anything but 200 makes Telegram send the same again and again.
      console.error('[BACKUP] Telegram update failed:', err);
    }
    return { ok: true };
  })

  // Admin: Manually trigger Telegram backup
  .post('/admin/backup/telegram', async ({ headers, body, settingsRepo, notificationRepo, authService, env }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    // The form's buttons send its unsaved bot token and chat ID; empty fields use the saved ones.
    const { botToken, chatId, test, next } = (body ?? {}) as { botToken?: string; chatId?: string; test?: boolean; next?: unknown };
    // One file for each request; the panel asks again with `next` until there is none.
    const from = next ? readCursor(next) : null;
    if (from === undefined) return ResponseHelper.error('Invalid page', 400);
    const settings = await settingsRepo.getAllSettings();
    const sender = new NotificationService(notificationRepo, env, {
      ...settings,
      autoBackupBotToken: botToken?.trim() || settings.autoBackupBotToken,
      autoBackupChatId: chatId?.trim() || settings.autoBackupChatId,
    });
    try {
      if (test) {
        await sender.sendBackupTest();
        return { success: true };
      }
      const following = await sender.sendBackupToTelegram('manual', from, true);
      if (following) return { success: true, next: following };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Unknown error', 502);
    }
    await settingsRepo.updateSettings({ lastBackupAt: new Date().toISOString() });
    return { success: true, next: null };
  })

  // Admin: 1-Click System Update (Runs 100% server-side inside Worker, NO CORS Proxy needed!)
  .post('/admin/system-update', async ({ headers, settingsRepo, authService, env }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const settings = await settingsRepo.getAllSettings();
      const apiToken = updateToken(env, settings);
      if (!apiToken) {
        return ResponseHelper.error('Cloudflare API Token not found. Please enter and save your token in Cloudflare Update Authorization section first.', 400);
      }

      const scriptName = workerName(settings, (headers['host'] || '').split(':')[0]);
      const accountId = (settings.cfAccountId || (env as any).CF_ACCOUNT_ID || '').trim() || undefined;
      const result = await updateWorkerFromGithub({ apiToken, accountId, scriptName });
      latestCache = undefined;
      return { success: true, message: 'MonitorFlare updated to the latest release.', scriptName: result.scriptName, buildId: result.buildId ?? null };
    } catch (err: any) {
      return ResponseHelper.error(err.message || 'System update error', 500);
    }
  });
