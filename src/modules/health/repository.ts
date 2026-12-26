import type { HealthCheck } from '@/shared/types';
import { getSetting } from '@/shared/kv';
import type { NodeState } from '../nodes/service';

export const SLOT = 900;

export interface CheckResult {
  healthy: boolean;
  responseTime: number;
  statusCode?: number;
  error?: string;
  region?: string;
}

// total, healthy, down, rt_sum, rt_count, last_status, last_rt, last_at
type Counters = [number, number, number, number, number, string, number, number];
/** Checks not yet in check_slots, keyed "serviceId|slot". */
export type CheckBuffer = Record<string, Counters>;
export const BUFFER_KEY = 'check_buffer';

export interface Latest { status: 'healthy' | 'unhealthy'; responseTime: number; at: Date }
export interface Slot { time: number; total: number; healthy: number; avg: number | null }

/** Check history: a 15-minute summary per service, plus the failed checks with their errors. */
export class HealthRepository {
  constructor(private db: D1Database) {}

  /** All servers at once: a query for each service would not fit in the 50 of a run. */
  async nodeStates(): Promise<Map<string, NodeState>> {
    const { results } = await this.db.prepare('SELECT id, mode, state, seen_at, every, hot FROM nodes').all<NodeState & { id: string }>();
    return new Map(results.map((n) => ['node:' + n.id, n]));
  }

  /** Adds counters to a service's quarter-hour; the newest check's status wins. */
  private addToSlot(serviceId: string, slot: number, c: Counters, bufferWas?: string): D1PreparedStatement {
    const guard = bufferWas === undefined ? '' : `AND COALESCE((SELECT value FROM settings WHERE key = '${BUFFER_KEY}'), '{}') = ?11`;
    // The EXISTS guard keeps a check that finishes after its service was deleted from leaving an orphan row.
    return this.db.prepare(`
      INSERT INTO check_slots (service_id, slot, total, healthy, down, rt_sum, rt_count, last_status, last_rt, last_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE EXISTS (SELECT 1 FROM services WHERE id = ?1) ${guard}
      ON CONFLICT (service_id, slot) DO UPDATE SET
        total = total + excluded.total, healthy = healthy + excluded.healthy, down = down + excluded.down,
        rt_sum = rt_sum + excluded.rt_sum, rt_count = rt_count + excluded.rt_count,
        last_status = CASE WHEN excluded.last_at >= COALESCE(last_at, 0) THEN excluded.last_status ELSE last_status END,
        last_rt = CASE WHEN excluded.last_at >= COALESCE(last_at, 0) THEN excluded.last_rt ELSE last_rt END,
        last_at = MAX(COALESCE(last_at, 0), excluded.last_at)
    `).bind(serviceId, slot, ...c, ...(bufferWas === undefined ? [] : [bufferWas]));
  }

  /**
   * Statements that record one check. With a buffer (the cron), the counters go into it instead of
   * a D1 row per service per minute; flushBuffer() writes them every few minutes. Failures are kept at once.
   */
  record(serviceId: string, check: CheckResult, at = new Date(), buffer?: CheckBuffer): D1PreparedStatement[] {
    const ts = Math.floor(at.getTime() / 1000);
    const ok = check.healthy ? 1 : 0;
    const rt = Math.round(check.responseTime);
    const c: Counters = [1, ok, 1 - ok, ok * rt, ok, ok ? 'healthy' : 'unhealthy', rt, ts];
    const statements: D1PreparedStatement[] = [];
    if (buffer) {
      const key = `${serviceId}|${Math.floor(ts / SLOT)}`;
      const prev = buffer[key];
      buffer[key] = prev
        ? [prev[0] + 1, prev[1] + ok, prev[2] + 1 - ok, prev[3] + ok * rt, prev[4] + ok, ...(ts >= prev[7] ? [c[5], rt, ts] as const : [prev[5], prev[6], prev[7]] as const)]
        : c;
    } else {
      statements.push(this.addToSlot(serviceId, Math.floor(ts / SLOT), c));
    }
    if (!ok) {
      statements.push(this.db.prepare(`
        INSERT INTO check_failures (service_id, timestamp, id, response_time, status_code, error, region)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM services WHERE id = ?1)
      `).bind(serviceId, ts, crypto.randomUUID(), rt,
        check.statusCode ?? null, check.error ?? null, check.region ?? null));
    }
    return statements;
  }

  async loadBuffer(): Promise<{ buffer: CheckBuffer; raw: string }> {
    const raw = (await getSetting(this.db, BUFFER_KEY)) || '{}';
    try { return { buffer: JSON.parse(raw), raw }; } catch { return { buffer: {}, raw: '' }; }
  }

