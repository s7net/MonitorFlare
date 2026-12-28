import { BACKUP_TABLES, BACKUP_VERSION, type BackupTable, type TableRows } from '@/shared/backup';
import { STAGES } from '../incidents/updates';

// How the owner signs in stays with the installation: it is not in the file, and an older file that has it does not change it.
const SIGN_IN = ['admin_username', 'admin_password_hash', 'totp_enabled', 'totp_secret', 'admin_panel_path', 'session_secret', 'passkey:*'];
// Worked out again by themselves, or only true for the moment they were written.
const PASSING = ['second-step:*', 'login-fail:*', 'cache:*', 'check_buffer', 'last_backup_at'];
const kept = (key: string) => [...SIGN_IN, ...PASSING].map((name) => `${key} NOT GLOB '${name}'`).join(' AND ');

/** The next page of a table after the row with key `after`; `next` is the key to go on from. */
export async function readTable(db: D1Database, table: BackupTable, after?: unknown[]): Promise<TableRows & { next: unknown[] | null }> {
  const { key, page } = BACKUP_TABLES[table];
  const where = [table === 'settings' && kept('key'), after && `(${key.join(', ')}) > (${key.map(() => '?').join(', ')})`].filter(Boolean);
  const [columns, ...rows] = await db.prepare(`SELECT * FROM ${table} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${key.join(', ')} LIMIT ${page}`)
    .bind(...(after ?? [])).raw({ columnNames: true }) as [string[], ...unknown[][]];
  const last = rows.length === page ? rows[page - 1] : undefined;
  return { columns: columns ?? [], rows, next: last ? key.map((k) => last[columns.indexOf(k)]) : null };
}

// Telegram takes files up to 50 MB from a bot.
const LARGEST = 45_000_000;

/** The whole file as text. History that does not fit is left out, and `history` says so. */
export async function backupFile(db: D1Database, history: boolean): Promise<{ json: string; history: boolean }> {
  const read = async (names: BackupTable[], room: number) => {
    const parts: string[] = [];
    for (const name of names) {
      let columns: string[] = [], after: unknown[] | undefined;
      const pages: string[] = [];
      do {
        const page = await readTable(db, name, after);
        columns = page.columns;
        if (page.rows.length) pages.push(JSON.stringify(page.rows).slice(1, -1));
        room -= pages.at(-1)?.length ?? 0;
        if (room < 0) return undefined;
        after = page.next ?? undefined;
      } while (after);
      parts.push(`"${name}":{"columns":${JSON.stringify(columns)},"rows":[${pages.join(',\n')}]}`);
    }
    return parts;
  };
  const names = Object.keys(BACKUP_TABLES) as BackupTable[];
  const core = (await read(names.filter((n) => !BACKUP_TABLES[n].history), Infinity))!;
  const past = history ? await read(names.filter((n) => BACKUP_TABLES[n].history), LARGEST - core.join().length) : undefined;
  return {
    json: `{"version":"${BACKUP_VERSION}","exportedAt":"${new Date().toISOString()}","history":${!!past},"tables":{\n${[...core, ...(past ?? [])].join(',\n')}\n}}`,
    history: !!past,
  };
}

// What a service or server is doing now is not taken from the file: an old state would send a false alert.
const LIVE: Partial<Record<BackupTable, Record<string, (value: string, now: (column: string) => string) => string>>> = {
  services: {
    last_status: (value, now) => `CASE WHEN ${value} = 'paused' THEN 'paused' ELSE NULLIF(${now('last_status')}, 'paused') END`,
    last_checked_at: (_, now) => `COALESCE(${now('last_checked_at')}, unixepoch())`,
    consecutive_fails: (_, now) => `COALESCE(${now('consecutive_fails')}, 0)`,
  },
  nodes: {
    state: (_, now) => `COALESCE(${now('state')}, 'new')`,
    seen_at: (_, now) => `COALESCE(${now('seen_at')}, 0)`,
    asked_at: (_, now) => `COALESCE(${now('asked_at')}, 0)`,
    fails: (_, now) => `COALESCE(${now('fails')}, 0)`,
    hot: (_, now) => `COALESCE(${now('hot')}, '[]')`,
    points: (value, now) => `COALESCE(${now('points')}, ${value})`,
  },
};

