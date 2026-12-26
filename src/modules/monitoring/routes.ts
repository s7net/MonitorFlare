import type { Service as ServiceRecord } from '@/shared/types';
import { checkTcp } from '../health/tcp';
import { Validator } from '@/shared/validation';
import { checkDns } from '../health/dns';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { MonitoringRepository } from './repository';
import { MonitoringService } from './service';
import { HealthRepository } from '../health/repository';
import { AuthService, type Session } from '../auth/service';
import { levelOf } from '@/shared/access';
import { GlobalpingClient } from '../health/globalping';
import { checkCertificates, listSslStatus } from '../health/ssl';
import { NotificationRepository } from '../notifications/repository';
import { NotificationService } from '../notifications/service';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';
import { groupTree } from '@/shared/groups';
import { forgetHistory, uptimeHistory } from './history';
import { downSince } from '@/shared/outage';
import { SettingsRepository } from '../settings/repository';
import { nodeHealth } from '../nodes/service';

/** What visitors may see of a service: never its headers, keyword or heartbeat token. */
function publicService(s: ServiceRecord) {
  const { headers: _h, keyword: _k, heartbeatToken: _t, ...rest } = s;
  return { ...rest, url: s.showUrl ? s.url : '' };
}

/** Error texts can quote the target (fetch and DNS errors do); mask it for hidden services. */
function hideTarget(text: string, target: string): string {
  let host = '';
  try {
    host = new URL(/^[a-z]+:\/\//i.test(target) ? target : `https://${target}`).hostname;
  } catch {}
  return [target.trim(), host].filter(Boolean).reduce((t, v) => t.split(v).join('[hidden]'), text);
}

/** What visitors may see of an error: never the keyword or expected DNS value, nor a hidden target. */
function publicError(text: string, s: ServiceRecord): string {
  const safe = text.replace(/^Keyword "[\s\S]*$/, 'Expected text not found in response body')
    .replace(/ record does not match "[\s\S]*$/, ' record does not match the expected value');
  return s.showUrl ? safe : hideTarget(safe, s.url);
}

/** Latest check, 24-hour uptime and last-checked time for every service, from cached quarter-hours. */
async function checkState(db: D1Database, repo: HealthRepository) {
  const [latest, day] = await Promise.all([repo.latest(), uptimeHistory(db, 1)]);
  const totals = new Map<string, [number, number]>();
  for (const row of day.rows) {
    const t = totals.get(row.service) ?? [0, 0];
    t[0] += row.healthy;
    t[1] += row.total;
    totals.set(row.service, t);
  }
  return {
    latest,
    uptime: (id: string) => { const t = totals.get(id); return t && t[1] ? (t[0] / t[1]) * 100 : 100; },
    lastChecked: (s: ServiceRecord) => s.checkType === 'heartbeat' ? s.lastCheckedAt : latest.get(s.id)?.at ?? s.lastCheckedAt,
  };
}

/** Request headers and heartbeat tokens can hold credentials, so an account that only looks does not get them. */
const forLevel = (s: ServiceRecord, session: Session | null) => (levelOf(session, 'services') < 2 ? { ...s, headers: null, heartbeatToken: null } : s);

/** Which integrations a service alerts, kept in settings by service id. Only someone who may change integrations chooses them. */
async function saveAlertTargets(env: Env, session: Session | null, id: string, body: unknown) {
  const { alertTo } = (body ?? {}) as { alertTo?: unknown };
  if (!Array.isArray(alertTo) || levelOf(session, 'notifications') < 2) return;
  const repo = new SettingsRepository(createDatabase(env.DB));
  const alertTargets = { ...(await repo.readSettings()).alertTargets };
  const next = alertTo.filter((x) => typeof x === 'string').slice(0, 100);
  if (JSON.stringify(next) === JSON.stringify(alertTargets[id] ?? [])) return;
  if (next.length) alertTargets[id] = next; else delete alertTargets[id];
  await repo.updateSettings({ alertTargets });
}

export const monitoringRoutes = new Elysia({ prefix: '/api' })
  .derive(async ({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const repository = new MonitoringRepository(db);
    const service = new MonitoringService(repository);
    const healthRepository = new HealthRepository(env.DB);
    const authService = new AuthService(env);
    let groupParents: Record<string, string> = {};
    let groupOrder: string[] = [];
    let serviceOrder: string[] = [];
    try {
      const settingsRepo = new (await import('../settings/repository')).SettingsRepository(db);
      const settings = await settingsRepo.getAllSettings();
      groupParents = settings.groupParents ?? {};
      groupOrder = settings.serviceGroups ?? [];
      serviceOrder = settings.serviceOrder ?? [];
      if (settings.adminUsername) authService.adminUsername = settings.adminUsername;
      if (settings.adminPasswordHash) authService.adminPasswordHash = settings.adminPasswordHash;
    } catch {}
    return { monitoringRepository: repository, monitoringService: service, healthRepository, authService, groupOrder, groupParents, serviceOrder };
  })

  .all('/heartbeat/:token', async ({ params, monitoringRepository, healthRepository }) => {
    try {
      const token = params.token;
      if (!token) return ResponseHelper.error('Heartbeat token required', 400);

      const service = await monitoringRepository.getServiceByHeartbeatToken(token);
      if (service?.paused) return { success: true, paused: true };
      if (!service) return ResponseHelper.error('Invalid heartbeat token', 404);

      const now = new Date();
      // consecutive_fails is left as is; the next cron run evaluates it, as before.
      await healthRepository.run([
        ...healthRepository.record(service.id, { healthy: true, responseTime: 0, statusCode: 200, region: 'Heartbeat' }, now),
        healthRepository.saveState(service.id, 'healthy', service.consecutiveFails || 0, now),
      ]);

      return {
        success: true,
        message: `Heartbeat recorded for ${service.name}`,
        timestamp: now.toISOString(),
      };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Heartbeat error', 500);
    }
  })

  .get('/admin/export/csv', async ({ headers, monitoringService, healthRepository, authService, store }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const services = await monitoringService.getAllServices();
      const state = await checkState((store as unknown as Env).DB, healthRepository);
      const rows = [
        ['ID', 'Name', 'Group', 'Target URL / Host', 'Check Engine', 'Protocol', 'Status', '24h Uptime (%)', 'Last Checked'].join(',')
      ];

      for (const s of services) {
        const uptime = state.uptime(s.id);
        const lastChecked = state.lastChecked(s);
        const line = [
          `"${s.id}"`,
          `"${(s.name || '').replace(/"/g, '""')}"`,
          `"${(s.groupName || 'Default').replace(/"/g, '""')}"`,
          `"${(s.url || '').replace(/"/g, '""')}"`,
          `"${s.checkType.toUpperCase()}"`,
          `"${s.checkType === 'tcp' ? 'TCP' : (s.globalpingType || 'http').toUpperCase()}"`,
          `"${s.lastStatus || 'healthy'}"`,
          `"${uptime.toFixed(2)}%"`,
          `"${lastChecked ? new Date(lastChecked).toISOString() : 'Never'}"`
        ].join(',');
        rows.push(line);
      }

      const csvContent = rows.join('\n');
      return new Response(csvContent, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="monitorflare-sla-report.csv"',
        },
      });
    } catch (err) {
      return ResponseHelper.error('CSV export failed', 500);
    }
  })

  .post('/admin/test-check', async ({ headers, body, authService, store }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const {
        url,
        method = 'GET',
        expectedStatus = 200,
        timeout = 10000,
        checkType = 'direct',
        globalpingType = 'http',
        checkRegions = []
      } = body as any;

      if (!url) return ResponseHelper.error('Target URL or Host is required', 400);

      const regionsArray = Array.isArray(checkRegions)
        ? checkRegions
        : (typeof checkRegions === 'string' ? checkRegions.split(',').map((s: string) => s.trim()).filter(Boolean) : []);

      if (checkType === 'tcp') {
        try {
          Validator.validateServiceData({ url, timeout, checkType });
        } catch (err) {
          return ResponseHelper.error(err instanceof Error ? err.message : 'Invalid TCP target', 400);
        }
        const result = await checkTcp(url, timeout);
        return { success: true, ...result, status: result.isHealthy ? 'healthy' : 'unhealthy', statusCode: null, region: 'TCP' };
      }

      if (checkType === 'node') {
        const health = nodeHealth((await new HealthRepository((store as unknown as Env).DB).nodeStates()).get(url), (body as any).keyword === 'limits');
        const error = health ? health.error ?? null : 'Waiting for the server';
        return { success: true, status: error ? 'unhealthy' : 'healthy', isHealthy: !error, responseTime: 0, statusCode: null, region: 'Server', error };
      }

      if (checkType === 'dns') {
        const dns = await checkDns(url, method, (body as any).keyword, timeout);
        return {
          success: true,
          status: dns.isHealthy ? 'healthy' : 'unhealthy',
          isHealthy: dns.isHealthy,
          responseTime: dns.responseTime,
          statusCode: null,
          region: dns.answers.length ? `DNS: ${dns.answers.join(', ')}` : 'DNS',
          error: dns.error || null,
        };
      }

      if (checkType === 'globalping') {
        const result = await GlobalpingClient.runCheck(
          url,
          method,
          expectedStatus,
          regionsArray,
          timeout,
          globalpingType,
          (await new SettingsRepository(createDatabase((store as unknown as Env).DB)).getAllSettings()).globalpingToken,
        );

        return {
          success: true,
          status: result.isHealthy ? 'healthy' : 'unhealthy',
          isHealthy: result.isHealthy,
          responseTime: result.responseTime,
          statusCode: result.statusCode,
          region: result.region,
          error: result.error || null,
        };
      } else {
        const startTime = Date.now();
        try {
          const res = await fetch(url, {
            method: method.toUpperCase(),
            signal: AbortSignal.timeout(timeout),
          });

          const responseTime = Date.now() - startTime;
          const isHealthy = res.status === Number(expectedStatus);

          return {
            success: true,
            status: isHealthy ? 'healthy' : 'unhealthy',
            isHealthy,
            responseTime,
            statusCode: res.status,
            region: 'Direct Worker',
            error: isHealthy ? null : `Expected status ${expectedStatus}, got ${res.status}`,
          };
        } catch (fetchErr) {
          return {
            success: true,
            status: 'unhealthy',
            isHealthy: false,
            responseTime: Date.now() - startTime,
            statusCode: 0,
            region: 'Direct Worker',
            error: fetchErr instanceof Error ? fetchErr.message : 'Connection failed',
          };
        }
      }
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Test check error', 500);
    }
  })

  .post('/services', async ({ headers, body, monitoringService, healthRepository, authService, store }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const result = await monitoringService.createService(body as any);
      await saveAlertTargets(store as unknown as Env, await authService.session(headers.cookie), result.id, body);

      // Run immediate initial health check so service status and lastCheckedAt update instantly
      try {
        const env = store as unknown as Env;
        const db = createDatabase(env.DB);
        const monitoringRepo = new (await import('./repository')).MonitoringRepository(db);
        const notificationRepo = new (await import('../notifications/repository')).NotificationRepository(db);
        const settingsRepo = new (await import('../settings/repository')).SettingsRepository(db);
        const settings = await settingsRepo.getAllSettings();
        const notificationService = new (await import('../notifications/service')).NotificationService(notificationRepo, env, settings);
        const healthChecker = new (await import('../health/checker')).HealthChecker(healthRepository, monitoringRepo, notificationService, settings);

        await healthChecker.checkService(result, settings.baseUrl || '');
      } catch (checkErr) {
        console.error('[Monitoring] Immediate check error:', checkErr);
      }

      return { success: true, service: result };
    } catch (error) {
      console.error('[Monitoring] Create error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .get('/uptime', async ({ store, query, monitoringService }) => {
    const days = query.days === '30' ? 30 : query.days === '7' ? 7 : 1;
    const [history, services] = await Promise.all([uptimeHistory((store as unknown as Env).DB, days), monitoringService.getAllServices()]);
    const paused = new Set(services.filter(s => s.paused).map(s => s.id));
    return { ...history, rows: history.rows.filter(r => !paused.has(r.service)) };
  })

  .get('/services', async ({ headers, monitoringService, healthRepository, authService, query, store, groupOrder, groupParents, serviceOrder }) => {
    const session = await authService.session(headers.cookie);
    const isAdmin = levelOf(session, 'services') > 0;
    const services = (await monitoringService.getAllServices()).filter(s => !s.paused || (isAdmin && !query.summary));

    // Keep legacy groups in first-seen order and place ungrouped services last.
    const groups = [...new Set([...groupOrder, ...services.flatMap(s => s.groupName ? [s.groupName] : [])])];
    const tree = groupTree(groups, groupParents);
    const positions = new Map(tree.order.map((name, i) => [name, i]));
    const groupRank = (s: ServiceRecord) => positions.get(s.groupName ?? '') ?? groups.length;
    const ranks = new Map(serviceOrder.map((id, i) => [id, i]));
    const rank = (s: ServiceRecord) => ranks.get(s.id) ?? ranks.size;
    services.sort((a, b) => groupRank(a) - groupRank(b) || rank(a) - rank(b));

    // The status is the evaluated one, so a failure that is not confirmed yet does not show as an outage.
    if (query.summary === '1') {
      const latest = await healthRepository.latest();
      return services.map(s => {
        const check = latest.get(s.id);
        return {
          groupPath: tree.paths.get(s.groupName || ''),
          id: s.id, name: s.name, groupName: s.groupName, checkType: s.checkType,
          displayUrl: s.showUrl ? s.url : undefined,
          lastStatus: s.lastStatus ?? check?.status ?? null,
          latency: s.checkType !== 'heartbeat' && s.checkType !== 'node' && check?.status === 'healthy' ? check.responseTime : null,
          lastCheckedAt: s.checkType === 'heartbeat' ? s.lastCheckedAt : check?.at ?? s.lastCheckedAt,
        };
      });
    }

    const state = await checkState((store as unknown as Env).DB, healthRepository);
    return services.map((s) => {
      const latestCheck = state.latest.get(s.id);
      return {
        ...(isAdmin ? { ...forLevel(s, session), downSince: s.lastStatus === 'unhealthy' ? new Date(downSince(s)) : undefined } : publicService(s)),
        lastStatus: s.lastStatus ?? latestCheck?.status ?? null,
        lastCheckedAt: state.lastChecked(s),
        displayUrl: s.showUrl ? s.url : undefined,
        uptime: state.uptime(s.id),
      };
    });
  })

  .get('/services/:id', async ({ headers, params, monitoringService, authService }) => {
    const session = await authService.session(headers.cookie);
    const isAdmin = levelOf(session, 'services') > 0;
    try {
      const service = await monitoringService.getServiceById(params.id);
      if (!service || (service.paused && !isAdmin)) {
        return ResponseHelper.error('Service not found', 404);
      }
      return isAdmin ? forLevel(service, session) : publicService(service);
    } catch (error) {
      console.error('[Monitoring] Get by ID error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  // Quarter-hours also align with local hour boundaries in half/quarter-hour zones.
  .get('/services/:id/hourly', async ({ headers, params, healthRepository, monitoringService, authService }) => {
    const service = await monitoringService.getServiceById(params.id);
    if (!service || (service.paused && !levelOf(await authService.session(headers.cookie), 'services'))) return ResponseHelper.error('Service not found', 404);
    return healthRepository.downtime(params.id, Math.floor(Date.now() / 1000) - 8 * 86400);
  })

  .get('/services/:id/checks', async ({ headers, params, healthRepository, monitoringService, authService }) => {
    try {
      const isAdmin = levelOf(await authService.session(headers.cookie), 'services') > 0;
      const service = await monitoringService.getServiceById(params.id);
      if (!service || (service.paused && !isAdmin)) return ResponseHelper.error('Service not found', 404);
      // The last 24 hours in quarter-hours, newest first, and the latest failed checks.
      const [slots, failures] = await Promise.all([
        healthRepository.slots(params.id, Math.floor(Date.now() / 1000) - 86400),
        // Enough rows to join into whole outage periods on the page (one check a minute).
        healthRepository.failures(params.id, 500),
      ]);
      if (isAdmin) return { slots, failures };
      return { slots, failures: failures.map((c) => ({ ...c, error: c.error ? publicError(c.error, service) : c.error })) };
    } catch (error) {
      console.error('[Monitoring] Get checks error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .delete('/admin/monitoring/:id/history/:scope', async ({ headers, params, store, authService, healthRepository }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const db = (store as unknown as Env).DB;
    const all = params.scope === 'all';
    if (!all && params.scope !== 'quota') return ResponseHelper.error('Invalid history scope', 400);
    const quota = `(status_code = 429 AND error LIKE 'Globalping API error: 429 %')
      OR error LIKE 'Too many subrequests by single Worker invocation%'`;
    const id = params.id;
    // Buffered checks first, so the clear also covers them and nothing reappears afterwards.
    await healthRepository.flushNow();
    const reset = db.prepare(`UPDATE services SET consecutive_fails = 0,
      last_status = CASE WHEN last_status IN ('paused','maintenance') THEN last_status END WHERE id = ?`).bind(id);
    if (all) {
      const [, slots, failures] = await db.batch([reset, ...healthRepository.deleteForService(id), forgetHistory(db)]);
      return { success: true, removed: (slots.meta.changes ?? 0) + (failures.meta.changes ?? 0) };
    }
    // Take the removed failures out of their quarter-hour totals too; the next check sets the status again.
    const matching = `SELECT COUNT(*) FROM check_failures f WHERE f.service_id = check_slots.service_id
      AND f.timestamp / 900 = check_slots.slot AND (${quota})`;
    const [, , deleted] = await db.batch([
      db.prepare(`UPDATE check_slots SET total = total - (${matching}), down = MAX(down - (${matching}), 0)
        WHERE service_id = ?`).bind(id),
      db.prepare('DELETE FROM check_slots WHERE service_id = ? AND total <= 0').bind(id),
      db.prepare(`DELETE FROM check_failures WHERE service_id = ? AND (${quota})`).bind(id),
      reset,
      forgetHistory(db),
    ]);
    return { success: true, removed: deleted.meta.changes };
  })

  .put('/admin/monitoring/:id', async ({ headers, params, body, authService, monitoringRepository }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const paused = (body as { paused?: boolean })?.paused;
    if (typeof paused !== 'boolean') return ResponseHelper.error('Expected paused flag', 400);
    const service = await monitoringRepository.getServiceById(params.id);
    if (!service) return ResponseHelper.error('Service not found', 404);
    if (service.paused !== paused) await monitoringRepository.setPaused(service, paused);
    return { success: true, paused };
  })

  .put('/services/:id', async ({ headers, params, body, monitoringService, healthRepository, authService, store }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const updateData = { ...(body as any), lastStatus: undefined, lastCheckedAt: undefined, consecutiveFails: 0 };
      await monitoringService.updateService(params.id, updateData);
      await saveAlertTargets(store as unknown as Env, await authService.session(headers.cookie), params.id, body);

      // Run immediate initial check right after updating!
      try {
        const updatedService = await monitoringService.getServiceById(params.id);
        if (updatedService) {
          const env = store as unknown as Env;
          const db = createDatabase(env.DB);
          const monitoringRepo = new (await import('./repository')).MonitoringRepository(db);
          const notificationRepo = new (await import('../notifications/repository')).NotificationRepository(db);
          const settingsRepo = new (await import('../settings/repository')).SettingsRepository(db);
          const settings = await settingsRepo.getAllSettings();
          const notificationService = new (await import('../notifications/service')).NotificationService(notificationRepo, env, settings);
          const healthChecker = new (await import('../health/checker')).HealthChecker(healthRepository, monitoringRepo, notificationService, settings);

          await healthChecker.checkService(updatedService, settings.baseUrl || '');
        }
      } catch (checkErr) {
        console.error('[Monitoring] Immediate check on update error:', checkErr);
      }

      return { success: true };
    } catch (error) {
      console.error('[Monitoring] Update error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .delete('/services/:id', async ({ headers, params, store, monitoringService, healthRepository, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      await monitoringService.deleteService(params.id);
      await healthRepository.run(healthRepository.deleteForService(params.id));
      // Its logo and flag too, and any left by services removed before.
      const settingsRepo = new SettingsRepository(createDatabase((store as unknown as Env).DB));
      const saved = await settingsRepo.getAllSettings();
      const looks = Object.entries(saved.serviceAppearance ?? {});
      const live = new Set((await monitoringService.getAllServices()).map((s) => s.id));
      const kept = looks.filter(([id]) => live.has(id));
      if (kept.length < looks.length) await settingsRepo.updateSettings({ serviceAppearance: Object.fromEntries(kept) });
      const targets = Object.entries(saved.alertTargets ?? {});
      const wanted = targets.filter(([id]) => live.has(id));
      if (wanted.length < targets.length) await settingsRepo.updateSettings({ alertTargets: Object.fromEntries(wanted) });
      return { success: true };
    } catch (error) {
      console.error('[Monitoring] Delete error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  // Admin: last SSL certificate check per service
  .get('/admin/ssl', async ({ headers, store, authService }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return listSslStatus((store as unknown as Env).DB);
  })

  // Admin: check one service's certificate now
  .post('/admin/ssl/:id/check', async ({ headers, params, store, authService, monitoringService }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const env = store as unknown as Env;
    const services = await monitoringService.getAllServices();
    const service = services.find((s) => s.id === params.id);
    if (!service || service.paused) return ResponseHelper.error('Service not found', 404);
    if (!service.sslCheck || !/^https:\/\//i.test(service.url)) {
      return ResponseHelper.error('Turn on the SSL check for an https:// URL first', 400);
    }
    const db = createDatabase(env.DB);
    const settings = await new (await import('../settings/repository')).SettingsRepository(db).getAllSettings();
    const notifications = new NotificationService(new NotificationRepository(db), env, settings);
    const all = await checkCertificates(env.DB, services, notifications, settings.baseUrl || '', service.id, undefined, settings.globalpingToken);
    return all[service.id];
  });
