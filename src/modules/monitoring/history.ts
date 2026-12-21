interface Bucket {
  service: string;
  slot: number;
  total: number;
  healthy: number;
}

// At most three rolling windows per Worker isolate, shared by public visitors.
const cache = new Map<number, { until: number; result: Promise<Bucket[]> }>();

export async function uptimeHistory(db: D1Database, days: 1 | 7 | 30) {
  const now = Math.floor(Date.now() / 1000);
  const width = days === 1 ? 1800 : days === 7 ? 10800 : 43200;
  const slots = days * 86400 / width;
  let entry = cache.get(days);
  if (!entry || now >= entry.until + 59) {
    const until = now + 1;
    const from = until - days * 86400;
    const result = db.prepare(`
      SELECT service_id AS service, CAST((timestamp - ?) / ? AS INTEGER) AS slot,
             COUNT(*) AS total, SUM(status = 'healthy') AS healthy
      FROM health_checks WHERE timestamp >= ? AND timestamp < ?
      GROUP BY service_id, slot ORDER BY service_id, slot
    `).bind(from, width, from, until).all<Bucket>().then(r => r.results);
    entry = { until, result };
    cache.set(days, entry);
    result.catch(() => { if (cache.get(days) === entry) cache.delete(days); });
  }
  return { from: entry.until - days * 86400, width, slots, rows: await entry.result };
}
