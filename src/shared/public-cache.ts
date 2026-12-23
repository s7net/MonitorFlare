// Public pages poll the same few answers every minute, and each uncached answer reads D1 rows.
// Every isolate keeps them for 30 seconds, so more visitors do not mean more rows read.
const TTL = 30_000;
const MAX = 200;

/** The same answer for everyone, signed in or not. */
const SHARED = new Set([
  '/api/settings', '/api/services?summary=1', '/api/incidents', '/api/incidents/history', '/api/maintenance',
  '/api/uptime?days=1', '/api/uptime?days=7', '/api/uptime?days=30',
]);
/** An admin gets more fields here, so only answers to visitors are kept. */
const VISITOR = /^\/api\/services(\/[\w-]{1,64}\/(checks|hourly))?$/;

const cache = new Map<string, { until: number; body: string; headers: [string, string][] }>();
// Raised by every change, so an answer read before a change is not stored after it.
let generation = 0;

function clear() {
  generation++;
  cache.clear();
}

export async function withPublicCache(request: Request, handle: () => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  // A heartbeat ping is a GET that writes.
  if ((request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') || url.pathname.startsWith('/api/heartbeat/')) {
    clear();
    try { return await handle(); } finally { clear(); }
  }
  const key = url.pathname + url.search;
  const signedIn = /(?:^|;\s*)auth=/.test(request.headers.get('cookie') ?? '');
  // CORS headers name the calling site, so cross-origin answers are never shared.
  const usable = request.method === 'GET' && !request.headers.has('origin') && (SHARED.has(key) || (!signedIn && VISITOR.test(key)));
  if (!usable) return handle();

  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return new Response(hit.body, { headers: hit.headers });

  const started = generation;
  const response = await handle();
  if (response.status !== 200 || response.headers.has('set-cookie')) return response;
  const body = await response.text();
  const headers = [...response.headers] as [string, string][];
  if (started === generation) {
    if (cache.size >= MAX) cache.clear();
    cache.set(key, { until: Date.now() + TTL, body, headers });
  }
  return new Response(body, { headers });
}
