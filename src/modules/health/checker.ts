import { checkTcp } from './tcp';
import { checkDns } from './dns';
import type { Service, SystemSettings } from '@/shared/types';
import { crossed, downSince } from '@/shared/outage';
import type { CheckBuffer, CheckResult, HealthRepository } from './repository';
import type { MonitoringRepository } from '../monitoring/repository';
import type { NotificationService } from '../notifications/service';
import { GlobalpingClient } from './globalping';
import { activeWindowFor, type MaintenanceWindow } from '../maintenance';
import { checkCost } from '@/shared/budget';
import { nodeHealth } from '../nodes/service';

/** With confirmDown on, a failure must repeat this many times, this far apart, before it counts as an outage. */
const CONFIRMATIONS = 2;
const CONFIRM_EVERY_MS = 20_000;
/** One Globalping probe can have a problem of its own, so after a failure this many places are asked. */
const GLOBALPING_PROBES = 3;

interface Suspect { service: Service; stored: number; fails: number; needed: number; result: CheckResult }

export class HealthChecker {
  private suspects: Suspect[] = [];
  private nodes?: ReturnType<HealthRepository['nodeStates']>;
  /** Globalping's last refusal in this run ('' when it only answered); undefined when it was not asked. */
  globalpingError?: string;

  constructor(
    private healthRepository: HealthRepository,
    private monitoringRepository: MonitoringRepository,
    private notificationService: NotificationService,
    private settings: SystemSettings,
    private maintenance: MaintenanceWindow[] = [],
    // The cron collects every check's writes into one batch (D1 free allows 50 queries per run).
    private queue?: D1PreparedStatement[],
    private buffer?: CheckBuffer,
    /** Minutes between two checks of a service. */
    private step: (id: string) => number = () => 1,
    /** What the agents found, by service; see nodes/agents.ts. */
    private agents: Map<string, CheckResult> = new Map(),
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

    const voted = this.agents.get(service.id);
    const result = voted ?? await this.probe(service, service.consecutiveFails || 0);
    if (!result) return;
    const { healthy: isHealthy, responseTime, statusCode, error: errorMsg, region } = result;

    // Retries & Consecutive Failures Evaluation
    const maxRetries = service.maxRetries || 1;
    // The word of a single Globalping probe is never enough for an alert, whatever the setting says.
    // A heartbeat and a server are down only after a silence, which is a confirmation in itself.
    // The majority of the agents is one too, and each of them looked twice.
    const rechecks = voted || service.checkType === 'heartbeat' || service.checkType === 'node' ? 0 : this.settings.confirmDown ? CONFIRMATIONS : service.checkType === 'globalping' ? 1 : 0;
    const confirm = rechecks > 0;
    const needed = maxRetries + rechecks;
    let consecutiveFails = service.consecutiveFails || 0;

    if (isHealthy) {
      consecutiveFails = 0;
    } else if (consecutiveFails < needed) {
      // Counting stops at the alert threshold, so a long outage does not rewrite the row on every check.
      consecutiveFails += 1;
    }

    // Declare system unhealthy ONLY if consecutive failures reach the threshold. With confirmation on,
    // only confirmDown() does that, so two overlapping runs can never both send the alert.
    const isEffectivelyUnhealthy = !isHealthy && (service.lastStatus === 'unhealthy' || (!confirm && consecutiveFails >= maxRetries));
    const currentStatus: 'healthy' | 'unhealthy' = isEffectivelyUnhealthy ? 'unhealthy' : 'healthy';

    // The service row changes only with its state; the time of the last check lives in check_slots.
    const statements = this.healthRepository.record(service.id, { healthy: isHealthy, responseTime, statusCode, error: errorMsg, region }, new Date(), this.buffer);
    if (service.lastStatus !== currentStatus || (service.consecutiveFails || 0) !== consecutiveFails) {
      statements.push(this.healthRepository.saveState(service.id, currentStatus, consecutiveFails,
        service.checkType === 'heartbeat' ? undefined : new Date(),
        this.queue && { status: service.lastStatus ?? null, fails: service.consecutiveFails || 0 }));
    }
    await this.write(statements);
    if (confirm && !isHealthy && !isEffectivelyUnhealthy && consecutiveFails >= maxRetries) {
      this.suspects.push({ service, stored: consecutiveFails, fails: consecutiveFails, needed, result });
    }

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
      if (crossed(minutesDown, this.step(service.id), this.settings.reminderMinutes)) {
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

  /**
   * Rechecks the services that just failed, every 20 seconds, and alerts only for those that fail each
   * time. Call after the queued writes are stored. `allowance` is how many requests this run has left;
   * a service that does not fit keeps its count, and the next regular checks confirm it instead.
   */
  async confirmDown(baseUrl: string, allowance: number, startedAt: number): Promise<void> {
    let list = this.suspects.filter((s) => {
      const cost = checkCost(s.service.checkType) * (s.needed - s.fails);
      if (cost > allowance) return false;
      allowance -= cost;
      return true;
    });
    for (let round = 1; list.length; round++) {
      const down = list.filter((s) => s.fails >= s.needed);
      // The row must still be as this run left it: not paused, edited, deleted or taken by the next run.
      const claimed = await this.healthRepository.run(down.map((s) =>
        this.healthRepository.saveState(s.service.id, 'unhealthy', s.fails, undefined, { status: 'healthy', fails: s.stored })));
      await Promise.all(down.filter((_, i) => claimed[i].meta.changes).map((s) => {
        console.log(`[ALERT DOWN] ${s.service.name} is DOWN, confirmed by more checks`);
        return this.notificationService.sendAlert('down', s.service, s.result, this.settings.downTemplate, baseUrl);
      }));

      list = list.filter((s) => s.fails < s.needed);
      if (!list.length) return;
      await new Promise((r) => setTimeout(r, Math.max(0, startedAt + round * CONFIRM_EVERY_MS - Date.now())));
      const checks = await Promise.all(list.map((s) => this.probe(s.service, s.fails).catch(() => null)));
      const answered = list.filter((s, i) => checks[i]?.healthy);
      await this.healthRepository.run(answered.map((s) =>
        this.healthRepository.saveState(s.service.id, 'healthy', 0, undefined, { status: 'healthy', fails: s.stored })));
      list = list.flatMap((s, i) => checks[i] && !checks[i].healthy ? [{ ...s, fails: s.fails + 1, result: checks[i] }] : []);
    }
  }

  /** One check of the target; null when the check itself could not be made. */
  private async probe(service: Service, fails: number): Promise<CheckResult | null> {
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
    } else if (service.checkType === 'node') {
      const health = nodeHealth((await (this.nodes ??= this.healthRepository.nodeStates())).get(service.url), service.keyword === 'limits');
      if (!health) return null;
      isHealthy = health.healthy;
      errorMsg = health.error;
      region = 'Server';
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
      // Three places cost three tests of the hourly quota, so without a token a long outage is watched from one.
      const wide = fails > 0 && (service.lastStatus !== 'unhealthy' || Boolean(this.settings.globalpingToken));
      const gpResult = await GlobalpingClient.runCheck(
        service.url,
        service.method,
        service.expectedStatus,
        service.checkRegions || [],
        service.timeout,
        service.globalpingType || 'http',
        this.settings.globalpingToken,
        wide ? GLOBALPING_PROBES : 1,
      );

      // A refusal by Globalping is not a measurement of the target; the panel shows it instead.
      if (gpResult.unavailable !== undefined) {
        if (!gpResult.error?.includes('Too many subrequests')) this.globalpingError = String(gpResult.unavailable);
        console.warn('[Monitoring] Globalping did not check', service.id, gpResult.error);
        return null;
      }
      this.globalpingError ??= '';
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
      return null;
    }
    return { healthy: isHealthy, responseTime, statusCode, error: errorMsg, region };
  }
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
