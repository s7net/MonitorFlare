import { connect } from 'cloudflare:sockets';
import { ValidationError } from '@/shared/errors';
import { tcpTarget } from '@/shared/validation';
import { faDuration } from '../notifications/providers/telegram';
import { COL, COLUMNS, FIRST_COLUMNS, METRICS, average, isPercent, type Metric, type NodeInfo, type Point } from '@/shared/node-metrics';
import { AgentsService, parseVotes, type Votes } from './agents';
import type { NotificationService } from '../notifications/service';

const FA: Record<Metric, string> = { cpu: 'پردازنده', mem: 'حافظه', disk: 'دیسک' };

interface NodeRow {
  id: string; name: string; mode: 'push' | 'pull'; token_hash: string; pull_key: string | null;
  port: number; address: string; ip: string; every: number; limits: string; info: string; hot: string;
  state: 'new' | 'up' | 'down'; fails: number; seen_at: number; asked_at: number; points: string; created_at: number;
}

const DAY = 86400;
const KEEP_MINUTES_DAYS = 2;
const KEEP_DAYS = 30;
const REPORT_BYTES = 128 * 1024;
/** Failed questions in a row before a server that is asked counts as down. */
const FAILS = 3;
const ASK_MS = 8000;
/** This long after a page asked for the last time, nobody is looking any more. A page may skip one turn. */
const watched = (every: number) => every * 2 + 10;
/** How often and how many times a waiting server's request looks for a viewer: 90 seconds, within D1's 50 queries. */
const KNOCK_MS = 6000;
const KNOCKS = 15;
/** Seconds between two waiting requests for each server there is, so all of them together stay near 20,000 requests a day. */
const KNOCK_SHARE = 4;
const seconds = () => Math.floor(Date.now() / 1000);
const enc = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
const random = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const hash = async (text: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

async function hmac(key: Uint8Array<ArrayBuffer>, text: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}

const text = (value: unknown) => (typeof value === 'string' ? value : '').slice(0, 120);
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, Number.MAX_SAFE_INTEGER) : 0);
const lists = (value: unknown, max: number): unknown[][] => (Array.isArray(value) ? value : []).slice(0, max).filter(Array.isArray);

export interface Report { info: NodeInfo; hot: Metric[] | null; points: Point[]; votes?: Votes }

/** What a server sent, reduced to what is expected; undefined when it is not a report. */
export function parseReport(body: string, now = seconds()): Report | undefined {
  let raw: any;
  try { raw = JSON.parse(body); } catch { return; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.p) || typeof raw.now !== 'number' || !Number.isFinite(raw.now)) return;
  // A wrong clock on the server would put its numbers in another hour. Small differences are normal.
  const off = now - raw.now;
  const skew = Math.abs(off) > 90 ? Math.round(off / 60) : 0;
  const points: Point[] = [];
  for (const p of raw.p.slice(0, 200)) {
    if (!Array.isArray(p) || p.length < FIRST_COLUMNS || p.length > COLUMNS.length || !p.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return;
    const minute = Math.floor(p[0]) + skew;
    const last = points.at(-1)?.[0] ?? 0;
    if (minute <= last || minute > now / 60 + 2 || minute < now / 60 - 180) continue;
    points.push([minute, ...p.slice(1).map((n, i) => (isPercent(i + 1) ? Math.min(n, 100) : count(n)))]);
  }
  return {
    info: {
      v: text(raw.v), host: text(raw.host), os: text(raw.os), kernel: text(raw.kernel), cpu: text(raw.cpu), arch: text(raw.arch),
      cores: count(raw.cores), up: count(raw.up), mem: count(raw.mem), swap: count(raw.swap), skew,
      disks: lists(raw.disks, 12).map((d) => [text(d[0]), count(d[1]), count(d[2]), count(d[3]), text(d[4])]),
      busy: (Array.isArray(raw.busy) ? raw.busy : []).slice(0, 256).map(count),
      top: lists(raw.top, 20).map((d) => [text(d[0]), count(d[1]), count(d[2]), count(d[3]), count(d[4])]),
      units: lists(raw.units, 24).map((d) => [text(d[0]), count(d[1]), count(d[2])]),
      io: lists(raw.io, 16).map((d) => [text(d[0]), count(d[1]), count(d[2]), count(d[3]), count(d[4]), count(d[5]), count(d[6])]),
      cards: lists(raw.cards, 16).map((d) => [text(d[0]), count(d[1]), count(d[2]), count(d[3]), count(d[4]), count(d[5]), count(d[6]), count(d[7]), count(d[8]), count(d[9])]),
      ports: lists(raw.ports, 100).map((d) => [count(d[0]), count(d[1])]),
      restart: raw.restart === true,
    },
    hot: Array.isArray(raw.hot) ? METRICS.filter((m) => raw.hot.includes(m)) : null,
    points,
    votes: parseVotes(raw.checks),
  };
}

