import type { Service as ServiceRecord } from '@/shared/types';
import { checkTcp } from '../health/tcp';
import { Validator } from '@/shared/validation';
import { checkDns } from '../health/dns';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { MonitoringRepository } from './repository';
import { MonitoringService } from './service';
import { HealthRepository } from '../health/repository';
import { AuthService } from '../auth/service';
import { GlobalpingClient } from '../health/globalping';
import { checkCertificates, listSslStatus } from '../health/ssl';
import { NotificationRepository } from '../notifications/repository';
import { NotificationService } from '../notifications/service';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';
import { groupTree } from '@/shared/groups';
import { uptimeHistory } from './history';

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

export const monitoringRoutes = new Elysia({ prefix: '/api' })
  .derive(async ({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const repository = new MonitoringRepository(db);
    const service = new MonitoringService(repository);
    const healthRepository = new HealthRepository(db);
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
      await healthRepository.createHealthCheck(
        service.id,
        'healthy',
        0,
        200,
        undefined,
        'Heartbeat'
      );

      await monitoringRepository.updateService(service.id, {
        lastCheckedAt: now,
        lastStatus: 'healthy',
      });

      return {
        success: true,
        message: `Heartbeat recorded for ${service.name}`,
        timestamp: now.toISOString(),
      };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Heartbeat error', 500);
    }
  })

  .get('/admin/export/csv', async ({ headers, monitoringService, healthRepository, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const services = await monitoringService.getAllServices();
      const rows = [
        ['ID', 'Name', 'Group', 'Target URL / Host', 'Check Engine', 'Protocol', 'Status', '24h Uptime (%)', 'Last Checked'].join(',')
      ];

      for (const s of services) {
        const uptime = await healthRepository.calculateUptime(s.id);
        const line = [
          `"${s.id}"`,
          `"${(s.name || '').replace(/"/g, '""')}"`,
          `"${(s.groupName || 'Default').replace(/"/g, '""')}"`,
          `"${(s.url || '').replace(/"/g, '""')}"`,
          `"${s.checkType.toUpperCase()}"`,
          `"${s.checkType === 'tcp' ? 'TCP' : (s.globalpingType || 'http').toUpperCase()}"`,
          `"${s.lastStatus || 'healthy'}"`,
          `"${uptime.toFixed(2)}%"`,
          `"${s.lastCheckedAt ? new Date(s.lastCheckedAt).toISOString() : 'Never'}"`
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

  .post('/admin/test-check', async ({ headers, body, authService }) => {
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
          globalpingType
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

  .get('/uptime', ({ store, query }) => {
    const days = query.days === '30' ? 30 : query.days === '7' ? 7 : 1;
    return uptimeHistory((store as unknown as Env).DB, days);
  })

  .get('/services', async ({ headers, monitoringService, healthRepository, authService, query, store, groupOrder, groupParents, serviceOrder }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    const services = (await monitoringService.getAllServices()).filter(s => !s.paused || (isAdmin && !query.summary));

    // Keep legacy groups in first-seen order and place ungrouped services last.
    const groups = [...new Set([...groupOrder, ...services.flatMap(s => s.groupName ? [s.groupName] : [])])];
    const tree = groupTree(groups, groupParents);
    const positions = new Map(tree.order.map((name, i) => [name, i]));
    const groupRank = (s: ServiceRecord) => positions.get(s.groupName ?? '') ?? groups.length;
    const ranks = new Map(serviceOrder.map((id, i) => [id, i]));
    const rank = (s: ServiceRecord) => ranks.get(s.id) ?? ranks.size;
    services.sort((a, b) => groupRank(a) - groupRank(b) || rank(a) - rank(b));

    if (query.summary === '1') {
      // One indexed lookup per service; a GROUP BY over health_checks reads every stored check.
      const { results } = await (store as unknown as Env).DB.prepare(`
        SELECT s.id AS service_id, h.status, h.response_time
        FROM services s JOIN health_checks h ON h.id = (
          SELECT id FROM health_checks WHERE service_id = s.id ORDER BY timestamp DESC LIMIT 1
        )
      `).all<{ service_id: string; status: string; response_time: number }>();
      const latest = new Map(results.map(row => [row.service_id, row]));
      return services.map(s => {
        const check = latest.get(s.id);
        return {
          groupPath: tree.paths.get(s.groupName || ''),
          id: s.id, name: s.name, groupName: s.groupName, checkType: s.checkType,
          displayUrl: s.showUrl ? s.url : undefined,
          lastStatus: s.lastStatus === 'maintenance' ? 'maintenance' : check?.status ?? s.lastStatus,
          latency: s.checkType !== 'heartbeat' && check?.status === 'healthy' ? check.response_time : null,
        };
      });
    }

    const servicesWithUptime = await Promise.all(
      services.map(async (s) => {
        const uptime = await healthRepository.calculateUptime(s.id);
        const latestChecks = await healthRepository.getHealthChecks(s.id, 1);
        const latestCheck = latestChecks && latestChecks.length > 0 ? latestChecks[0] : null;
        const currentLastStatus = s.lastStatus === 'maintenance' ? 'maintenance' : latestCheck ? latestCheck.status : s.lastStatus;
        const displayUrl = s.showUrl ? s.url : undefined;

        return {
          ...(isAdmin ? s : publicService(s)),
          lastStatus: currentLastStatus,
          displayUrl,
          uptime,
        };
      })
    );

    return servicesWithUptime;
  })

  .get('/services/:id', async ({ headers, params, monitoringService, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    try {
      const service = await monitoringService.getServiceById(params.id);
      if (!service || (service.paused && !isAdmin)) {
        return ResponseHelper.error('Service not found', 404);
      }
      return isAdmin ? service : publicService(service);
    } catch (error) {
      console.error('[Monitoring] Get by ID error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .get('/services/:id/hourly', async ({ store, params }) => {
    // Quarter-hours also align with local hour boundaries in half/quarter-hour zones.
    // Count a failed minute only once, even when a manual check repeats it.
    const { results } = await (store as unknown as Env).DB.prepare(`
      SELECT (timestamp / 900) * 900 AS time,
             COUNT(DISTINCT CASE WHEN status = 'unhealthy' THEN timestamp / 60 END) AS down
      FROM health_checks WHERE service_id = ? AND timestamp >= ?
      GROUP BY timestamp / 900 ORDER BY time
    `).bind(params.id, Math.floor(Date.now() / 1000) - 8 * 86400).all();
    return results;
  })

  .get('/services/:id/checks', async ({ headers, params, healthRepository, monitoringService, authService }) => {
    try {
      const checks = await healthRepository.getHealthChecks(params.id);
      if (await authService.verifyCookie(headers.cookie)) return checks;
      const service = await monitoringService.getServiceById(params.id);
      if (!service || service.showUrl) return checks;
      return checks.map((c: any) => ({ ...c, error: c.error ? hideTarget(c.error, service.url) : c.error }));
    } catch (error) {
      console.error('[Monitoring] Get checks error:', error);
      return ResponseHelper.error(
        error instanceof Error ? error.message : 'Unknown error',
        500
      );
    }
  })

  .delete('/admin/monitoring/:id/history/:scope', async ({ headers, params, store, authService }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const db = (store as unknown as Env).DB;
    const all = params.scope === 'all';
    if (!all && params.scope !== 'quota') return ResponseHelper.error('Invalid history scope', 400);
    const quota = `(status_code = 429 AND error LIKE 'Globalping API error: 429 %')
      OR error LIKE 'Too many subrequests by single Worker invocation%'`;
    const filter = all ? '1' : quota;
    // Restore the previous reading only if the most recent check is being removed.
    const [, deleted] = await db.batch([
      db.prepare(`UPDATE services SET
        last_status = CASE WHEN last_status IN ('paused','maintenance') THEN last_status ELSE
          (SELECT status FROM health_checks WHERE service_id = ? AND NOT COALESCE((${filter}),0)
           ORDER BY timestamp DESC, rowid DESC LIMIT 1) END,
        last_checked_at = CASE WHEN check_type = 'heartbeat' THEN last_checked_at ELSE
          (SELECT MAX(timestamp) FROM health_checks WHERE service_id = ? AND NOT COALESCE((${filter}),0)) END,
        consecutive_fails = 0
        WHERE id = ? AND (? OR (SELECT ${filter} FROM health_checks WHERE service_id = ?
          ORDER BY timestamp DESC, rowid DESC LIMIT 1))`)
        .bind(params.id, params.id, params.id, Number(all), params.id),
      db.prepare(`DELETE FROM health_checks WHERE service_id = ? AND (${filter})`).bind(params.id),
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

  .delete('/services/:id', async ({ headers, params, monitoringService, authService }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      await monitoringService.deleteService(params.id);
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
    const all = await checkCertificates(env.DB, services, notifications, settings.baseUrl || '', service.id);
    return all[service.id];
  });
