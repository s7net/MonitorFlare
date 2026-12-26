// Agents: servers with monitorflare-node that check websites and ports from where they are, instead of the Worker.
// The list of checks goes out in the answer to a server's ordinary report and the results come back in the next one,
// so agents cost no requests of their own. All of them check everything, and the majority decides.
import { createDatabase } from '@/shared/database';
import { ValidationError } from '@/shared/errors';
import { getJson, setJson } from '@/shared/kv';
import type { Service } from '@/shared/types';
import { MonitoringRepository } from '../monitoring/repository';
import type { CheckResult } from '../health/repository';

const KEY = 'agents';
/** Which servers check, and which services they check. */
export interface Agents { nodes: string[]; services: string[] }
/** Key of the check, whether it was fine, milliseconds, HTTP status, what was wrong. */
type Vote = [key: string, ok: number, ms: number, status: number, error: string];
export interface Votes { v: string; r: Vote[] }
export interface Ballot { id: string; node: string; ok: boolean; ms: number; status: number; error: string }

/** Two missed reports and a minute; the same as for a server itself, see silence(). */
const fresh = (at: number, every: number, now: number) => now - at <= (every * 2 + 1) * 60;
const seconds = () => Math.floor(Date.now() / 1000);

/** FNV-1a: tells one text from another, nothing more. */
function print(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
// A lone half of an emoji cannot be encoded.
const part = (value: unknown) => encodeURIComponent(String(value ?? '').replace(/[\ud800-\udfff]/gu, ''));

export const checkable = (s: Pick<Service, 'checkType'>) => s.checkType === 'direct' || s.checkType === 'tcp';

function task(s: Service): { key: string; line: string } {
  const headers = s.headers && typeof s.headers === 'object' ? Object.entries(s.headers).flat() : [];
  const line = [s.checkType === 'tcp' ? 'tcp' : 'http', s.timeout, s.method.toUpperCase(), s.expectedStatus, s.url.trim(), s.keyword?.trim(), ...headers].map(part).join(' ');
  // With what is checked in the key, a result from before an edit never counts for the service after it.
  const key = `${s.id}.${print(line)}`;
  return { key, line: `${part(key)} ${line}` };
}

export function parseVotes(raw: unknown): Votes | undefined {
  const { v, r } = (raw ?? {}) as Partial<Votes>;
  if (typeof v !== 'string' || !Array.isArray(r)) return;
  const number = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 1e6) : 0);
  return { v: v.slice(0, 40), r: r.slice(0, 1000).filter((x) => Array.isArray(x) && typeof x[0] === 'string').map((x) => [x[0].slice(0, 100), x[1] === 1 ? 1 : 0, number(x[2]), number(x[3]), String(x[4] ?? '').slice(0, 200)]) };
}

export class AgentsService {
  constructor(private db: D1Database) {}

  read(): Promise<Agents> { return getJson<Agents>(this.db, KEY, { nodes: [], services: [] }); }
  private services() { return new MonitoringRepository(createDatabase(this.db)).getAllServices(); }

  /** What follows the plan in the answer to a report: nothing for a server that is no agent, and the list only when it changed. */
  async answer(node: string, has: string | undefined): Promise<string> {
    const agents = await this.read();
    if (!agents.nodes.includes(node)) return '';
    const chosen = new Set(agents.services);
    const lines = (await this.services()).filter((s) => chosen.has(s.id) && checkable(s) && !s.paused).map((s) => task(s).line).sort();
    const version = print(lines.join('\n'));
    return `\n${version}${version === has ? '' : '\n' + lines.join('\n')}`;
  }

  async store(node: string, votes: Votes) {
    await this.db.prepare('INSERT OR REPLACE INTO node_votes (node_id, at, votes) VALUES (?, ?, ?)').bind(node, seconds(), JSON.stringify(votes.r)).run();
  }

  /** The newest word of every agent that still reports, by service. */
  async ballots(services: Service[]): Promise<Map<string, Ballot[]>> {
    const agents = await this.read();
    const chosen = services.filter((s) => agents.services.includes(s.id) && checkable(s));
    if (!agents.nodes.length || !chosen.length) return new Map();
    const { results } = await this.db.prepare('SELECT v.node_id AS id, v.at, v.votes, n.name, n.every FROM node_votes v JOIN nodes n ON n.id = v.node_id')
      .all<{ id: string; at: number; votes: string; name: string; every: number }>();
    const now = seconds();
    const voters = results.filter((r) => agents.nodes.includes(r.id) && fresh(r.at, r.every, now))
      .map((r) => ({ id: r.id, name: r.name, votes: new Map((JSON.parse(r.votes) as Vote[]).map((v) => [v[0], v])) }));
    return new Map(chosen.map((s) => {
      const { key } = task(s);
      return [s.id, voters.flatMap(({ id, name, votes }) => {
        const v = votes.get(key);
        return v ? [{ id, node: name, ok: v[1] === 1, ms: v[2], status: v[3], error: v[4] }] : [];
      })];
    }));
  }

  /** Results the Worker does not have to find out itself. A service without one is checked by the Worker as before. */
  async verdicts(services: Service[]): Promise<Map<string, CheckResult>> {
    const decided = new Map<string, CheckResult>();
    for (const [id, ballots] of await this.ballots(services)) {
      const result = verdict(ballots);
      if (result) decided.set(id, result);
    }
    return decided;
  }

  // --- Panel ---

  async list() {
    const services = await this.services();
    const [agents, ballots, { results }] = await Promise.all([this.read(), this.ballots(services),
      this.db.prepare(`SELECT n.id, n.name, n.state, n.mode, json_extract(n.info, '$.v') AS v, v.at FROM nodes n LEFT JOIN node_votes v ON v.node_id = n.id ORDER BY n.created_at, n.id`)
        .all<{ id: string; name: string; state: string; mode: string; v: string | null; at: number | null }>()]);
    return {
      nodes: results.map((n) => ({ ...n, agent: agents.nodes.includes(n.id) })),
      services: services.map((s) => ({ id: s.id, name: s.name, checkType: s.checkType, checkable: checkable(s), paused: Boolean(s.paused), agent: checkable(s) && agents.services.includes(s.id), ballots: ballots.get(s.id) ?? [] })),
    };
  }

  async save(input: unknown) {
    const { nodes, services } = (input ?? {}) as Partial<Agents>;
    const ids = (list: unknown): list is string[] => Array.isArray(list) && list.length <= 1000 && list.every((id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id));
    if (!ids(nodes) || !ids(services)) throw new ValidationError('Choose the agents and their services');
    await setJson(this.db, KEY, { nodes: [...new Set(nodes)], services: [...new Set(services)] });
  }
}

/**
 * More than half decide. One agent alone, or a tie, is no majority when something fails: then there is no verdict,
 * the Worker checks the service itself, and its own result has the last word.
 */
export function verdict(ballots: Ballot[]): CheckResult | undefined {
  const bad = ballots.filter((b) => !b.ok), good = ballots.filter((b) => b.ok);
  if (!ballots.length || bad.length && bad.length * 2 === ballots.length || bad.length && ballots.length === 1) return;
  const side = bad.length > good.length ? bad : good;
  return {
    healthy: side === good,
    responseTime: Math.round(side.reduce((n, b) => n + b.ms, 0) / side.length),
    statusCode: side[0].status || undefined,
    error: side === good ? undefined : `${bad.length} of ${ballots.length} agents: ${bad[0].error}`,
    region: side.map((b) => b.node).join(', ').slice(0, 200),
  };
}
