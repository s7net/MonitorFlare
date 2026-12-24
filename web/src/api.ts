import { levelOf, type Access, type Area, type Role } from '../../src/shared/access';

export interface Boot {
  view: 'status' | 'uptime' | 'incidents' | 'incident' | 'service' | 'password' | 'notfound' | 'forbidden' | 'login' | 'admin';
  /** Only on the panel and its sign-in page. */
  adminPath: string;
  serviceId?: string;
  incidentId?: string;
  /** Who is signed in to the panel. */
  me?: { role: Role; access?: Access; name: string; since?: string; avatar?: string };
  /** On the sign-in page: a passkey works on this address. */
  passkey?: boolean;
  /** Build that served this page (missing on releases before it was added). */
  build?: string;
}

export const boot: Boot = (window as any).__MF__ ?? { view: 'status', adminPath: '/manage-x7k9' };

// These only decide what the panel shows; the server checks every request itself.
export const isOwner = !boot.me || boot.me.role === 'owner';
export const canSee = (area: Area) => isOwner || levelOf(boot.me, area) > 0;
export const canEdit = (area: Area) => isOwner || levelOf(boot.me, area) === 2;

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// The API mixes plain JSON, { success, data } and { success: false, error }; normalize errors here.
export async function api<T = any>(path: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...init } = options;
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...init.headers } : init.headers,
    body: json !== undefined ? JSON.stringify(json) : init.body,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok || (data && typeof data === 'object' && data.success === false)) {
    const message = (data && (data.error || data.message)) || (typeof data === 'string' && data) || `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function setAuthCookie(token: string) {
  document.cookie = `auth=${token};path=/;max-age=86400;SameSite=Strict` + (location.protocol === 'https:' ? ';Secure' : '');
}

/** Runs `load` now and every `ms` while the tab is visible; a hidden tab waits and catches up when shown. */
export function poll(load: () => unknown, ms: number): () => void {
  let last = 0;
  const run = () => { last = Date.now(); void load(); };
  const tick = () => { if (!document.hidden) run(); };
  const shown = () => { if (!document.hidden && Date.now() - last >= ms) run(); };
  run();
  const timer = setInterval(tick, ms);
  document.addEventListener('visibilitychange', shown);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', shown); };
}
