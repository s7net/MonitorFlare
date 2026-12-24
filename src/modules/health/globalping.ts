import { GLOBALPING_POLLS } from '@/shared/budget';
import type { GlobalpingType } from '@/shared/types';

const API = 'https://api.globalping.io/v1/measurements';

export interface GlobalpingCheckResult {
  statusCode: number;
  responseTime: number;
  isHealthy: boolean;
  region: string;
  error?: string;
  /** Globalping itself did not measure: its HTTP status, or 0 without an answer. Says nothing about the target. */
  unavailable?: number;
}

export const globalpingHeaders = (token?: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(token?.trim() && { Authorization: `Bearer ${token.trim()}` }),
});

/** Host, protocol, port, path and query of an address; a bare host is checked over HTTPS. */
function parseTarget(address: string) {
  const raw = address.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      protocol: url.protocol === 'http:' ? 'HTTP' : 'HTTPS',
      port: url.port ? Number(url.port) : undefined,
      path: url.pathname,
      query: url.search.slice(1),
    };
  } catch {
    return { host: raw, protocol: 'HTTPS', port: undefined, path: '/', query: '' };
  }
}

function parseLocations(regions: string[]) {
  const list = regions.map((r) => r.trim()).filter(Boolean);
  if (!list.length) return [{ magic: 'world' }];
  return list.map((r) => {
    if (r.length !== 2) return { magic: r };
    const code = r.toUpperCase();
    return ['EU', 'NA', 'SA', 'AS', 'AF', 'OC'].includes(code) ? { continent: code } : { country: code };
  });
}

function readProbe(entry: any, type: GlobalpingType, expectedStatus: number): GlobalpingCheckResult {
  const result = entry.result ?? {};
  const region = [entry.probe?.city, entry.probe?.country || entry.probe?.continent].filter(Boolean).join(', ') || 'Globalping';
  if (type === 'ping') {
    const loss = result.stats?.loss ?? 100;
    const isHealthy = loss < 100;
    return {
      statusCode: isHealthy ? 200 : 0, responseTime: Math.round(result.stats?.avg || result.stats?.min || 0), isHealthy, region,
      error: isHealthy ? undefined : `ICMP Ping failed (${loss}% packet loss)`,
    };
  }
  const statusCode = result.statusCode || 0;
  const isHealthy = statusCode === expectedStatus;
  return {
    statusCode, responseTime: result.timings?.total || 0, isHealthy, region,
    error: isHealthy ? undefined : statusCode ? `Expected status ${expectedStatus}, got ${statusCode}`
      : String(result.rawOutput || 'No answer').slice(0, 200),
  };
}

export class GlobalpingClient {
  /** With several probes the target is down only when more than half of them say so. */
  static async runCheck(
    address: string,
    method: string = 'GET',
    expectedStatus: number = 200,
    regions: string[] = [],
    timeoutMs: number = 10000,
    type: GlobalpingType = 'http',
    token?: string,
    probes = 1,
  ): Promise<GlobalpingCheckResult> {
    const failed = (error: string, unavailable?: number): GlobalpingCheckResult =>
      ({ statusCode: 0, responseTime: 0, isHealthy: false, region: regions.join(',') || 'Globalping', error, unavailable });
    try {
      const { host, protocol, port, path, query } = parseTarget(address);
      const created = await fetch(API, {
        method: 'POST',
        headers: globalpingHeaders(token),
        body: JSON.stringify({
          type,
          target: host,
          locations: parseLocations(regions),
          limit: probes,
          ...(type === 'http' && {
            measurementOptions: { protocol, port, request: { method: method.toUpperCase(), path, ...(query && { query }) } },
          }),
        }),
      });
      if (!created.ok) {
        return failed(`Globalping API error: ${created.status} ${(await created.text()).slice(0, 200)}`, created.status);
      }
      const { id } = (await created.json()) as { id?: string };
      if (!id) return failed('No measurement ID returned from Globalping', 0);

      const startTime = Date.now();
      let answered = false;
      // Slower polls instead of every 500 ms: each one is an external request, and a run has few.
      for (const wait of [1000, 1500, 2000, 2500, 3000].slice(0, GLOBALPING_POLLS)) {
        if (Date.now() - startTime >= timeoutMs) break;
        await new Promise((r) => setTimeout(r, wait));
        const poll = await fetch(`${API}/${id}`, { headers: globalpingHeaders(token) });
        if (!poll.ok) {
          await poll.body?.cancel();
          continue;
        }
        const data = (await poll.json()) as any;
        answered = true;
        // A probe that went offline or broke by itself has no say.
        const votes = ((data.results ?? []) as any[]).filter((r) => r.result?.status !== 'offline' && r.result?.failureSource !== 'internal');
        const done = votes.filter((r) => r.result?.status !== 'in-progress').map((r) => readProbe(r, type, expectedStatus));
        const down = done.filter((r) => !r.isHealthy);
        const up = done.filter((r) => r.isHealthy);
        if (down.length > votes.length / 2) return down[0];
        if (up.length && up.length >= votes.length / 2) return up[0];
        if (data.status !== 'in-progress') return failed('No Globalping probe finished the check', 0);
      }
      const late = failed('Globalping measurement timed out', answered ? undefined : 0);
      return { ...late, responseTime: Date.now() - startTime };
    } catch (err) {
      return failed(err instanceof Error ? err.message : 'Unknown Globalping error', 0);
    }
  }
}
