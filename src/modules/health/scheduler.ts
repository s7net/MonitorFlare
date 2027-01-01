import { ensureStorage } from '@/shared/database/storage';
import { createDatabase } from '@/shared/database';
import { MonitoringRepository } from '../monitoring/repository';
import { NotificationRepository } from '../notifications/repository';
import { HealthRepository } from './repository';
import { SettingsRepository } from '../settings/repository';
import { HealthChecker } from './checker';
import { NotificationService } from '../notifications/service';
import type { Env } from '@/shared/types';
import { updateToken, updateWorkerFromGithub } from '../settings/update';
import { listWindows } from '../maintenance';
import { AgentsService } from '../nodes/agents';
import { NodesService } from '../nodes/service';
import { checkCertificates } from './ssl';
import { BackupBot } from '../settings/backup-bot';
import { claimPeriodic, getSetting, setSetting } from '@/shared/kv';
import type { BackupCursor } from '@/shared/backup';
import { CHECK_BUDGET, SSL_REQUESTS, checkCost, planRounds } from '@/shared/budget';

const HOUR = 60 * 60 * 1000;
const RETENTION_DAYS = 30;

export class HealthScheduler {
  constructor(private env: Env) {}

  async run(): Promise<void> {
    console.log('[CRON] Running monitor checks at:', new Date().toISOString());

    await ensureStorage(this.env.DB);
    const db = createDatabase(this.env.DB);
    const monitoringRepo = new MonitoringRepository(db);
    const healthRepo = new HealthRepository(this.env.DB);
    const notificationRepo = new NotificationRepository(db);
    const settingsRepo = new SettingsRepository(db);

    const settings = await settingsRepo.getAllSettings();
    const notificationService = new NotificationService(notificationRepo, this.env, settings);
    await notificationService.deleteTests().catch((err) => console.error('[CRON] Test messages failed:', err));
    const maintenance = await listWindows(this.env.DB);
    const writes: D1PreparedStatement[] = [];
    const { buffer, raw } = await healthRepo.loadBuffer();

    // The cron fires every minute; checking every N minutes divides D1 writes by N.
    const every = Math.max(1, settings.checkInterval || 1);
    const due = Math.floor(Date.now() / 60_000) % every === 0;
    const all = (await monitoringRepo.getAllServices()).filter(s => !s.paused);
    // More checks than one run may make are spread over rounds, one round per turn.
    const budget = CHECK_BUDGET[settings.workersPlan] ?? CHECK_BUDGET.free;
    // What agents checked costs this run nothing, and is in every round. Without their word the Worker checks itself.
    const agents = await new AgentsService(this.env.DB).verdicts(all).catch((err) => {
      console.error('[CRON] Agents failed:', err);
      return new Map() as Awaited<ReturnType<AgentsService['verdicts']>>;
    });
    const voted = all.filter((s) => agents.has(s.id));
    const rounds = planRounds(all.filter((s) => !agents.has(s.id)), budget).map((r) => [...voted, ...r]);
    const minute = Math.floor(Date.now() / 60_000);
    const cost = (list: typeof all) => list.reduce((n, s) => n + (agents.has(s.id) ? 0 : checkCost(s.checkType)), 0);
    // When every round is too full for a certificate check, one turn an hour is left to certificates.
    const sslTurn = minute % 60 === 7 && all.some((s) => s.sslCheck) && rounds.every((r) => budget - cost(r) < SSL_REQUESTS);
    const services = !due ? [] : sslTurn ? all.filter((s) => agents.has(s.id) || !checkCost(s.checkType)) : rounds[Math.floor(minute / every) % rounds.length];
    const healthChecker = new HealthChecker(healthRepo, monitoringRepo, notificationService, settings, maintenance, writes, buffer,
      (id) => (agents.has(id) ? every : every * rounds.length), agents);
    if (rounds.length > 1) console.log(`[CRON] ${all.length} services in ${rounds.length} rounds (${budget} requests per run)`);
    console.log(`[CRON] Checking ${services.length} service(s)...`);

    const startedAt = Date.now();
    // allSettled: one failing check must not drop the others' batched writes.
    const outcomes = await Promise.allSettled(
      services.map(service =>
        healthChecker.checkService(service, settings.baseUrl || '')
      )
    );
    for (const o of outcomes) if (o.status === 'rejected') console.error('[CRON] Check failed:', o.reason);
    // On the last minute of each quarter-hour: one flush is one check_slots row per service.
    writes.push(...healthRepo.flushBuffer(buffer, raw, Math.floor(Date.now() / 60_000) % 15 === 14));
    if (healthChecker.globalpingError !== undefined && healthChecker.globalpingError !== settings.globalpingError) {
      writes.push(this.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('globalping_error', ?)").bind(healthChecker.globalpingError));
    }
    await healthRepo.run(writes);

    // Keep 30 days of check history (hourly, so the delete does not run every minute).
    if (await claimPeriodic(this.env.DB, 'cleanup_last_run', HOUR)) {
      try {
        const removed = await healthRepo.deleteOlderThan(RETENTION_DAYS);
        if (removed) console.log(`[CRON] Removed ${removed} check(s) older than ${RETENTION_DAYS} days`);
      } catch (err) {
        console.error('[CRON] History cleanup failed:', err);
      }
    }

    // SSL certificate expiry, each twice a day. Only as many as the requests left in this run allow;
    // the rest wait for the next hour.
    let left = budget - cost(services);
    const certs = Math.floor(left / SSL_REQUESTS);
    if (certs > 0 && all.some((s) => s.sslCheck) && (await claimPeriodic(this.env.DB, 'ssl_last_run', HOUR))) {
      left -= SSL_REQUESTS * Math.min(certs, all.filter((s) => s.sslCheck).length);
      try {
        await checkCertificates(this.env.DB, all, notificationService, settings.baseUrl || '', undefined, certs, settings.globalpingToken);
      } catch (err) {
        console.error('[CRON] SSL check failed:', err);
      }
    }

    // Servers. Only the ones that are asked cost requests, and a failure here must not stop what follows.
    try {
      const nodes = new NodesService(this.env.DB, notificationService, settings.baseUrl || '');
      left = Math.max(0, left - (await nodes.tick(Math.max(1, Math.min(left, settings.workersPlan === 'paid' ? 50 : 8)))));
      if (minute % 60 === 23) await nodes.cleanup();
    } catch (err) {
      console.error('[CRON] Servers failed:', err);
    }

    // The rest of a restore that was started in Telegram.
    await new BackupBot(this.env, notificationService, settings.workersPlan === 'paid').step().catch((err) => console.error('[CRON] Restore failed:', err));

    // Check auto-backup to Telegram if enabled
    if (settings.autoBackupTelegram) {
      try {
        const DB = this.env.DB;
        const send = async (from: BackupCursor | null, history: boolean) => {
          const next = await notificationService.sendBackupToTelegram('auto', from, history);
          await setSetting(DB, 'backup_next', next ? JSON.stringify(next) : '');
          if (history && !next) await setSetting(DB, 'backup_history_at', String(Date.parse(from?.at ?? new Date().toISOString())));
        };
        const pending = JSON.parse((await getSetting(DB, 'backup_next')) || 'null') as (BackupCursor & { tries?: number }) | null;
        if (pending) {
          // One file a run. Counted before it is sent, so one that ends the run is not tried forever.
          const { tries = 0, ...from } = pending;
          await setSetting(DB, 'backup_next', tries < 2 ? JSON.stringify({ ...from, tries: tries + 1 }) : '');
          await send(from, true);
        } else {
          const lastBackup = settings.lastBackupAt ? new Date(settings.lastBackupAt).getTime() : 0;
          // Runs do not start at the same second of a minute, so half a minute early counts as due.
          const intervalMs = settings.autoBackupIntervalDays * 24 * HOUR - 30_000;
          const now = Date.now();

          // One that fails waits an hour, or its own interval when that is shorter, instead of trying every minute.
          if (now - lastBackup >= intervalMs && (await claimPeriodic(DB, 'backup_last_try', Math.min(HOUR, intervalMs)))) {
            console.log('[CRON] Triggering scheduled Telegram system backup...');
            // The free plan reads 5 million rows a day. The history is about 3000 for each service, and gets a fifth of that.
            const historyMs = settings.workersPlan === 'paid' ? 0 : ((all.length * 3000) / 1_000_000) * 24 * HOUR - 30_000;
            await send(null, now - Number((await getSetting(DB, 'backup_history_at')) || 0) >= historyMs);
            await settingsRepo.updateSettings({ lastBackupAt: new Date().toISOString() });
          }
        }
      } catch (err) {
        console.error('[CRON] Error during scheduled auto-backup:', err);
      }
    }

    // Auto-update from GitHub: hourly, and only when the published bundle changed.
    const apiToken = updateToken(this.env, settings);
    if (settings.autoUpdateGithub && apiToken && (await claimPeriodic(this.env.DB, 'update_last_run', HOUR))) {
      try {
        const result = await updateWorkerFromGithub({
          apiToken,
          accountId: settings.cfAccountId?.trim() || undefined,
          scriptName: (settings.cfWorkerName || '').trim(),
        });
        if (result.updated) console.log(`[CRON] Updated ${result.scriptName} from GitHub`);
      } catch (updateErr) {
        console.error('[CRON] Error during background auto-update from GitHub:', updateErr);
      }
    }

    // Last, because it waits up to 40 seconds.
    await healthChecker.confirmDown(settings.baseUrl || '', left, startedAt);
  }
}