/** Seconds of silence after which a server that sends counts as down: two missed reports and a minute. */
export const silence = (every: number) => (every * 2 + 1) * 60;

export type NodeState = Pick<NodeRow, 'mode' | 'state' | 'seen_at' | 'every' | 'hot'>;

/** For a service that follows a server; null while the server was never heard of, which is no outage. */
export function nodeHealth(n: NodeState | undefined, limits: boolean, now = seconds()): { healthy: boolean; error?: string } | null {
  if (!n) return { healthy: false, error: 'The server was removed from the panel' };
  if (n.state === 'new') return null;
  if (n.state === 'down' || (n.mode === 'push' && now - n.seen_at > silence(n.every))) return { healthy: false, error: 'No data from the server' };
  const hot: Metric[] = limits ? JSON.parse(n.hot) : [];
  return hot.length ? { healthy: false, error: `Over the limit: ${hot.map((m) => ({ cpu: 'CPU', mem: 'memory', disk: 'disk' })[m]).join(', ')}` } : { healthy: true };
}

function clean(input: unknown) {
  const raw = (input ?? {}) as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : '';
  if (!name) throw new ValidationError('Enter a name for the server');
  const mode = raw.mode ?? 'push';
  if (mode !== 'push' && mode !== 'pull') throw new ValidationError('Choose how the numbers are read');
  const every = raw.every ?? 5;
  if (every !== 1 && every !== 5) throw new ValidationError('The interval must be 1 or 5 minutes');
  const port = raw.port ?? 9797;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) throw new ValidationError('The port must be between 1024 and 65535');
  const limits = raw.limits ?? [90, 90, 90];
  if (!Array.isArray(limits) || limits.length !== 3 || !limits.every((l) => typeof l === 'number' && l >= 0 && l <= 100)) throw new ValidationError('Limits must be between 0 and 100');
  const address = typeof raw.address === 'string' ? raw.address.trim().slice(0, 255) : '';
  if (address) tcpTarget(`${address.includes(':') && !address.startsWith('[') ? `[${address}]` : address}:${port}`);
  return { name, mode, every, port, limits: JSON.stringify(limits), address };
}

export class NodesService {
  constructor(private db: D1Database, private notifications?: NotificationService, private baseUrl = '') {}

  private row(id: string) {
    return this.db.prepare('SELECT * FROM nodes WHERE id = ?').bind(id).first<NodeRow>();
  }

  // --- Panel ---

  async list() {
    const { results } = await this.db.prepare('SELECT * FROM nodes ORDER BY created_at, id').all<NodeRow>();
    return results.map((n) => this.view(n));
  }

  private view(n: NodeRow) {
    // Only the last minute is read: parsing the hour of every server would take the Worker's CPU time.
    const last: Point | null = n.points.length > 2 ? JSON.parse(n.points.slice(n.points.lastIndexOf('['), -1)) : null;
    return {
      id: n.id, name: n.name, mode: n.mode, every: n.every, port: n.port, address: n.address, ip: n.ip, limits: JSON.parse(n.limits), state: n.state,
      // Its numbers arrive, but nothing answers on the port.
      closed: n.mode === 'pull' && n.fails > 0, seenAt: n.seen_at, info: JSON.parse(n.info), hot: JSON.parse(n.hot), last,
    };
  }

