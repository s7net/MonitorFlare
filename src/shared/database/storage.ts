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

// Servers that run monitorflare-node. The hour in progress is in `points`, and each finished hour becomes one row.
const NODES = `CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, token_hash TEXT NOT NULL, pull_key TEXT,
  port INTEGER NOT NULL, address TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', every INTEGER NOT NULL, limits TEXT NOT NULL,
  info TEXT NOT NULL DEFAULT '{}', hot TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL DEFAULT 'new', fails INTEGER NOT NULL DEFAULT 0,
  seen_at INTEGER NOT NULL DEFAULT 0, asked_at INTEGER NOT NULL DEFAULT 0, points TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL) WITHOUT ROWID`;
const NODE_HOURS = `CREATE TABLE IF NOT EXISTS node_hours (
  node_id TEXT NOT NULL, hour INTEGER NOT NULL, points TEXT NOT NULL,
  PRIMARY KEY (node_id, hour)) WITHOUT ROWID`;

// The same hours in stretches of ten minutes, for the long charts. Single minutes are kept for two days only.
const NODE_LONG = `CREATE TABLE IF NOT EXISTS node_long (
  node_id TEXT NOT NULL, hour INTEGER NOT NULL, points TEXT NOT NULL,
  PRIMARY KEY (node_id, hour)) WITHOUT ROWID`;

// Only while someone has a server's page open: until when it is watched, how often, and its newest reading.
const NODE_WATCH = `CREATE TABLE IF NOT EXISTS node_watch (
  node_id TEXT PRIMARY KEY, until INTEGER NOT NULL, every INTEGER NOT NULL, at INTEGER NOT NULL DEFAULT 0, report TEXT) WITHOUT ROWID`;

// The newest check results of each agent, see nodes/agents.ts.
const NODE_VOTES = `CREATE TABLE IF NOT EXISTS node_votes (
  node_id TEXT PRIMARY KEY, at INTEGER NOT NULL, votes TEXT NOT NULL) WITHOUT ROWID`;

// The Telegram message that told about an outage still going on, so the recovery can answer it. Deleted with the recovery.
const ALERT_MESSAGES = `CREATE TABLE IF NOT EXISTS alert_messages (
  service_id TEXT NOT NULL, chat_id TEXT NOT NULL, message_id INTEGER NOT NULL,
  PRIMARY KEY (service_id, chat_id)) WITHOUT ROWID`;

const TABLES = {
  check_slots: SLOTS, check_failures: FAILURES, incident_updates: UPDATES, incident_services: AFFECTED, push_subscribers: PUSH,
  nodes: NODES, node_hours: NODE_HOURS, node_long: NODE_LONG, node_watch: NODE_WATCH, node_votes: NODE_VOTES,
  alert_messages: ALERT_MESSAGES,
};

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
  const names = ['health_checks', ...Object.keys(TABLES)];
  const { results } = await db.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join(', ')})`,
  ).bind(...names).all<{ name: string }>();
  const has = new Set(results.map((r) => r.name));
  if (Object.keys(TABLES).every((name) => has.has(name)) && !has.has('health_checks')) return;
  // A batch is one transaction: if another isolate migrated first, this one rolls back and retries.
  await db.batch([...Object.values(TABLES), ...(has.has('health_checks') ? MIGRATE : [])].map((sql) => db.prepare(sql)));
}

/** Runs once per isolate; a failure is retried on the next request. */
export function ensureStorage(db: D1Database): Promise<void> {
  ready ??= prepare(db).catch((err) => {
    ready = undefined;
    console.error('[DB] Could not prepare check storage:', err);
  });
  return ready;
}
