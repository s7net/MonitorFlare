// Raw key/value access to the settings table. New features store their state here instead of new
// tables or columns, because in-app updates replace the code but never run database migrations.

export async function getSetting(db: D1Database, key: string): Promise<string | undefined> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
}

export async function getJson<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const raw = await getSetting(db, key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function setJson(db: D1Database, key: string, value: unknown): Promise<void> {
  await setSetting(db, key, JSON.stringify(value));
}

/** True at most once per interval: for cron jobs that should run hourly or daily, not every minute. */
export async function claimPeriodic(db: D1Database, key: string, intervalMs: number): Promise<boolean> {
  const last = Number((await getSetting(db, key)) || 0);
  if (Date.now() - last < intervalMs) return false;
  await setSetting(db, key, String(Date.now()));
  return true;
}