/** Writes rows of a backup; one with the same key is replaced and the others stay. Can be given a file in parts. */
export async function restoreTables(db: D1Database, tables: Partial<Record<string, TableRows>>): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  for (const name of Object.keys(BACKUP_TABLES) as BackupTable[]) {
    const data = tables[name];
    if (!data?.rows?.length) continue;
    if (!Array.isArray(data.columns) || !Array.isArray(data.rows) || !data.rows.every(Array.isArray)) throw new Error('Invalid backup file structure');
    // Only columns this database has, so the names below never come from the file.
    const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all<{ name: string }>();
    const columns = results.map((r) => r.name).filter((c) => data.columns.includes(c));
    const value = (c: string) => `j.value->>'$[${data.columns.indexOf(c)}]'`;
    const { key } = BACKUP_TABLES[name];
    if (!key.every((k) => columns.includes(k))) throw new Error('Invalid backup file structure');
    const now = (c: string) => `(SELECT ${c} FROM ${name} WHERE id = ${value('id')})`;
    // REPLACE also fills a missing value with the column's default.
    const sql = `INSERT OR REPLACE INTO ${name} (${columns.join(', ')}) SELECT ${columns.map((c) => LIVE[name]?.[c]?.(value(c), now) ?? value(c)).join(', ')}
      FROM json_each(?) j ${name === 'settings' ? 'WHERE ' + kept(value('key')) : ''}`;
    // D1 takes at most 2 MB in one value; a letter is up to three bytes.
    let part: string[] = [], size = 0;
    const flush = () => { if (part.length) statements.push(db.prepare(sql).bind(`[${part.join(',')}]`)); part = []; size = 0; };
    for (const row of data.rows) {
      const text = JSON.stringify(row);
      if (size + text.length > 600_000) flush();
      part.push(text);
      size += text.length;
    }
    flush();
  }
  if (!statements.length) return;
  await db.batch([...statements, db.prepare("DELETE FROM settings WHERE key GLOB 'cache:*'")]);
}

const seconds = (v: any) => { const at = Date.parse(v); return isNaN(at) ? null : Math.floor(at / 1000); };
const json = (v: any) => (v == null || v === '' ? null : typeof v === 'string' ? v : JSON.stringify(v));
const table = (rows: Record<string, unknown>[]): TableRows => {
  const columns = [...new Set(rows.flatMap(Object.keys))];
  return { columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
};
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** Files from before version 4 held what the panel shows instead of the tables. Their settings are restored by the route. */
export function oldBackupTables(data: any): Partial<Record<BackupTable, TableRows>> {
  const id = (x: any): string => (typeof x.id === 'string' && x.id) || crypto.randomUUID();
  const incidents = list(data.incidents).map((x) => ({ ...x, id: id(x) }));
  return {
    services: table(list(data.services).map((s) => ({
      id: id(s), name: s.name, url: s.url, method: s.method, timeout: s.timeout, expected_status: s.expectedStatus, check_type: s.checkType,
      globalping_type: s.globalpingType, check_regions: json(s.checkRegions), show_url: Number(s.showUrl !== false), headers: json(s.headers),
      keyword: s.keyword, group_name: s.groupName, ssl_check: Number(!!s.sslCheck), heartbeat_token: s.heartbeatToken, heartbeat_interval: s.heartbeatInterval,
      max_retries: s.maxRetries, consecutive_fails: 0, last_checked_at: null, last_status: s.paused ? 'paused' : null, created_at: seconds(s.createdAt) ?? seconds(new Date()),
    }))),
    notifications: table(list(data.notifications).map((n) => ({
      id: id(n), type: n.type, enabled: Number(n.enabled !== false), config: JSON.stringify(n.config ?? {}), created_at: seconds(n.createdAt) ?? seconds(new Date()),
    }))),
    incidents: table(incidents.map((x) => ({
      id: x.id, title: x.title, message: x.message, severity: x.severity ?? 'warning', is_active: Number(x.isActive !== false),
      start_at: seconds(x.startAt) ?? seconds(new Date()), end_at: seconds(x.endAt), created_at: seconds(x.createdAt) ?? seconds(new Date()),
    }))),
    incident_updates: table(incidents.flatMap((x) => list(x.updates)
      .filter((u) => STAGES.includes(u.status) && typeof u.message === 'string' && !isNaN(Date.parse(u.createdAt)))
      .map((u) => ({ incident_id: x.id, created_at: Date.parse(u.createdAt), id: id(u), status: u.status, message: u.message })))),
    incident_services: table(incidents.flatMap((x) => list(x.affected).filter((a) => typeof a.id === 'string').map((a) => ({ incident_id: x.id, service_id: a.id })))),
  };
}
