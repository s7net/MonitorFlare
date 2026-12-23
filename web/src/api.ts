export interface Boot {
  view: 'status' | 'uptime' | 'incidents' | 'incident' | 'service' | 'login' | 'admin';
  adminPath: string;
  serviceId?: string;
  incidentId?: string;
  /** Build that served this page (missing on releases before it was added). */
  build?: string;
}

export const boot: Boot = (window as any).__MF__ ?? { view: 'status', adminPath: '/manage-x7k9' };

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
