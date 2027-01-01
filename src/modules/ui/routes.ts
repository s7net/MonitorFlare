import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { AuthService, type Session } from '../auth/service';
import { OWNER, findAccount, getAvatar } from '../auth/accounts';
import { hasPasskey } from '../auth/passkeys';
import { SettingsRepository } from '../settings/repository';
import { FONTS, FONT_VERSION, PUBLIC_CSS, PUBLIC_JS, UI_CSS, UI_JS, UI_VERSION } from './assets.generated';
import { MonitoringRepository } from '../monitoring/repository';
import { IncidentsRepository } from '../incidents/repository';
import { badgeState, badgeSvg, incidentsRss } from './feeds';
import type { Env } from '@/shared/types';
import { BUILD_ID } from '@/version.generated';

type View = 'status' | 'uptime' | 'incidents' | 'incident' | 'service' | 'password' | 'notfound' | 'forbidden' | 'login' | 'admin';

// While Cloudflare rolls out an update, a new page can still get the previous build's script or styles, which
// browsers then keep for a year. The page checks what it got, and once the right files answer it reloads, one time.
const heal = (file: string) => `addEventListener('load', async () => {
  const v = '${UI_VERSION}', key = 'mf-ui-' + v;
  if (window.__MF_UI__ === v && getComputedStyle(document.documentElement).getPropertyValue('--mf-ui').includes(v)) return;
  try { if (sessionStorage.getItem(key)) return; } catch (e) { return; }
  for (let i = 0; i < 30; i++) {
    const fresh = await Promise.all(['js', 'css'].map((ext) => fetch('/_app/${file}.' + ext + '?v=' + v, { cache: 'reload' })
      .then(async (r) => { await r.arrayBuffer(); return r.headers.get('x-mf-ui') === v; }).catch(() => false)));
    if (fresh.every(Boolean)) { sessionStorage.setItem(key, '1'); location.reload(); return; }
    await new Promise((r) => setTimeout(r, 2000));
  }
});`;

// Asked for while the script still downloads, so the page does not wait for one after the other; see api() in web/src/api.ts.
const EARLY: Partial<Record<View, string[]>> = {
  status: ['/api/settings', '/api/live', '/api/uptime?days=1'],
  uptime: ['/api/settings', '/api/live', '/api/uptime?days=1'],
  incidents: ['/api/settings', '/api/live', '/api/incidents/history'],
};
const early = (view: View) => `window.__MF_EARLY__={};for(const u of ${JSON.stringify(EARLY[view] ?? ['/api/settings'])})(__MF_EARLY__[u]=fetch(u)).catch(()=>{});`;

const PRIVATE = new Set<View>(['admin', 'login', 'password']);

// The font keeps its own version, so an update of the panel does not make visitors download it again.
const fontUrl = (subset: keyof typeof FONTS) => `/_app/${subset}.woff2?v=${FONT_VERSION}`;
const fontFace = (subset: keyof typeof FONTS, range: string) =>
  `@font-face{font-family:Estedad;font-weight:100 900;font-display:swap;src:url('${fontUrl(subset)}') format('woff2');unicode-range:${range}}`;
const FONT_CSS = fontFace('fa', 'U+0600-06FF,U+0750-077F,U+08A0-08FF,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC')
  + fontFace('la', 'U+0000-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2000-200B,U+200F-206F,U+20AC,U+2122,U+2191,U+2193,U+2212');

/** The header button on public pages: to the panel for someone signed in, to the sign-in page for the others. */
interface Panel { path: string; signedIn: boolean }

// The UI is a React app (web/) embedded as strings; every page is the same shell with a boot payload.
function shell(view: View, adminPath: string, title: string, id?: string, extra?: { me?: Session; passkey?: boolean; panel?: Panel }) {
  // The panel's address is only told to someone who already opened it, unless the owner shows the sign-in button.
  const boot = JSON.stringify({ view, adminPath: view === 'admin' || view === 'login' ? adminPath : undefined, [view === 'incident' ? 'incidentId' : 'serviceId']: id, build: BUILD_ID, ...extra }).replace(/</g, '\\u003c');
  // Visitors do not download the panel.
  const file = PRIVATE.has(view) ? 'app' : 'public';
  const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escaped}</title>
