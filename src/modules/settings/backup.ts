import { BACKUP_TABLES, BACKUP_VERSION, type BackupCursor, type BackupTable, type TableRows } from '@/shared/backup';
import { STAGES } from '../incidents/updates';

// How the owner signs in stays with the installation: it is not in the file, and an older file that has it does not change it.
const SIGN_IN = ['admin_username', 'admin_password_hash', 'totp_enabled', 'totp_secret', 'admin_panel_path', 'session_secret', 'passkey:*'];
// Worked out again by themselves, or only true for the moment they were written.
const PASSING = ['second-step:*', 'login-fail:*', 'cache:*', 'check_buffer', 'last_backup_at', 'backup_*'];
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

/** A page of a history table as ready JSON text. The database writes it, which takes the Worker a third of the time rows do. */
async function historyPage(db: D1Database, table: BackupTable, columns: string[], after?: unknown[]): Promise<{ text: string; next: unknown[] | null }> {
  const { key, page } = BACKUP_TABLES[table];
  const row = await db.prepare(`SELECT json_group_array(json_array(${columns.join(', ')})) AS text, json_group_array(json_array(${key.join(', ')})) FILTER (WHERE row_no = ${page}) AS last
    FROM (SELECT *, row_number() OVER () AS row_no FROM (SELECT * FROM ${table} ${after ? `WHERE (${key.join(', ')}) > (${key.map(() => '?').join(', ')})` : ''} ORDER BY ${key.join(', ')} LIMIT ${page}))`)
    .bind(...(after ?? [])).first<{ text: string; last: string }>();
  return { text: row!.text.slice(1, -1), next: JSON.parse(row!.last)[0] ?? null };
}

/** How much one file and one run may take. Telegram gives a bot back at most 20 MB, and a Persian letter is two bytes; the free plan allows about 10 ms of work and 50 queries. */
export const backupLimits = (paid: boolean) => (paid ? { size: 9_000_000, pages: 500 } : { size: 2_000_000, pages: 8 });

/** The next file of a backup, as text. The first has everything but the history, then as much of that as fits; `next` asks for the rest. */
export async function backupPart(db: D1Database, from: BackupCursor | null, history: boolean, { size, pages } = backupLimits(false)) {
  const at = from?.at ?? new Date().toISOString(), part = from?.part ?? 1;
  const all = Object.keys(BACKUP_TABLES) as BackupTable[];
  const names = from ? all.slice(all.indexOf(from.table)) : all.filter((n) => history || !BACKUP_TABLES[n].history);
  const columnsOf: Partial<Record<string, string[]>> = {};
  if (history) {
    const { results } = await db.prepare(`SELECT m.name AS name, json_group_array(c.name) AS columns FROM sqlite_master m, pragma_table_info(m.name) c
      WHERE m.name IN (${all.filter((n) => BACKUP_TABLES[n].history).map((n) => `'${n}'`).join(', ')}) GROUP BY m.name`).all<{ name: string; columns: string }>();
    for (const r of results) columnsOf[r.name] = JSON.parse(r.columns);
  }
  const tables: string[] = [];
  let next: BackupCursor | null = null;
  for (const name of names) {
    const past = BACKUP_TABLES[name].history;
    let after = from?.table === name ? from.after : undefined;
    let columns = columnsOf[name];
    const texts: string[] = [];
    do {
      if (past && (size <= 0 || pages-- <= 0)) { next = { at, part: part + 1, table: name, after }; break; }
      let text: string, following: unknown[] | null;
      if (past) ({ text, next: following } = await historyPage(db, name, columns!, after));
      else {
        const page = await readTable(db, name, after);
        columns = page.columns;
        text = JSON.stringify(page.rows).slice(1, -1);
        following = page.next;
      }
      if (text) texts.push(text);
      size -= text.length;
      after = following ?? undefined;
    } while (after);
    if (texts.length || !next) tables.push(`"${name}":{"columns":${JSON.stringify(columns)},"rows":[${texts.join(',\n')}]}`);
    if (next) break;
  }
  return { at, part, next, json: `{"version":"${BACKUP_VERSION}","exportedAt":"${at}","history":${history},"part":${part},"last":${!next},"tables":{\n${tables.join(',\n')}\n}}` };
}

