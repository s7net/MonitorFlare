import { BUFFER_KEY, SLOT, type CheckBuffer } from '../health/repository';

interface Bucket {
  service: string;
  slot: number;
  total: number;
  healthy: number;
}

/** A computed window: per service, [bucket, total, healthy]. */
interface Saved {
  at: number;
  until: number;
  rows: Record<string, [number, number, number][]>;
}

export const HISTORY_CACHE = 'cache:uptime:';

// A window reads up to 2,880 rows per service, so its result is kept as one settings row that every
// isolate shares. The 24-hour one is dropped whenever the cron moves its buffer into check_slots;
// the hour is only a fallback. Longer windows have wide bars and may lag.
const MAX_AGE = { 1: 3600, 7: 3600, 30: 14400 } as const;

export async function uptimeHistory(db: D1Database, days: 1 | 7 | 30) {
  const now = Math.floor(Date.now() / 1000);
  const width = days === 1 ? 900 : days === 7 ? 7200 : 28800;
  const slots = days * 86400 / width;
  const key = HISTORY_CACHE + days;
  // Whole quarter-hours, so the newest bar covers the current one.
  let until = (Math.floor(now / SLOT) + 1) * SLOT;

  // One statement, so the saved window and the buffer belong together.
  const { results } = await db.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind(key, BUFFER_KEY).all<{ key: string; value: string }>();
  const stored = new Map(results.map((r) => [r.key, r.value]));
  let buffer = parse<CheckBuffer>(stored.get(BUFFER_KEY)) ?? {};
  const saved = parse<Saved>(stored.get(key));

  let rows: Bucket[];
  if (saved && now - saved.at < MAX_AGE[days]) {
    // A 24-hour bar is one quarter-hour wide, so an older window only has to move along.
    const shift = days === 1 ? (until - saved.until) / SLOT : 0;
    if (days !== 1) until = saved.until;
    rows = Object.entries(saved.rows).flatMap(([service, list]) => list
      .filter(([slot]) => slot >= shift).map(([slot, total, healthy]) => ({ service, slot: slot - shift, total, healthy })));
  } else {
    const from = until - days * 86400;
    // service_id IN (...) keeps the scan inside each service's key range. A batch is one transaction.
    const [pending, history] = await db.batch<any>([
      db.prepare('SELECT value FROM settings WHERE key = ?').bind(BUFFER_KEY),
      db.prepare(`
        SELECT service_id AS service, CAST((slot * ${SLOT} - ?) / ? AS INTEGER) AS slot,
               SUM(total) AS total, SUM(healthy) AS healthy
        FROM check_slots WHERE service_id IN (SELECT id FROM services) AND slot >= ? AND slot < ?
        GROUP BY service_id, 2 ORDER BY service_id, 2
      `).bind(from, width, from / SLOT, until / SLOT),
    ]);
    const raw: string | undefined = pending.results[0]?.value;
    buffer = parse<CheckBuffer>(raw) ?? {};
    rows = history.results as Bucket[];
    const next: Saved = { at: now, until, rows: {} };
    for (const r of rows) (next.rows[r.service] ??= []).push([r.slot, r.total, r.healthy]);
    const json = JSON.stringify(next);
    // Not saved if the buffer moved on meanwhile (the window would miss those checks) or past D1's 2 MB row limit.
    if (json.length < 1_500_000) {
      await db.prepare(`INSERT INTO settings (key, value) SELECT ?, ?
        WHERE COALESCE((SELECT value FROM settings WHERE key = '${BUFFER_KEY}'), '{}') = ?
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(key, json, raw ?? '{}').run()
        .catch((err) => console.error('[History] Could not save the window:', err));
    }
  }
  const from = until - days * 86400;
  return { from, width, slots, rows: withBuffer(rows, buffer, from, until, width) };
}

/** Forgets every saved window, for actions that change past checks. */
export const forgetHistory = (db: D1Database) => db.prepare(`DELETE FROM settings WHERE key GLOB '${HISTORY_CACHE}*'`);

function parse<T>(raw?: string): T | undefined {
  try { return raw ? JSON.parse(raw) as T : undefined; } catch { return undefined; }
}

/** Adds checks still in the cron's buffer, so bars are never behind the live status. */
function withBuffer(rows: Bucket[], buffer: CheckBuffer, from: number, until: number, width: number): Bucket[] {
  const out = new Map(rows.map((r) => [`${r.service}|${r.slot}`, r]));
  for (const [key, c] of Object.entries(buffer)) {
    const at = key.lastIndexOf('|');
    const service = key.slice(0, at), time = Number(key.slice(at + 1)) * SLOT;
    if (time < from || time >= until) continue;
    const slot = Math.floor((time - from) / width);
    const row = out.get(`${service}|${slot}`) ?? { service, slot, total: 0, healthy: 0 };
    row.total += c[0]; row.healthy += c[1];
    out.set(`${service}|${slot}`, row);
  }
  return [...out.values()].sort((a, b) => a.service < b.service ? -1 : a.service > b.service ? 1 : a.slot - b.slot);
}
