import { AuthService, type Session } from './service';
import { levelOf, type Area, type Level } from '@/shared/access';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';

/** One of these sections at this level, or null for everyone with an account. */
type Need = [areas: Area[], level: Level] | null;

// What an admin account may call. Anything not listed here belongs to the owner, so a new
// route stays closed to accounts until it is added on purpose.
const RULES: [methods: string, path: RegExp, need: Need][] = [
  // Public routes, and the settings every section of the panel reads.
  ['GET', /^\/api\/(settings|version|uptime|services|incidents|incidents\/history|maintenance|live|push\/public-key|auth\/verify)$/, null],
  ['GET', /^\/api\/services\/[\w-]+(\/(hourly|checks))?$/, null],
  ['GET', /^\/api\/incidents\/[\w-]+$/, null],
  ['GET', /^\/api\/admin\/settings$/, null],
  ['POST', /^\/api\/auth\/(login|verify-2fa|passkey|passkey\/options|set-password)$/, null],
  ['POST', /^\/api\/auth\/renew$/, null],
  // Everyone's own password, where the route checks the current one, and picture.
  ['POST', /^\/api\/admin\/(password|avatar)$/, null],
  ['POST DELETE', /^\/api\/push\/visitors$/, null],
  ['GET POST PUT PATCH DELETE', /^\/api\/heartbeat\/[^/]+$/, null],

  // A server's report carries its own token.
  ['POST', /^\/api\/node\/(report|live)$/, null],
  ['GET', /^\/api\/admin\/nodes(\/[\w-]+(\/live)?)?$/, [['services'], 1]],
  ['POST', /^\/api\/admin\/nodes(\/[\w-]+\/token)?$/, [['services'], 2]],
  ['PUT DELETE', /^\/api\/admin\/nodes\/[\w-]+$/, [['services'], 2]],

  ['GET', /^\/api\/admin\/agents$/, [['services'], 1]],
  ['PUT', /^\/api\/admin\/agents$/, [['services'], 2]],

  ['GET', /^\/api\/admin\/(ssl|export\/csv)$/, [['services'], 1]],
  ['POST', /^\/api\/(services|admin\/test-check|admin\/ssl\/[\w-]+\/check)$/, [['services'], 2]],
  ['PUT DELETE', /^\/api\/services\/[\w-]+$/, [['services'], 2]],
  ['PUT', /^\/api\/admin\/(monitoring\/[\w-]+|service-order)$/, [['services'], 2]],
  ['DELETE', /^\/api\/admin\/monitoring\/[\w-]+\/history\/\w+$/, [['services'], 2]],

  ['PUT', /^\/api\/admin\/groups$/, [['groups'], 2]],

  ['GET', /^\/api\/admin\/incidents$/, [['incidents'], 1]],
  ['POST', /^\/api\/incidents(\/[\w-]+\/updates)?$/, [['incidents'], 2]],
  ['PUT DELETE', /^\/api\/incidents\/[\w-]+$/, [['incidents'], 2]],
  ['PUT', /^\/api\/incidents\/[\w-]+\/updates\/[\w-]+$/, [['incidents'], 2]],

  ['GET', /^\/api\/admin\/maintenance$/, [['maintenance'], 1]],
  ['PUT', /^\/api\/admin\/maintenance$/, [['maintenance'], 2]],

  // Someone who only looks gets the list without addresses and keys, see the route.
  ['GET', /^\/api\/notifications$/, [['notifications'], 1]],
  ['POST', /^\/api\/notifications(\/test|\/[\w-]+\/test)?$/, [['notifications'], 2]],
  ['PATCH DELETE', /^\/api\/notifications\/[\w-]+$/, [['notifications'], 2]],
  ['GET', /^\/api\/push\/key$/, [['notifications'], 2]],
  ['POST', /^\/api\/push\/subscribe$/, [['notifications'], 2]],

  ['POST DELETE', /^\/api\/admin\/alert-test$/, [['templates'], 2]],

  // Which fields each account may change is checked in the route, see settingsAllowed().
  ['PUT POST', /^\/api\/admin\/settings$/, [['services', 'templates', 'appearance'], 2]],
];

// The section each setting belongs to. Anything missing stays with the owner, such as custom CSS and
// JavaScript, which run for every visitor, the owner too.
const FIELDS: Record<string, Area> = {
  serviceAppearance: 'services', checkInterval: 'services', workersPlan: 'services',
  downTemplate: 'templates', recoveryTemplate: 'templates', confirmDown: 'templates', alertLang: 'templates', reminderMinutes: 'templates',
  baseUrl: 'appearance', brandName: 'appearance', brandNameFa: 'appearance', brandLogoUrl: 'appearance',
  brandColor: 'appearance', faviconUrl: 'appearance', globalpingToken: 'appearance',
};

export function settingsAllowed(session: Session, body: unknown): boolean {
  if (session.role === 'owner') return true;
  return Object.keys((body as object) ?? {}).every((key) => Object.hasOwn(FIELDS, key) && levelOf(session, FIELDS[key]) === 2);
}

function allowed(session: Session, method: string, path: string): boolean {
  if (session.role === 'owner') return true;
  const verb = method === 'HEAD' ? 'GET' : method;
  const rule = RULES.find(([methods, pattern]) => methods.split(' ').includes(verb) && pattern.test(path));
  if (!rule) return false;
  const need = rule[2];
  return !need || need[0].some((area) => levelOf(session, area) >= need[1]);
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
  if (!session || allowed(session, request.method, path)) return;
  return ResponseHelper.error('Your account does not have access to this.', 403);
}