/** A cursor that came from outside, or undefined when it is not one. */
export function readCursor(value: any): BackupCursor | undefined {
  const { at, part, table, after } = value ?? {};
  if (typeof at !== 'string' || isNaN(Date.parse(at)) || !Number.isInteger(part) || part < 2) return undefined;
  if (!Object.hasOwn(BACKUP_TABLES, table) || !BACKUP_TABLES[table as BackupTable].history) return undefined;
  if (after !== undefined && !(Array.isArray(after) && after.length === BACKUP_TABLES[table as BackupTable].key.length)) return undefined;
  return { at: new Date(at).toISOString(), part, table, after };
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

/** Rows as the JSON text they have in the file, without the brackets around them. */
interface TableText { columns: string[]; texts: string[] }

/** The tables of a file. Ours have a page of rows on each line, which goes to the database as it is: parsing it is too much work for the free plan. */
export function readBackupText(text: string): Partial<Record<string, TableRows | TableText>> {
  const start = text.indexOf('"tables":{\n');
  const tables: Record<string, TableText> = {};
  let open: TableText | undefined;
  for (let line of start < 0 ? [] : text.slice(start + 11).split('\n')) {
    if (line === '}}') return tables;
    const head = /^"(\w+)":\{"columns":(\[[^\]]*\]),"rows":\[/.exec(line);
    if (head) { open = tables[head[1]] = { columns: JSON.parse(head[2]), texts: [] }; line = line.slice(head[0].length); }
    if (!open) break;
    // A row ends with ], so only the end of a table has ]}.
    const end = /\]\},?$/.exec(line);
    const rows = line.slice(0, end ? end.index : line.endsWith(',') ? -1 : undefined);
    if (rows) open.texts.push(rows);
    if (end) open = undefined;
  }
  const data = JSON.parse(text);
  if (!data?.tables || typeof data.tables !== 'object') throw new Error('Invalid backup file structure');
  return data.tables;
}

// D1 takes at most 2 MB in one value; a letter is up to three bytes.
const VALUE = 600_000;
function inPieces(rows: unknown[][]): string[] {
  const pieces: string[] = [];
  let part: string[] = [], size = 0;
  const flush = () => { if (part.length) pieces.push(part.join(',')); part = []; size = 0; };
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (size + text.length > VALUE) flush();
    part.push(text);
    size += text.length;
  }
  flush();
  return pieces;
}

/** Writes rows of a backup; one with the same key is replaced and the others stay. Can be given a file in parts. */
export async function restoreTables(db: D1Database, tables: Partial<Record<string, TableRows | TableText>>): Promise<void> {
  let statements: D1PreparedStatement[] = [], size = 0, written = false;
  for (const name of Object.keys(BACKUP_TABLES) as BackupTable[]) {
    const data = tables[name];
    if (!data || !('texts' in data ? data.texts : data.rows)?.length) continue;
    if (!Array.isArray(data.columns) || (!('texts' in data) && (!Array.isArray(data.rows) || !data.rows.every(Array.isArray)))) throw new Error('Invalid backup file structure');
    const pieces = 'texts' in data ? data.texts.flatMap((t) => (t.length > VALUE ? inPieces(JSON.parse(`[${t}]`)) : t)) : inPieces(data.rows);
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
    for (const piece of pieces) {
      // A large file is written in turns, each by itself; doing one again changes nothing.
      if (size + piece.length > 3_000_000) { await db.batch(statements); statements = []; size = 0; }
      statements.push(db.prepare(sql).bind(`[${piece}]`));
      size += piece.length;
      written = true;
    }
  }
  if (!written) return;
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
