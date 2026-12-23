import { checkTcp } from './tcp';
import { checkDns } from './dns';
import type { Service, SystemSettings } from '@/shared/types';
import { crossed, downSince } from '@/shared/outage';
import type { CheckBuffer, HealthRepository } from './repository';
import type { MonitoringRepository } from '../monitoring/repository';
import type { NotificationService } from '../notifications/service';
import { GlobalpingClient } from './globalping';
import { activeWindowFor, type MaintenanceWindow } from '../maintenance';

export class HealthChecker {
  constructor(
    private healthRepository: HealthRepository,
    private monitoringRepository: MonitoringRepository,
    private notificationService: NotificationService,
    private settings: SystemSettings,
    private maintenance: MaintenanceWindow[] = [],
    // The cron collects every check's writes into one batch (D1 free allows 50 queries per run).
    private queue?: D1PreparedStatement[],
    private buffer?: CheckBuffer,
    /** Minutes between two checks of the same service. */
    private step = 1,
  ) {}

  private async write(statements: D1PreparedStatement[]) {
    if (this.queue) this.queue.push(...statements);
    else await this.healthRepository.run(statements);
  }

  async checkService(service: Service, baseUrl: string): Promise<void> {
    if (service.paused) return;
    // During maintenance: no check, no history (uptime is unaffected) and no alerts. Afterwards the
    // previous status is 'maintenance', so a service still down gets a fresh down alert.
    if (activeWindowFor(this.maintenance, service.id)) {
      if (service.lastStatus !== 'maintenance' || service.consecutiveFails) {
        await this.write([this.healthRepository.saveState(service.id, 'maintenance', 0)]);
      }
      return;
    }

    let isHealthy = false;
    let responseTime = 0;
    let statusCode: number | undefined;
    let errorMsg: string | undefined;
    let region: string = 'Direct';

    if (service.checkType === 'heartbeat') {
      const intervalSec = service.heartbeatInterval || 300;
      const lastCheckTime = service.lastCheckedAt ? new Date(service.lastCheckedAt).getTime() : 0;
      const elapsedSec = Math.floor((Date.now() - lastCheckTime) / 1000);

      isHealthy = lastCheckTime > 0 && elapsedSec <= intervalSec;
      responseTime = 0;
      region = 'Heartbeat';

      if (!isHealthy) {
        errorMsg = lastCheckTime === 0
          ? 'Heartbeat ping never received'
          : `Heartbeat overdue by ${elapsedSec - intervalSec}s (Expected every ${intervalSec}s)`;
      }
    } else if (service.checkType === 'tcp') {
      const tcp = await checkTcp(service.url, service.timeout);
      isHealthy = tcp.isHealthy;
      responseTime = tcp.responseTime;
      errorMsg = tcp.error;
      region = 'TCP';
    } else if (service.checkType === 'dns') {
      const dns = await checkDns(service.url, service.method, service.keyword, service.timeout);
      isHealthy = dns.isHealthy;
      responseTime = dns.responseTime;
      errorMsg = dns.error;
      region = 'DNS';
    } else if (service.checkType === 'globalping') {
      const gpResult = await GlobalpingClient.runCheck(
        service.url,
        service.method,
        service.expectedStatus,
        service.checkRegions || [],
        service.timeout,
        service.globalpingType || 'http'
      );

      // Provider throttling is not a measurement of the target.
      if (gpResult.error?.startsWith('Globalping API error: 429 ')) return;
      isHealthy = gpResult.isHealthy;
      responseTime = gpResult.responseTime;
      statusCode = gpResult.statusCode || undefined;
      errorMsg = gpResult.error;
      region = gpResult.region;
    } else {
      const startTime = Date.now();
      try {
        const fetchHeaders: Record<string, string> = {
          'User-Agent': 'MonitorFlare/3.0 Status Checker',
        };

        if (service.headers) {
          if (typeof service.headers === 'object') {
            Object.assign(fetchHeaders, service.headers);
          } else if (typeof service.headers === 'string') {
            try {
              Object.assign(fetchHeaders, JSON.parse(service.headers));
            } catch {}
          }
        }

        const response = await fetch(service.url, {
          method: service.method,
          headers: fetchHeaders,
          signal: AbortSignal.timeout(service.timeout),
        });

        responseTime = Date.now() - startTime;
        statusCode = response.status;
        isHealthy = response.status === service.expectedStatus;
        // An unread body keeps its connection, and a run may only have six open.
        if (!isHealthy || !service.keyword?.trim()) await response.body?.cancel().catch(() => {});

        if (!isHealthy) {
          errorMsg = `Expected status ${service.expectedStatus}, got ${response.status}`;
        } else if (service.keyword && service.keyword.trim()) {
          const bodyText = await response.text();
          if (!bodyText.includes(service.keyword.trim())) {
            isHealthy = false;
            errorMsg = `Keyword "${service.keyword}" not found in response body`;
          }
        }
      } catch (error) {
        responseTime = Date.now() - startTime;
        errorMsg = error instanceof Error ? error.message : 'Connection failed';
        isHealthy = false;
      }
    }

    if (errorMsg?.includes('Too many subrequests by single Worker invocation')) {
      console.warn('[Monitoring] Worker subrequest limit reached, skipped', service.id);
      return;
    }

    // Retries & Consecutive Failures Evaluation
    const maxRetries = service.maxRetries || 1;
    let consecutiveFails = service.consecutiveFails || 0;

    if (isHealthy) {
      consecutiveFails = 0;
    } else if (consecutiveFails < maxRetries) {
      // Counting stops at the alert threshold, so a long outage does not rewrite the row on every check.
      consecutiveFails += 1;
    }

    // Declare system unhealthy ONLY if consecutive failures reach maxRetries threshold
    const isEffectivelyUnhealthy = !isHealthy && consecutiveFails >= maxRetries;
    const currentStatus: 'healthy' | 'unhealthy' = isEffectivelyUnhealthy ? 'unhealthy' : 'healthy';

    // The service row changes only with its state; the time of the last check lives in check_slots.
    const statements = this.healthRepository.record(service.id, { healthy: isHealthy, responseTime, statusCode, error: errorMsg, region }, new Date(), this.buffer);
    if (service.lastStatus !== currentStatus || (service.consecutiveFails || 0) !== consecutiveFails) {
      statements.push(this.healthRepository.saveState(service.id, currentStatus, consecutiveFails,
        service.checkType === 'heartbeat' ? undefined : new Date()));
    }
    await this.write(statements);

    // Detect status transitions and trigger alerts
    const previousStatus = service.lastStatus;

    if (currentStatus === 'unhealthy' && previousStatus !== 'unhealthy') {
      console.log(`[ALERT DOWN] ${service.name} is DOWN after ${consecutiveFails} consecutive failed check(s)!`);
      await this.notificationService.sendAlert(
        'down',
        service,
        { responseTime, statusCode, error: errorMsg || `Failed ${consecutiveFails} consecutive times`, region },
        this.settings.downTemplate,
        baseUrl
      );
    } else if (currentStatus === 'unhealthy' && this.settings.reminderMinutes) {
      const minutesDown = Math.floor(Date.now() / 60_000) - Math.floor(downSince(service) / 60_000);
      if (crossed(minutesDown, this.step, this.settings.reminderMinutes)) {
        console.log(`[ALERT REMINDER] ${service.name} still down (${minutesDown} min)`);
        await this.notificationService.sendAlert(
          'down',
          service,
          { responseTime, statusCode, error: `Still down for ${formatDuration(minutesDown)}. ${errorMsg || ''}`.trim(), region },
          `🔁 *STILL DOWN* for ${formatDuration(minutesDown)}\n\n${this.settings.downTemplate}`,
          baseUrl
        );
      }
    } else if (isHealthy && previousStatus === 'unhealthy') {
      console.log(`[ALERT RECOVERY] ${service.name} has RECOVERED immediately!`);
      await this.notificationService.sendAlert(
        'recovery',
        service,
        { responseTime, statusCode, region },
        this.settings.recoveryTemplate,
        baseUrl
      );
    }
  }
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
