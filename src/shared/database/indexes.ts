// In-app updates never run migrations, so the Worker creates its own indexes. Without them every
// health_checks query scans the whole table, which exhausts D1's free 5M rows/day as history grows.
const STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS idx_health_checks_service_time ON health_checks(service_id, timestamp)',
  'CREATE INDEX IF NOT EXISTS idx_health_checks_time ON health_checks(timestamp, service_id, status)',
];

let ready: Promise<void> | undefined;

/** Runs once per isolate; a failure is retried on the next request. */
export function ensureIndexes(db: D1Database): Promise<void> {
  ready ??= db.batch(STATEMENTS.map((sql) => db.prepare(sql))).then(
    () => undefined,
    (err) => {
      ready = undefined;
      console.error('[DB] Could not create indexes:', err);
    },
  );
  return ready;
}
