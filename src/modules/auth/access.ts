import { AuthService, type Role } from './service';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';

const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3, owner: 4 };

// What an admin account may call. Anything not listed here belongs to the owner, so a new
// route stays closed to accounts until it is added on purpose.
const RULES: [methods: string, path: RegExp, role: Role][] = [
  // Public routes, and reading what the panel shows.
  ['GET', /^\/api\/(settings|version|uptime|services|incidents|incidents\/history|maintenance|live|push\/public-key|auth\/verify)$/, 'viewer'],
  ['GET', /^\/api\/services\/[\w-]+(\/(hourly|checks))?$/, 'viewer'],
  ['GET', /^\/api\/incidents\/[\w-]+$/, 'viewer'],
  ['GET', /^\/api\/admin\/(settings|incidents|maintenance|ssl|export\/csv)$/, 'viewer'],
  ['POST', /^\/api\/auth\/(login|verify-2fa|set-password)$/, 'viewer'],
  // Everyone's own password, where the route checks the current one, and picture.
  ['POST', /^\/api\/admin\/(password|avatar)$/, 'viewer'],
  ['POST DELETE', /^\/api\/push\/visitors$/, 'viewer'],
  ['GET POST PUT PATCH DELETE', /^\/api\/heartbeat\/[^/]+$/, 'viewer'],

  ['POST', /^\/api\/(services|incidents|admin\/test-check|admin\/ssl\/[\w-]+\/check|incidents\/[\w-]+\/updates)$/, 'editor'],
  ['PUT DELETE', /^\/api\/(services|incidents)\/[\w-]+$/, 'editor'],
  ['PUT', /^\/api\/incidents\/[\w-]+\/updates\/[\w-]+$/, 'editor'],
  ['PUT', /^\/api\/admin\/(monitoring\/[\w-]+|service-order|groups|maintenance)$/, 'editor'],
  ['DELETE', /^\/api\/admin\/monitoring\/[\w-]+\/history\/\w+$/, 'editor'],
  // The fields each role may change are checked in the route, see settingsAllowed().
  ['PUT POST', /^\/api\/admin\/settings$/, 'editor'],

  ['GET POST', /^\/api\/notifications$/, 'admin'],
  ['PATCH DELETE', /^\/api\/notifications\/[\w-]+$/, 'admin'],
  ['POST', /^\/api\/notifications\/[\w-]+\/test$/, 'admin'],
  ['GET', /^\/api\/push\/key$/, 'admin'],
  ['POST', /^\/api\/push\/subscribe$/, 'admin'],
];

const EDITOR_FIELDS = ['serviceAppearance', 'checkInterval', 'workersPlan'];
// Custom CSS and JavaScript run for every visitor, the owner too, so they stay with the owner.
const ADMIN_FIELDS = [...EDITOR_FIELDS, 'baseUrl', 'brandName', 'brandNameFa', 'brandLogoUrl', 'brandColor', 'faviconUrl',
  'downTemplate', 'recoveryTemplate', 'confirmDown', 'reminderMinutes', 'globalpingToken'];

export function settingsAllowed(role: Role, body: unknown): boolean {
  if (role === 'owner') return true;
  const fields = role === 'admin' ? ADMIN_FIELDS : role === 'editor' ? EDITOR_FIELDS : [];
  return Object.keys((body as object) ?? {}).every((key) => fields.includes(key));
}

export function roleFor(method: string, path: string): Role {
  const verb = method === 'HEAD' ? 'GET' : method;
  return RULES.find(([methods, pattern]) => methods.split(' ').includes(verb) && pattern.test(path))?.[2] ?? 'owner';
}

/** Runs before every route: an answer here means the signed-in account may not do this. */
export async function denied(request: Request, env: Env): Promise<Response | undefined> {
  const { pathname } = new URL(request.url);
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch { /* checked as sent */ }
  if (!/^\/+api(\/|$)/i.test(path)) return;
  let session;
  try {
    session = await new AuthService(env).session(request.headers.get('cookie') ?? undefined);
  } catch {
    return ResponseHelper.error('Could not check your access. Try again.', 503);
  }
  if (!session || session.role === 'owner') return;
  if (RANK[session.role] >= RANK[roleFor(request.method, path)]) return;
  return ResponseHelper.error('Your account does not have access to this.', 403);
}
