import { SLOT } from '../health/repository';
import { getJson } from '@/shared/kv';

interface Bucket {
  service: string;
  slot: number;
  total: number;
  healthy: number;
}

// Bars change once per quarter-hour at most, so each window is read at most this often per isolate.
const TTL = { 1: 300, 7: 3600, 30: 14400 } as const;
const cache = new Map<number, { until: number; result: Promise<Bucket[]> }>();

export async function uptimeHistory(db: D1Database, days: 1 | 7 | 30) {
  const now = Math.floor(Date.now() / 1000);
  const width = days === 1 ? 900 : days === 7 ? 7200 : 28800;
  const slots = days * 86400 / width;
  let entry = cache.get(days);
  if (!entry || now >= entry.until + TTL[days]) {
    // Whole quarter-hours, so the newest bar covers the current one.
    const until = (Math.floor(now / SLOT) + 1) * SLOT;
    const from = until - days * 86400;
    // service_id IN (...) keeps the scan inside each service's key range.
    const result = db.prepare(`
      SELECT service_id AS service, CAST((slot * ${SLOT} - ?) / ? AS INTEGER) AS slot,
             SUM(total) AS total, SUM(healthy) AS healthy
      FROM check_slots WHERE service_id IN (SELECT id FROM services) AND slot >= ? AND slot < ?
      GROUP BY service_id, 2 ORDER BY service_id, 2
    `).bind(from, width, from / SLOT, until / SLOT).all<Bucket>().then(r => r.results);
    entry = { until: now, result };
    cache.set(days, entry);
    result.catch(() => { if (cache.get(days) === entry) cache.delete(days); });
  }
  const until = (Math.floor(entry.until / SLOT) + 1) * SLOT;
  const from = until - days * 86400;
  return { from, width, slots, rows: withBuffer(await entry.result, await getJson<Record<string, number[]>>(db, 'check_buffer', {}), from, until, width) };
}

/** Adds checks still in the cron's buffer, so bars are never behind the live status. */
function withBuffer(rows: Bucket[], buffer: Record<string, number[]>, from: number, until: number, width: number): Bucket[] {
  const keys = Object.keys(buffer);
  if (!keys.length) return rows;
  const out = new Map(rows.map((r) => [`${r.service}|${r.slot}`, { ...r }]));
  for (const key of keys) {
    const at = key.lastIndexOf('|');
    const service = key.slice(0, at), time = Number(key.slice(at + 1)) * SLOT;
    if (time < from || time >= until) continue;
    const slot = Math.floor((time - from) / width), c = buffer[key];
    const row = out.get(`${service}|${slot}`) ?? { service, slot, total: 0, healthy: 0 };
    row.total += c[0]; row.healthy += c[1];
    out.set(`${service}|${slot}`, row);
  }
  return [...out.values()].sort((a, b) => a.service < b.service ? -1 : a.service > b.service ? 1 : a.slot - b.slot);
}