  /**
   * One row while collecting; when flushing, one row per service and quarter-hour, in the same
   * transaction. Every statement runs only if the buffer is still what was read, so a second writer
   * at the same time (an overlapping cron, a history clear) can lose a minute but never count it twice.
   */
  flushBuffer(buffer: CheckBuffer, raw: string, flush: boolean): D1PreparedStatement[] {
    const entries = Object.entries(buffer);
    const unchanged = `COALESCE((SELECT value FROM settings WHERE key = '${BUFFER_KEY}'), '{}') = ?`;
    const save = (v: string) => this.db.prepare(`INSERT INTO settings (key, value) SELECT ?, ? WHERE ${unchanged}
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(BUFFER_KEY, v, raw);
    if (flush && entries.length) {
      return [...entries.map(([key, c]) => {
        const at = key.lastIndexOf('|');
        return this.addToSlot(key.slice(0, at), Number(key.slice(at + 1)), c, raw);
      }),
      // The saved 24-hour window lacks these checks.
      this.db.prepare(`DELETE FROM settings WHERE key = 'cache:uptime:1' AND ${unchanged}`).bind(raw),
      save('{}')];
    }
    const json = JSON.stringify(buffer);
    return json === raw ? [] : [save(json)];
  }

  /** Moves the buffer into check_slots now, before an admin action that edits check_slots. */
  async flushNow(): Promise<void> {
    const { buffer, raw } = await this.loadBuffer();
    await this.run(this.flushBuffer(buffer, raw, true));
  }

  /** Buffered quarter-hours of one service, newest check first wins per slot. */
  private async pending(serviceId: string, sinceSeconds: number): Promise<Map<number, Counters>> {
    const { buffer } = await this.loadBuffer();
    const map = new Map<number, Counters>();
    for (const [key, c] of Object.entries(buffer)) {
      const at = key.lastIndexOf('|');
      const slot = Number(key.slice(at + 1));
      if (key.slice(0, at) === serviceId && slot >= Math.floor(sinceSeconds / SLOT)) map.set(slot, c);
    }
    return map;
  }

  /** Statement that stores a service's evaluated state. With `was`, only if the row still holds that state. */
  saveState(id: string, status: string, fails: number, checkedAt?: Date, was?: { status: string | null; fails: number }): D1PreparedStatement {
    return this.db.prepare(`UPDATE services SET last_status = ?, consecutive_fails = ?,
      last_checked_at = COALESCE(?, last_checked_at) WHERE id = ?${was ? ' AND last_status IS ? AND consecutive_fails = ?' : ''}`)
      .bind(status, fails, checkedAt ? Math.floor(checkedAt.getTime() / 1000) : null, id, ...(was ? [was.status, was.fails] : []));
  }

  async run(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    return statements.length ? this.db.batch(statements) : [];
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
    // The newest checks may still be in the cron's buffer.
    const { buffer } = await this.loadBuffer();
    for (const [key, c] of Object.entries(buffer)) {
      const id = key.slice(0, key.lastIndexOf('|'));
      const known = map.get(id);
      if (known && known.at.getTime() >= c[7] * 1000) continue;
      if (!known && !results.some((r) => r.id === id)) continue;
      map.set(id, { status: c[5] as Latest['status'], responseTime: c[6], at: new Date(c[7] * 1000) });
    }
    return map;
  }

  async slots(serviceId: string, sinceSeconds: number): Promise<Slot[]> {
    const { results } = await this.db.prepare(`
      SELECT slot * ${SLOT} AS time, total, healthy, CASE WHEN rt_count > 0 THEN rt_sum / rt_count END AS avg
      FROM check_slots WHERE service_id = ? AND slot >= ? ORDER BY slot DESC
    `).bind(serviceId, Math.floor(sinceSeconds / SLOT)).all<Slot>();
    const pending = await this.pending(serviceId, sinceSeconds);
    if (!pending.size) return results;
    const bySlot = new Map(results.map((r) => [r.time / SLOT, { ...r, rtSum: r.avg === null ? 0 : r.avg, rtCount: r.avg === null ? 0 : 1 }]));
    // Exact averages need rt_sum and rt_count; read them for the few slots that change.
    for (const [slot, c] of pending) {
      const row = await this.db.prepare('SELECT total, healthy, rt_sum, rt_count FROM check_slots WHERE service_id = ? AND slot = ?')
        .bind(serviceId, slot).first<{ total: number; healthy: number; rt_sum: number; rt_count: number }>();
      const total = (row?.total ?? 0) + c[0], healthy = (row?.healthy ?? 0) + c[1];
      const sum = (row?.rt_sum ?? 0) + c[3], count = (row?.rt_count ?? 0) + c[4];
      bySlot.set(slot, { time: slot * SLOT, total, healthy, avg: count ? Math.floor(sum / count) : null, rtSum: 0, rtCount: 0 });
    }
    return [...bySlot.values()].sort((a, b) => b.time - a.time).map(({ time, total, healthy, avg }) => ({ time, total, healthy, avg }));
  }

  /** Quarter-hours with the number of failed checks, for the hourly heatmap. */
  async downtime(serviceId: string, sinceSeconds: number): Promise<{ time: number; down: number }[]> {
    const { results } = await this.db.prepare(`
      SELECT slot * ${SLOT} AS time, MIN(down, 15) AS down FROM check_slots
      WHERE service_id = ? AND slot >= ? ORDER BY slot
    `).bind(serviceId, Math.floor(sinceSeconds / SLOT)).all<{ time: number; down: number }>();
    const pending = await this.pending(serviceId, sinceSeconds);
    if (!pending.size) return results;
    const bySlot = new Map(results.map((r) => [r.time / SLOT, r.down]));
    for (const [slot, c] of pending) bySlot.set(slot, Math.min((bySlot.get(slot) ?? 0) + c[2], 15));
    return [...bySlot].sort((a, b) => a[0] - b[0]).map(([slot, down]) => ({ time: slot * SLOT, down }));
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
