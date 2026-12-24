import { Elysia } from 'elysia';
import { AuthService } from '../auth/service';
import { ResponseHelper } from '@/shared/response';
import { getJson, setJson } from '@/shared/kv';
import type { Env } from '@/shared/types';

export interface MaintenanceWindow {
  id: string;
  title: string;
  /** With the marks of src/shared/rich-text.ts. */
  message: string;
  startAt: string;
  endAt: string;
  /** Empty means every service. */
  serviceIds: string[];
}

const KEY = 'maintenance_windows';
const DAY = 24 * 60 * 60 * 1000;

export const listWindows = (db: D1Database) => getJson<MaintenanceWindow[]>(db, KEY, []);

export function activeWindowFor(windows: MaintenanceWindow[], serviceId: string, now = Date.now()) {
  return windows.find(
    (w) =>
      Date.parse(w.startAt) <= now &&
      now < Date.parse(w.endAt) &&
      (w.serviceIds.length === 0 || w.serviceIds.includes(serviceId)),
  );
}

/** Validates admin input; throws with a message the UI can show. */
export function parseWindows(input: unknown): MaintenanceWindow[] {
  if (!Array.isArray(input)) throw new Error('Expected a list of maintenance windows');
  return input.map((raw: any, i) => {
    const title = String(raw?.title ?? '').trim().slice(0, 200);
    const start = Date.parse(raw?.startAt);
    const end = Date.parse(raw?.endAt);
    if (!title) throw new Error(`Window ${i + 1}: title is required`);
    if (Number.isNaN(start) || Number.isNaN(end)) throw new Error(`Window ${i + 1}: start and end must be valid dates`);
    if (end <= start) throw new Error(`Window ${i + 1}: end must be after start`);
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : crypto.randomUUID(),
      title,
      message: String(raw?.message ?? '').slice(0, 5000),
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString(),
      serviceIds: Array.isArray(raw?.serviceIds) ? raw.serviceIds.filter((s: unknown) => typeof s === 'string') : [],
    };
  });
}

export const maintenanceRoutes = new Elysia({ prefix: '/api' })
  // Public: windows in progress or starting within 14 days.
  .get('/maintenance', async ({ store }) => {
    const env = store as unknown as Env;
    const now = Date.now();
    const windows = await listWindows(env.DB);
    return windows
      .filter((w) => Date.parse(w.endAt) > now && Date.parse(w.startAt) < now + 14 * DAY)
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  })

  .get('/admin/maintenance', async ({ store, headers }) => {
    const env = store as unknown as Env;
    if (!(await new AuthService(env).verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return listWindows(env.DB);
  })

  .put('/admin/maintenance', async ({ store, headers, body }) => {
    const env = store as unknown as Env;
    if (!(await new AuthService(env).verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    try {
      // Windows that ended over 30 days ago are dropped so the list stays small.
      const windows = parseWindows(body).filter((w) => Date.parse(w.endAt) > Date.now() - 30 * DAY);
      await setJson(env.DB, KEY, windows);
      return windows;
    } catch (err: any) {
      return ResponseHelper.error(err.message || 'Invalid maintenance windows', 400);
    }
  });
