import { Elysia } from 'elysia';

/** The published version of the program that servers run: github.com/s7net/monitorflare-node */
export const NODE_VERSION = '0.1.0';

// Served from here, so a server only needs to reach this address, also where GitHub is blocked.
function release(file: string) {
  return fetch(`https://github.com/s7net/monitorflare-node/releases/download/v${NODE_VERSION}/${file}`, {
    cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } },
  } as RequestInit);
}
const unavailable = () => new Response('echo "Error: could not download the MonitorFlare node; try again in a minute." >&2; exit 1\n', { status: 502 });

export const nodeDownloads = new Elysia()
  .get('/node.sh', async ({ request }) => {
    const { origin } = new URL(request.url);
    if (!/^https?:\/\/[\w.:[\]-]+$/.test(origin)) return new Response('Not found', { status: 404 });
    const script = await release('install.sh').catch(() => undefined);
    if (!script?.ok) return unavailable();
    return new Response(`MF_URL='${origin}'\nexport MF_URL\n${await script.text()}`, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  })
  .get('/node/:file', async ({ params }) => {
    if (!/^monitorflare-node-(x86_64|aarch64)(\.sha256)?$/.test(params.file)) return new Response('Not found', { status: 404 });
    const file = await release(params.file).catch(() => undefined);
    if (!file?.ok) return unavailable();
    return new Response(file.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  });