<link rel="icon" href="/favicon.ico" />
<link rel="stylesheet" href="/_app/${file}.css?v=${UI_VERSION}" />
<link rel="preload" as="font" type="font/woff2" crossorigin href="${fontUrl('fa')}" />
<style>${FONT_CSS}</style>${!PRIVATE.has(view) ? `\n<meta name="description" content="${escaped}: live status and uptime" />` + '\n<link rel="alternate" type="application/rss+xml" title="Incidents" href="/incidents.rss" />' : ''}
<script>window.__MF__=${boot};${PRIVATE.has(view) ? '' : early(view)}${heal(file)}</script>
<script type="module" src="/_app/${file}.js?v=${UI_VERSION}"></script>
</head>
<body><div id="root"></div></body>
</html>`;
  return new Response(html, {
    status: view === 'notfound' ? 404 : view === 'forbidden' ? 403 : 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
      ...(PRIVATE.has(view) ? { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' } : {}),
    },
  });
}

const PUSH_SW = `self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  // Open tabs of the site play their own sound, since some systems show pushes silently.
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((tabs) => tabs.forEach((tab) => tab.postMessage({ type: 'mf-push', urgent: !!data.urgent }))));
  event.waitUntil(self.registration.showNotification(data.title || 'MonitorFlare', {
    body: data.body || '', icon: data.icon, dir: 'auto', tag: data.url || 'monitorflare', renotify: true, data: { url: data.url || '/' },
    // Outages stay on screen until dismissed; the sound itself is the operating system's setting.
    silent: false, requireInteraction: !!data.urgent, vibrate: data.urgent ? [200, 100, 200] : [100],
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data && event.notification.data.url || '/'));
});
`;

// Only a request for this build's own version may be cached; see HEAL.
const asset = (body: string, type: string, version: unknown) =>
  new Response(body, { headers: { 'Content-Type': type, 'X-MF-UI': UI_VERSION,
    'Cache-Control': version === UI_VERSION ? 'public, max-age=31536000, immutable' : 'no-store' } });

const script = (js: string, version: unknown) => asset(`window.__MF_UI__='${UI_VERSION}';${js}`, 'text/javascript; charset=utf-8', version);
const styles = (css: string, version: unknown) => asset(`${css}\n:root{--mf-ui:'${UI_VERSION}'}`, 'text/css; charset=utf-8', version);

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0a0a0a"/><path d="M6 17h4l4-9 5 16 3.5-7H26" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** The one icon of every page: the favicon from the settings, else the logo, else the built-in mark. */
function favicon(icon: string): Response {
  const headers = { 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
  if (/^https?:\/\//i.test(icon)) return new Response(null, { status: 302, headers: { ...headers, Location: icon } });
  // Raster images only: an SVG served from this address could run scripts here.
  const [, type, data] = icon.match(/^data:(image\/(?:png|jpeg|webp|gif|x-icon));base64,([a-z0-9+/=]+)$/i) ?? [];
  try {
    if (data) return new Response(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { headers: { ...headers, 'Content-Type': type } });
  } catch { /* not valid base64 */ }
  return new Response(FAVICON, { headers: { ...headers, 'Content-Type': 'image/svg+xml' } });
}

const svgResponse = (svg: string) =>
  new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } });

/** For an address someone opened in the browser; the panel's own requests keep getting JSON. */
export const forbiddenPage = () => shell('forbidden', '', 'No access');

/** The same answer for every unknown address, /admin too, so nothing hints at where the panel is. Only browsers get the page. */
const notFound = (path: string, accept?: string) => (accept?.includes('text/html') && !path.startsWith('/api/')
  ? shell('notfound', '', 'Page not found') : new Response('404 Not Found', { status: 404 }));

export const uiRoutes = new Elysia({ aot: false })
  .get('/_app/:file', ({ params, query, headers, path }) => {
    const font = params.file === 'fa.woff2' ? FONTS.fa : params.file === 'la.woff2' ? FONTS.la : undefined;
    if (!font) return notFound(path, headers.accept);
    return new Response(Uint8Array.from(atob(font), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': 'font/woff2',
      'Cache-Control': query.v === FONT_VERSION ? 'public, max-age=31536000, immutable' : 'no-store' } });
  })
  .get('/_app/app.js', ({ query }) => script(UI_JS, query.v))
  .get('/_app/app.css', ({ query }) => styles(UI_CSS, query.v))
  .get('/_app/public.js', ({ query }) => script(PUBLIC_JS, query.v))
  .get('/_app/public.css', ({ query }) => styles(PUBLIC_CSS, query.v))
  .get('/favicon.ico', async ({ store }) => {
    const s = await new SettingsRepository(createDatabase((store as unknown as Env).DB)).getAllSettings();
    return favicon((s.faviconUrl || s.brandLogoUrl || '').trim());
  })
  // Shows browser push alerts; served from the root so its scope covers the whole site.
  .get('/push-sw.js', () => new Response(PUSH_SW, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } }))

  // Explicitly return 404 for standard /admin and /admin/login paths so the admin panel path remains hidden
  .get('/admin', ({ path, headers }) => notFound(path, headers.accept))
  .get('/admin/login', ({ path, headers }) => notFound(path, headers.accept))

  // Status badges: /badge.svg (all services) and /badge/<service id>.svg
  .get('/badge.svg', async ({ store, query }) => {
    const services = await new MonitoringRepository(createDatabase((store as unknown as Env).DB)).getAllServices();
    return svgResponse(badgeSvg(String(query.label || 'status').slice(0, 40), badgeState(services.filter(s => !s.paused))));
  })
  .get('/badge/:file', async ({ store, params, query }) => {
    const id = params.file.replace(/\.svg$/, '');
    const service = await new MonitoringRepository(createDatabase((store as unknown as Env).DB)).getServiceById(id);
    if (!service || service.paused) return new Response('Not found', { status: 404 });
    return svgResponse(badgeSvg(String(query.label || service.name).slice(0, 40), badgeState([service])));
  })

  // RSS feed of incidents
  .get('/incidents.rss', async ({ store, request }) => {
    const db = createDatabase((store as unknown as Env).DB);
    const settings = await new SettingsRepository(db).getAllSettings();
    const incidents = (await new IncidentsRepository(db).getAllIncidents()).filter(i => +i.startAt <= Date.now());
    return new Response(incidentsRss(settings.brandName || 'Status', settings.baseUrl || new URL(request.url).origin, incidents), {
      headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
    });
  })

  .all('*', async ({ path, headers, store, request }) => {
    const env = store as unknown as Env;
    const settings = await new SettingsRepository(createDatabase(env.DB)).getAllSettings();
    const adminPath = settings.adminPanelPath || '/manage-x7k9';
    const loginPath = `${adminPath}/login`;
    const title = settings.brandName || 'Status';
    const cleanPath = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;

    const page = async (view: View, id?: string) => {
      // Visitors have no cookie, so they cost no extra reads.
      const signedIn = /(?:^|;\s*)auth=/.test(headers.cookie ?? '') && Boolean(await new AuthService(env).session(headers.cookie).catch(() => null));
      return shell(view, adminPath, title, id, { panel: signedIn ? { path: adminPath, signedIn } : settings.showLogin ? { path: loginPath, signedIn } : undefined });
    };

    if (cleanPath === '/') return page('status');

    const serviceMatch = cleanPath.match(/^\/monitoring\/([^/]+)$/);
    if (serviceMatch) {
      try { return await page('service', decodeURIComponent(serviceMatch[1])); }
      catch { return notFound(path, headers.accept); }
    }

    if (cleanPath === loginPath || cleanPath === adminPath) {
      const authService = new AuthService(env);
      authService.adminUsername = settings.adminUsername || 'admin';
      const me = await authService.session(headers.cookie).catch(() => null);
      if (cleanPath === loginPath) return me ? redirect(adminPath)
        : shell('login', adminPath, 'Sign in', undefined, { passkey: await hasPasskey(env.DB, new URL(request.url)).catch(() => false) });
      // The owner has no account row; the first migration ran on the day of the installation.
      if (me?.role === 'owner') {
        me.name = authService.adminUsername;
        me.since = await env.DB.prepare("SELECT replace(min(applied_at), ' ', 'T') || 'Z' AS at FROM d1_migrations").first<string>('at').catch(() => null) ?? undefined;
      }
      if (me) {
        const id = me.role === 'owner' ? OWNER : (await findAccount(env.DB, me.name).catch(() => undefined))?.id;
        // Missing instead of empty, and never a reason for the panel not to open.
        me.avatar = id && await getAvatar(env.DB, id).catch(() => undefined);
      }
      return me ? shell('admin', adminPath, title, undefined, { me }) : redirect(loginPath);
    }

    // The code is after the #, which browsers do not send, so it stays out of logs.
    if (cleanPath === '/set-password') return shell('password', '', 'Set password');
    if (cleanPath === '/uptime') return page('uptime');
    if (cleanPath === '/incidents') return page('incidents');
    const incidentMatch = cleanPath.match(/^\/incidents\/([0-9a-f-]{36})$/i);
    if (incidentMatch) return page('incident', incidentMatch[1]);
    return notFound(path, headers.accept);
  });