  /** The stored hours are joined as text: parsing a week of them would use up the Worker's CPU time. */
  async history(id: string, hours: number): Promise<string | undefined> {
    const node = await this.row(id);
    if (!node) return;
    // An hour from before node_long existed is only in node_hours.
    const { results } = await this.db.prepare(hours <= 24 ? 'SELECT points FROM node_hours WHERE node_id = ?1 AND hour >= ?2 ORDER BY hour'
      : `SELECT hour, points FROM node_long WHERE node_id = ?1 AND hour >= ?2
         UNION ALL SELECT hour, points FROM node_hours WHERE node_id = ?1 AND hour >= ?2 AND hour NOT IN (SELECT hour FROM node_long WHERE node_id = ?1 AND hour >= ?2) ORDER BY hour`)
      .bind(id, Math.floor(seconds() / 3600) - hours).all<{ points: string }>();
    const inner = [...results.map((r) => r.points), node.points].map((p) => p.slice(1, -1)).filter(Boolean);
    return `{"node":${JSON.stringify(this.view(node))},"points":[${inner.join(',')}]}`;
  }

  async create(input: unknown) {
    const n = clean(input);
    const total = await this.db.prepare('SELECT count(*) AS n FROM nodes').first<number>('n');
    if ((total ?? 0) >= 100) throw new ValidationError('There can be up to 100 servers');
    const id = random(5), secret = random(24);
    await this.db.prepare('INSERT INTO nodes (id, name, mode, token_hash, port, address, every, limits, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, n.name, n.mode, await hash(secret), n.port, n.address, n.every, n.limits, seconds()).run();
    return { id, token: `${id}.${secret}` };
  }

  async update(id: string, input: unknown): Promise<boolean> {
    const n = clean(input);
    // Another way of reading starts from the beginning, so the change itself is not reported as an outage.
    const { meta } = await this.db.prepare(`UPDATE nodes SET name = ?1, port = ?2, address = ?3, every = ?4, limits = ?5,
      state = CASE WHEN mode = ?6 AND port = ?2 AND address = ?3 THEN state ELSE 'new' END,
      fails = CASE WHEN mode = ?6 AND port = ?2 AND address = ?3 THEN fails ELSE 0 END, mode = ?6 WHERE id = ?7`)
      .bind(n.name, n.port, n.address, n.every, n.limits, n.mode, id).run();
    return meta.changes > 0;
  }

  /** The command is shown once, since only a hash of the token is kept. The old token stops working. */
  async renew(id: string): Promise<string | undefined> {
    const secret = random(24);
    const { meta } = await this.db.prepare("UPDATE nodes SET token_hash = ?, pull_key = NULL, state = 'new', fails = 0 WHERE id = ?").bind(await hash(secret), id).run();
    return meta.changes ? `${id}.${secret}` : undefined;
  }

  async remove(id: string) {
    await this.db.batch([
      this.db.prepare('DELETE FROM nodes WHERE id = ?').bind(id),
      this.db.prepare('DELETE FROM node_hours WHERE node_id = ?').bind(id),
      this.db.prepare('DELETE FROM node_long WHERE node_id = ?').bind(id),
      this.db.prepare('DELETE FROM node_watch WHERE node_id = ?').bind(id),
      this.db.prepare('DELETE FROM node_votes WHERE node_id = ?').bind(id),
    ]);
  }

  /** The page was closed: the server's next reading is its last. Another open page asks for more by itself. */
  async unwatch(id: string) {
    await this.db.prepare('UPDATE node_watch SET until = 0, report = NULL WHERE node_id = ?').bind(id).run();
    return { supported: true };
  }

  /**
   * The newest reading for an open page. A server that is asked is asked now; one that sends is told that someone
   * is looking, and its readings wait in node_watch. Nothing of it reaches the history.
   */
  async live(id: string, every = 5): Promise<{ supported: boolean; at?: number; info?: NodeInfo; point?: Point } | undefined> {
    const node = await this.row(id);
    if (!node) return;
    const { v } = JSON.parse(node.info) as Partial<NodeInfo>;
    if (!v || /^0\.[0-3]\./.test(v)) return { supported: false };
    if (node.mode === 'pull' && node.pull_key && !node.fails) {
      const report = await this.ask(node, true).catch(() => null);
      return { supported: true, ...(report?.points.length && { at: Date.now() / 1000, info: report.info, point: report.points[0] }) };
    }
    const now = seconds();
    const row = await this.db.prepare('SELECT until, every, at, report FROM node_watch WHERE node_id = ?').bind(id).first<{ until: number; every: number; at: number; report: string | null }>();
    if (!row || row.every !== every || row.until < now + watched(every) / 2) {
      await this.db.prepare('INSERT INTO node_watch (node_id, until, every) VALUES (?1, ?2, ?3) ON CONFLICT (node_id) DO UPDATE SET until = ?2, every = ?3').bind(id, now + watched(every), every).run();
    }
    return { supported: true, ...(row?.report && now - row.at < watched(every) && { at: row.at, ...JSON.parse(row.report) }) };
  }

  // --- Servers ---

  private async known(token: string): Promise<{ node: NodeRow; secret: string } | { status: number; text: string }> {
    const [id, secret] = token.split('.');
    if (!id || !secret || token.length > 200) return { status: 401, text: 'Invalid token' };
    const node = await this.row(id);
    if (!node) return { status: 410, text: 'Removed' };
    return node.token_hash === await hash(secret) ? { node, secret } : { status: 401, text: 'Invalid token' };
  }

  /** `1 <seconds>`: someone is looking, send a reading that often. `0 <seconds>`: nobody is, ask again after that. Without a reading it waits for a viewer. */
  async receiveLive(token: string, body: string): Promise<{ status: number; text: string }> {
    const known = await this.known(token);
    if (!('node' in known)) return known;
    const { id } = known.node;
    // Version 0.4 knows only `1`, which is 5 seconds.
    const old = /^0\.4\./.test((JSON.parse(known.node.info) as Partial<NodeInfo>).v ?? '');
    if (body) {
      const report = body.length <= REPORT_BYTES ? parseReport(body) : undefined;
      if (!report?.points.length) return { status: 400, text: 'Invalid report' };
      const now = Date.now() / 1000;
      const every = await this.db.prepare('UPDATE node_watch SET at = ?1, report = ?2 WHERE node_id = ?3 AND until >= ?1 RETURNING every')
        .bind(now, JSON.stringify({ info: report.info, point: report.points[0] }), id).first<number>('every');
      if (!every) return { status: 200, text: '0 0' };
      if (!old) return { status: 200, text: `1 ${every}` };
      // It waits 5 seconds after the answer, so a slower pace is the answer coming later.
      await new Promise((r) => setTimeout(r, Math.max(0, every - 5) * 1000));
      return { status: 200, text: '1' };
    }
    const total = await this.db.prepare('SELECT count(*) AS n FROM nodes').first<number>('n') ?? 1;
    for (let i = 0; i < KNOCKS; i++) {
      const until = await this.db.prepare('SELECT until FROM node_watch WHERE node_id = ?').bind(id).first<number>('until');
      if (until && until >= seconds()) return { status: 200, text: '1' };
      await new Promise((r) => setTimeout(r, KNOCK_MS));
    }
    return { status: 200, text: `0 ${Math.max(0, total * KNOCK_SHARE - KNOCKS * KNOCK_MS / 1000)}` };
  }

  /** A report that a server sent itself. Its answer is the plan: `<minutes> <cpu> <memory> <disk> <port>`. */
  async receive(token: string, body: string, ip: string): Promise<{ status: number; text: string }> {
    const known = await this.known(token);
    if (!('node' in known)) return known;
    const { node, secret } = known;
    const report = body.length <= REPORT_BYTES ? parseReport(body) : undefined;
    if (!report) return { status: 400, text: 'Invalid report' };
    // Only now is the secret here, so this is when the key for asking is made from it.
    if (node.mode === 'pull' && !node.pull_key) node.pull_key = hex(await hmac(enc.encode(secret), 'monitorflare pull'));
    // The server keeps what was not accepted and sends it again.
    if (!(await this.store(node, report, node.mode === 'pull', ip))) return { status: 503, text: 'Busy' };
    // Older programs refuse an answer with more than the plan in it.
    const checks = /^0\.[0-5]\./.test(report.info.v) ? '' : await new AgentsService(this.db).answer(node.id, report.votes?.v);
    return { status: 200, text: `${node.every} ${JSON.parse(node.limits).join(' ')} ${node.mode === 'pull' ? node.port : 0}${checks}` };
  }

  /** False when other reports of the same server kept getting in between. `aside`: sent by a server that is asked. Its numbers count, but only an answer proves that its port is open. */
  private async store(node: NodeRow, report: Report, aside: boolean, ip?: string, tries = 5): Promise<boolean> {
    const now = seconds();
    const old: Point[] = JSON.parse(node.points);
    const last = old.at(-1)?.[0] ?? 0;
    const hours = new Map<number, Point[]>();
    for (const p of [...old, ...report.points.filter((p) => p[0] > last)]) {
      const hour = Math.floor(p[0] / 60);
      hours.set(hour, [...(hours.get(hour) ?? []), p]);
    }
    const open = Math.max(0, ...hours.keys());
    const before: Metric[] = JSON.parse(node.hot);
    const hot = report.hot ?? before;
    const state = aside ? node.state : 'up';

    // seen_at decides between two reports at the same moment; the later one starts over from what is stored.
    const { meta } = await this.db.prepare(`UPDATE nodes SET points = ?, info = ?, hot = ?, state = ?, fails = ?, seen_at = ?, ip = ?, pull_key = ?, asked_at = ?
      WHERE id = ? AND seen_at = ? AND state = ? AND hot = ?`)
      .bind(JSON.stringify(hours.get(open) ?? []), JSON.stringify(report.info), JSON.stringify(hot), state, aside ? node.fails : 0,
        Math.max(now, node.seen_at + 1), ip || node.ip, node.pull_key, aside ? node.asked_at : now, node.id, node.seen_at, node.state, node.hot).run();
    if (!meta.changes) {
      const fresh = tries > 1 ? await this.row(node.id) : null;
      return fresh ? this.store({ ...fresh, pull_key: node.pull_key }, report, aside, ip, tries - 1) : false;
    }
    if (report.votes) await new AgentsService(this.db).store(node.id, report.votes);
    const done = [...hours].filter(([hour]) => hour !== open);
    if (done.length) {
      await this.db.batch(done.flatMap(([hour, points]) => {
        const tens = [0, 10, 20, 30, 40, 50].map((m) => hour * 60 + m).map((from) => [from, points.filter((p) => p[0] >= from && p[0] < from + 10)] as const).filter(([, list]) => list.length);
        return Object.entries({ node_hours: points, node_long: tens.map(([from, list]) => average(from, list)) })
          .map(([table, rows]) => this.db.prepare(`INSERT OR REPLACE INTO ${table} (node_id, hour, points) VALUES (?, ?, ?)`).bind(node.id, hour, JSON.stringify(rows)));
      }));
    }

    if (node.state === 'down' && state === 'up' && !(await this.followed(node.id))) {
      await this.alert(node, false, 'دوباره در دسترس است', `${faDuration(Math.max(0, Math.floor((now - node.seen_at) / 60)))} از سرور خبری نبود.`);
    }
    const value = (m: Metric) => report.points.at(-1)?.[COL[m]];
    const say = (list: Metric[]) => list.map((m) => FA[m] + (value(m) === undefined ? '' : ` ${Math.round(value(m)!).toLocaleString('fa-IR')}٪`)).join('، ');
    const rose = hot.filter((m) => !before.includes(m)), fell = before.filter((m) => !hot.includes(m));
    if (rose.length) await this.alert(node, true, 'از حد مجاز گذشت', say(rose));
    if (fell.length) await this.alert(node, false, 'به حالت عادی برگشت', say(fell));
    return true;
  }

  private async alert(node: NodeRow, bad: boolean, title: string, details: string) {
    await this.notifications?.sendNotice({ bad, title: `سرور ${node.name} ${title}`, details, server: { id: node.id, name: node.name } }, this.baseUrl);
  }

  // --- Every minute ---

  /** Asks up to `connections` servers, the ones that waited longest first, and returns how many it asked. */
  async tick(connections: number): Promise<number> {
    const now = seconds();
    const { results } = await this.db.prepare(`SELECT * FROM nodes WHERE (mode = 'push' AND state = 'up') OR (mode = 'pull' AND pull_key IS NOT NULL)`).all<NodeRow>();
    const quiet = results.filter((n) => n.mode === 'push' && now - n.seen_at > silence(n.every));
    for (const n of quiet) await this.down(n, `${faDuration(Math.floor((now - n.seen_at) / 60))} است که گزارشی نرسیده.`);

    const due = results.filter((n) => n.mode === 'pull' && now - n.asked_at >= n.every * 60 - 30).sort((a, b) => a.asked_at - b.asked_at).slice(0, Math.max(0, connections));
    await Promise.all(due.map(async (n) => {
      try {
        const report = await this.ask(n);
        await this.store(n, report, false);
      } catch (err) {
        console.error(`[NODES] No answer from ${n.id}:`, err instanceof Error ? err.message : err);
        const fails = n.fails + 1;
        await this.db.prepare('UPDATE nodes SET fails = ?, asked_at = ? WHERE id = ?').bind(fails, now, n.id).run();
        if (n.state === 'up' && fails >= FAILS) await this.down(n, `${fails.toLocaleString('fa-IR')} بار پشت سر هم به درخواست جواب نداد.`);
      }
    }));
    return due.length;
  }

  private async down(n: NodeRow, details: string) {
    // Not when a report arrived in the meantime.
    const { meta } = await this.db.prepare("UPDATE nodes SET state = 'down' WHERE id = ? AND state = 'up' AND seen_at = ?").bind(n.id, n.seen_at).run();
    if (meta.changes && !(await this.followed(n.id))) await this.alert(n, true, 'قطع شد', details);
  }

  /** A service that follows the server tells about its outages, so they are not told twice. */
  private async followed(id: string) {
    return Boolean(await this.db.prepare("SELECT 1 AS n FROM services WHERE check_type = 'node' AND url = ? AND COALESCE(last_status, '') != 'paused'").bind('node:' + id).first());
  }

  /** Signed question, encrypted answer; see src/pull.rs in monitorflare-node. */
  private async ask(n: NodeRow, live = false): Promise<Report> {
    const key = unhex(n.pull_key!);
    const nonce = random(16);
    const last: number = (JSON.parse(n.points) as Point[]).at(-1)?.[0] ?? 0;
    const skew = (JSON.parse(n.info) as Partial<NodeInfo>).skew ?? 0;
    const question = live ? `LIVE ${nonce}` : `MF1 ${nonce} ${Math.max(0, last - skew - 1)} ${JSON.parse(n.limits).join(' ')}`;
    const line = `${question} ${hex(await hmac(await hmac(key, 'ask'), question))}\n`;

    const socket = connect({ hostname: n.address.replace(/^\[|\]$/g, '') || n.ip, port: n.port });
    void socket.closed.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await Promise.race([
        (async () => {
          const writer = socket.writable.getWriter();
          await writer.write(enc.encode(line));
          let all = new Uint8Array();
          const reader = socket.readable.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (all.length + value.length > REPORT_BYTES) throw new Error('answer too long');
            const joined = new Uint8Array(all.length + value.length);
            joined.set(all);
            joined.set(value, all.length);
            all = joined;
          }
          return all;
        })(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ASK_MS); }),
      ]);
      const aes = await crypto.subtle.importKey('raw', await hmac(key, 'answer'), 'AES-GCM', false, ['decrypt']);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: answer.slice(0, 12), additionalData: enc.encode(nonce) }, aes, answer.slice(12));
      const report = parseReport(new TextDecoder().decode(plain));
      if (!report) throw new Error('invalid report');
      return report;
    } finally {
      clearTimeout(timer);
      void socket.close().catch(() => {});
    }
  }

  async cleanup() {
    await this.db.batch(Object.entries({ node_hours: KEEP_MINUTES_DAYS, node_long: KEEP_DAYS }).map(([table, days]) =>
      this.db.prepare(`DELETE FROM ${table} WHERE node_id IN (SELECT id FROM nodes) AND hour < ?`).bind(Math.floor((seconds() - days * DAY) / 3600))));
  }
}
