// Failed sign-ins are counted in D1, so every Worker isolate sees the same count.
const LIMIT = 5;
const WINDOW = 15 * 60_000;

/** One IPv6 customer gets a whole /64, so it counts as one address. */
export function addressKey(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

const keyOf = (ip: string) => 'login-fail:' + addressKey(ip);

/**
 * Counts this attempt before the password is checked, so parallel guesses cannot slip past the limit.
 * Returns false when the address is blocked; a blocked address causes no further writes.
 */
export async function takeAttempt(db: D1Database, ip: string): Promise<boolean> {
  const now = Date.now();
  const key = keyOf(ip);
  const used = await db.prepare("SELECT json_extract(value, '$.n') AS n FROM settings WHERE key = ? AND json_extract(value, '$.until') > ?")
    .bind(key, now).first<{ n: number }>();
  if (used && used.n >= LIMIT) return false;
  const [, counted] = await db.batch<{ n: number }>([
    db.prepare("DELETE FROM settings WHERE key GLOB 'login-fail:*' AND json_extract(value, '$.until') <= ?").bind(now),
    db.prepare(`INSERT INTO settings (key, value) VALUES (?, json_object('n', 1, 'until', ?))
      ON CONFLICT(key) DO UPDATE SET value = json_set(value, '$.n', json_extract(value, '$.n') + 1)
      RETURNING json_extract(value, '$.n') AS n`).bind(key, now + WINDOW),
  ]);
  return counted.results[0].n <= LIMIT;
}

/** The password was right and a second step follows: that attempt was not a failure. */
export async function returnAttempt(db: D1Database, ip: string): Promise<void> {
  await db.prepare("UPDATE settings SET value = json_set(value, '$.n', json_extract(value, '$.n') - 1) WHERE key = ?").bind(keyOf(ip)).run();
}

export async function clearAttempts(db: D1Database, ip: string): Promise<void> {
  await db.prepare('DELETE FROM settings WHERE key = ?').bind(keyOf(ip)).run();
}
