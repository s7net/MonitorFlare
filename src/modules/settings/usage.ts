import type { Env, SystemSettings } from '@/shared/types';
import { CF, cfJson, updateToken, workerName } from './update';

const DAYS = 7;
/** An open page asks again now and then; Cloudflare's own numbers are minutes behind anyway. */
const KEEP_MS = 5 * 60_000;
let cache: { at: number; key: string; value: Usage } | undefined;

interface Day { date: string; requests: number; mine: number; read: number; written: number }
export interface Usage { days: Day[]; worker: string; size: number; problem?: 'token' | 'permission' | 'other'; detail?: string }

const REQUESTS = `query ($account: String!, $from: Time!) { viewer { accounts(filter: { accountTag: $account }) {
  rows: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $from }) { sum { requests } dimensions { date scriptName } } } } }`;
const ROWS = `query ($account: String!, $day: Date!) { viewer { accounts(filter: { accountTag: $account }) {
  rows: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $day }) { sum { rowsRead rowsWritten } dimensions { date } } } } }`;

async function ask(token: string, query: string, variables: object): Promise<any[]> {
  const res = await fetch(`${CF}/graphql`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => null)) as any;
  const rows = data?.data?.viewer?.accounts?.[0]?.rows;
  if (!res.ok || !Array.isArray(rows)) throw new Error(data?.errors?.[0]?.message || `Cloudflare API error (HTTP ${res.status})`);
  return rows;
}

/** The quota belongs to the whole Cloudflare account and starts again at midnight UTC, so days are UTC days. */
export async function readUsage(env: Env, settings: SystemSettings, host: string): Promise<Usage> {
  const worker = workerName(settings, host);
  const days: Day[] = Array.from({ length: DAYS }, (_, i) => ({ date: new Date(Date.now() - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10), requests: 0, mine: 0, read: 0, written: 0 }));
  const size = (await env.DB.prepare('SELECT 1').run()).meta.size_after ?? 0;
  const token = updateToken(env, settings);
  if (!token) return { days: [], worker, size, problem: 'token' };
  const key = `${token} ${settings.cfAccountId ?? ''} ${worker} ${days[0].date}`;
  if (cache?.key === key && Date.now() - cache.at < KEEP_MS) return cache.value;
  try {
    const account = settings.cfAccountId?.trim() || (await cfJson(`${CF}/accounts`, token))?.[0]?.id;
    if (!account) throw new Error('Could not detect the Cloudflare account. Enter the account ID in Updates settings.');
    const day = days[0].date;
    const [requests, rows] = await Promise.all([ask(token, REQUESTS, { account, from: `${day}T00:00:00Z` }), ask(token, ROWS, { account, day })]);
    const of = (date: string) => days.find((d) => d.date === date);
    for (const { sum, dimensions } of requests) {
      const d = of(dimensions.date);
      if (!d) continue;
      d.requests += sum.requests;
      if (dimensions.scriptName === worker) d.mine += sum.requests;
    }
    for (const { sum, dimensions } of rows) {
      const d = of(dimensions.date);
      if (d) { d.read += sum.rowsRead; d.written += sum.rowsWritten; }
    }
    const value = { days, worker, size };
    cache = { at: Date.now(), key, value };
    return value;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { days: [], worker, size, problem: /authz|not authorized|permission|does not have access|authentication/i.test(detail) ? 'permission' : 'other', detail };
  }
}
