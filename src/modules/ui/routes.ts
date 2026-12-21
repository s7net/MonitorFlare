import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { AuthService } from '../auth/service';
import { SettingsRepository } from '../settings/repository';
import { UI_CSS, UI_JS, UI_VERSION } from './assets.generated';
import type { Env } from '@/shared/types';

type View = 'status' | 'service' | 'login' | 'admin';

// The UI is a React app (web/) embedded as strings; every page is the same shell with a boot payload.
function shell(view: View, adminPath: string, title: string, serviceId?: string) {
  const boot = JSON.stringify({ view, adminPath, serviceId }).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<link rel="stylesheet" href="/_app/app.css?v=${UI_VERSION}" />
<script>window.__MF__=${boot};</script>
<script type="module" src="/_app/app.js?v=${UI_VERSION}"></script>
</head>
<body><div id="root"></div></body>
</html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
      ...(view === 'admin' || view === 'login' ? { 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' } : {}),
    },
  });
}

const asset = (body: string, type: string) =>
  new Response(body, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } });

export const uiRoutes = new Elysia({ aot: false })
  .get('/_app/app.js', () => asset(UI_JS, 'text/javascript; charset=utf-8'))
  .get('/_app/app.css', () => asset(UI_CSS, 'text/css; charset=utf-8'))

  // Explicitly return 404 for standard /admin and /admin/login paths so the admin panel path remains hidden
  .get('/admin', () => new Response('404 Not Found', { status: 404 }))
  .get('/admin/login', () => new Response('404 Not Found', { status: 404 }))

  .all('*', async ({ path, headers, store }) => {
    const env = store as unknown as Env;
    const settings = await new SettingsRepository(createDatabase(env.DB)).getAllSettings();
    const adminPath = settings.adminPanelPath || '/manage-x7k9';
    const loginPath = `${adminPath}/login`;
    const title = settings.brandName || 'Status';
    const cleanPath = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;

    if (cleanPath === '/') return shell('status', adminPath, title);

    const serviceMatch = cleanPath.match(/^\/monitoring\/([^/]+)$/);
    if (serviceMatch) return shell('service', adminPath, title, decodeURIComponent(serviceMatch[1]));

    if (cleanPath === loginPath || cleanPath === adminPath) {
      const authService = new AuthService(env);
      authService.adminUsername = settings.adminUsername || 'admin';
      const isAdmin = await authService.verifyCookie(headers.cookie);
      if (cleanPath === loginPath) return isAdmin ? redirect(adminPath) : shell('login', adminPath, 'Sign in');
      return isAdmin ? shell('admin', adminPath, `Admin · ${title}`) : redirect(loginPath);
    }

    return new Response('404 Not Found', { status: 404 });
  });
