// Check history is kept as one row per service per 15 minutes instead of one row per check, so a
// minute-by-minute cron stays inside D1's free 100k rows written and 5M rows read per day.
// In-app updates never run migrations, so the Worker creates these tables itself.
const SLOTS = `CREATE TABLE IF NOT EXISTS check_slots (
  service_id TEXT NOT NULL, slot INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0, healthy INTEGER NOT NULL DEFAULT 0, down INTEGER NOT NULL DEFAULT 0,
  rt_sum INTEGER NOT NULL DEFAULT 0, rt_count INTEGER NOT NULL DEFAULT 0,
  last_status TEXT, last_rt INTEGER, last_at INTEGER,
  PRIMARY KEY (service_id, slot)) WITHOUT ROWID`;
const FAILURES = `CREATE TABLE IF NOT EXISTS check_failures (
  service_id TEXT NOT NULL, timestamp INTEGER NOT NULL, id TEXT NOT NULL,
  response_time INTEGER NOT NULL, status_code INTEGER, error TEXT, region TEXT,
  PRIMARY KEY (service_id, timestamp, id)) WITHOUT ROWID`;

// Status updates of an incident, oldest first; the newest one is its current status.
// created_at is in milliseconds so updates posted in the same second keep their order.
const UPDATES = `CREATE TABLE IF NOT EXISTS incident_updates (
  incident_id TEXT NOT NULL, created_at INTEGER NOT NULL, id TEXT NOT NULL,
  status TEXT NOT NULL, message TEXT NOT NULL,
  PRIMARY KEY (incident_id, created_at, id)) WITHOUT ROWID`;

// Services an incident affects, shown on its card and page.
const AFFECTED = `CREATE TABLE IF NOT EXISTS incident_services (
  incident_id TEXT NOT NULL, service_id TEXT NOT NULL,
  PRIMARY KEY (incident_id, service_id)) WITHOUT ROWID`;

// Visitors' browsers subscribed to announcement pushes from the status page.
const PUSH = `CREATE TABLE IF NOT EXISTS push_subscribers (
  endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL)`;

// One-time move of the old per-check table; DROP avoids paying a written row per deleted check.
const MIGRATE = [
  `INSERT OR IGNORE INTO check_slots (service_id, slot, total, healthy, down, rt_sum, rt_count, last_at)
   SELECT service_id, timestamp / 900, COUNT(*), SUM(status = 'healthy'),
          COUNT(DISTINCT CASE WHEN status = 'unhealthy' THEN timestamp / 60 END),
          SUM(CASE WHEN status = 'healthy' THEN response_time ELSE 0 END), SUM(status = 'healthy'), MAX(timestamp)
   FROM health_checks GROUP BY service_id, timestamp / 900`,
  `UPDATE check_slots SET
     last_status = (SELECT status FROM health_checks h WHERE h.service_id = check_slots.service_id ORDER BY timestamp DESC LIMIT 1),
     last_rt = (SELECT response_time FROM health_checks h WHERE h.service_id = check_slots.service_id ORDER BY timestamp DESC LIMIT 1)
   WHERE slot = (SELECT MAX(slot) FROM check_slots c WHERE c.service_id = check_slots.service_id)`,
  `INSERT OR IGNORE INTO check_failures (service_id, timestamp, id, response_time, status_code, error, region)
   SELECT service_id, timestamp, id, response_time, status_code, error, region FROM health_checks WHERE status = 'unhealthy'`,
  'DROP TABLE health_checks',
];

let ready: Promise<void> | undefined;

async function prepare(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('health_checks', 'check_slots', 'check_failures', 'incident_updates', 'incident_services', 'push_subscribers')`,
  ).all<{ name: string }>();
  const has = new Set(results.map((r) => r.name));
  if (has.has('check_slots') && has.has('check_failures') && has.has('incident_updates') && has.has('incident_services') && has.has('push_subscribers') && !has.has('health_checks')) return;
  // A batch is one transaction: if another isolate migrated first, this one rolls back and retries.
  await db.batch([SLOTS, FAILURES, UPDATES, AFFECTED, PUSH, ...(has.has('health_checks') ? MIGRATE : [])].map((sql) => db.prepare(sql)));
}

/** Runs once per isolate; a failure is retried on the next request. */
export function ensureStorage(db: D1Database): Promise<void> {
  ready ??= prepare(db).catch((err) => {
    ready = undefined;
    console.error('[DB] Could not prepare check storage:', err);
  });
  return ready;
}
