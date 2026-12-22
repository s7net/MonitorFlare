import type { HealthCheck } from '@/shared/types';

export const SLOT = 900;

export interface CheckResult {
  healthy: boolean;
  responseTime: number;
  statusCode?: number;
  error?: string;
  region?: string;
}

export interface Latest { status: 'healthy' | 'unhealthy'; responseTime: number; at: Date }
export interface Slot { time: number; total: number; healthy: number; avg: number | null }

/** Check history: a 15-minute summary per service, plus the failed checks with their errors. */
export class HealthRepository {
  constructor(private db: D1Database) {}

  /** Statements that record one check; run them alone or in the cron's batch. */
  record(serviceId: string, check: CheckResult, at = new Date()): D1PreparedStatement[] {
    const ts = Math.floor(at.getTime() / 1000);
    const ok = check.healthy ? 1 : 0;
    // The EXISTS guard keeps a check that finishes after its service was deleted from leaving an orphan row.
    const statements = [this.db.prepare(`
      INSERT INTO check_slots (service_id, slot, total, healthy, down, rt_sum, rt_count, last_status, last_rt, last_at)
      SELECT ?1, ?2, 1, ?3, 1 - ?3, ?3 * ?4, ?3, ?5, ?4, ?6 WHERE EXISTS (SELECT 1 FROM services WHERE id = ?1)
      ON CONFLICT (service_id, slot) DO UPDATE SET
        total = total + 1, healthy = healthy + excluded.healthy, down = down + excluded.down,
        rt_sum = rt_sum + excluded.rt_sum, rt_count = rt_count + excluded.rt_count,
        last_status = excluded.last_status, last_rt = excluded.last_rt, last_at = excluded.last_at
    `).bind(serviceId, Math.floor(ts / SLOT), ok, Math.round(check.responseTime), ok ? 'healthy' : 'unhealthy', ts)];
    if (!ok) {
      statements.push(this.db.prepare(`
        INSERT INTO check_failures (service_id, timestamp, id, response_time, status_code, error, region)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM services WHERE id = ?1)
      `).bind(serviceId, ts, crypto.randomUUID(), Math.round(check.responseTime),
        check.statusCode ?? null, check.error ?? null, check.region ?? null));
    }
    return statements;
  }

  /** Statement that stores a service's evaluated state. */
  saveState(id: string, status: string, fails: number, checkedAt?: Date): D1PreparedStatement {
    return this.db.prepare(`UPDATE services SET last_status = ?, consecutive_fails = ?,
      last_checked_at = COALESCE(?, last_checked_at) WHERE id = ?`)
      .bind(status, fails, checkedAt ? Math.floor(checkedAt.getTime() / 1000) : null, id);
  }

  async run(statements: D1PreparedStatement[]): Promise<void> {
    if (statements.length) await this.db.batch(statements);
  }

  /** The most recent check of every service: one indexed row each. */
  async latest(): Promise<Map<string, Latest>> {
    // A scalar subquery per service walks its key backwards; a JOIN on MAX(slot) read every slot.
    const { results } = await this.db.prepare(`
      SELECT id, (SELECT json_array(last_status, last_rt, last_at) FROM check_slots
        WHERE service_id = s.id AND last_status IS NOT NULL ORDER BY slot DESC LIMIT 1) AS latest FROM services s
    `).all<{ id: string; latest: string | null }>();
    const map = new Map<string, Latest>();
    for (const r of results) {
      if (!r.latest) continue;
      const [status, responseTime, at] = JSON.parse(r.latest) as [Latest['status'], number, number];
      map.set(r.id, { status, responseTime, at: new Date(at * 1000) });
    }
    return map;
  }

  async slots(serviceId: string, sinceSeconds: number): Promise<Slot[]> {
    const { results } = await this.db.prepare(`
      SELECT slot * ${SLOT} AS time, total, healthy, CASE WHEN rt_count > 0 THEN rt_sum / rt_count END AS avg
      FROM check_slots WHERE service_id = ? AND slot >= ? ORDER BY slot DESC
    `).bind(serviceId, Math.floor(sinceSeconds / SLOT)).all<Slot>();
    return results;
  }

  /** Quarter-hours with the number of failed checks, for the hourly heatmap. */
  async downtime(serviceId: string, sinceSeconds: number): Promise<{ time: number; down: number }[]> {
    const { results } = await this.db.prepare(`
      SELECT slot * ${SLOT} AS time, MIN(down, 15) AS down FROM check_slots
      WHERE service_id = ? AND slot >= ? ORDER BY slot
    `).bind(serviceId, Math.floor(sinceSeconds / SLOT)).all<{ time: number; down: number }>();
    return results;
  }

  async failures(serviceId: string, limit = 20): Promise<HealthCheck[]> {
    const { results } = await this.db.prepare(`
      SELECT id, service_id, response_time, status_code, error, region, timestamp FROM check_failures
      WHERE service_id = ? ORDER BY timestamp DESC LIMIT ?
    `).bind(serviceId, limit).all<Record<string, any>>();
    return results.map((r) => ({
      id: r.id, serviceId: r.service_id, status: 'unhealthy', responseTime: r.response_time,
      statusCode: r.status_code ?? undefined, error: r.error ?? undefined, region: r.region ?? undefined,
      timestamp: new Date(r.timestamp * 1000),
    }));
  }

  /** Deletes history older than `days`; returns how many rows were removed. */
  async deleteOlderThan(days: number): Promise<number> {
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
    // Ranges inside each service's key, so the delete reads only the rows it removes.
    const [slots, failures] = await this.db.batch([
      this.db.prepare('DELETE FROM check_slots WHERE service_id IN (SELECT id FROM services) AND slot < ?').bind(Math.floor(cutoff / SLOT)),
      this.db.prepare('DELETE FROM check_failures WHERE service_id IN (SELECT id FROM services) AND timestamp < ?').bind(cutoff),
    ]);
    return (slots.meta.changes ?? 0) + (failures.meta.changes ?? 0);
  }

  deleteForService(serviceId: string): D1PreparedStatement[] {
    return [
      this.db.prepare('DELETE FROM check_slots WHERE service_id = ?').bind(serviceId),
      this.db.prepare('DELETE FROM check_failures WHERE service_id = ?').bind(serviceId),
    ];
  }
}
