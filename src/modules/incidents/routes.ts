import { updateHash } from '@/shared/update-hash';
import { Elysia } from 'elysia';
import { createDatabase } from '@/shared/database';
import { IncidentsRepository } from './repository';
import { IncidentUpdates, STAGES, type Stage } from './updates';
import { AuthService } from '../auth/service';
import { plainText } from '@/shared/rich-text';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';
import { brandOf, iconOf, notifyVisitors } from '../notifications/providers/webpush';
import { SettingsRepository } from '../settings/repository';

const STAGE_FA: Record<Stage, string> = {
  outage: 'قطعی کامل', disrupted: 'دچار اختلال', degraded: 'کند یا ناپایدار', investigating: 'در حال بررسی', identified: 'علت پیدا شد',
  fixing: 'در حال رفع', partial: 'بخشی برطرف شد', monitoring: 'زیر نظر', maintenance: 'در حال تعمیرات', resolved: 'برطرف شد',
};

/** Tells subscribed visitors about an announcement; a failed push never fails the admin's request. */
async function pushAnnouncement(env: Env, incidentId: string, title: string, stage: Stage, message: string, updateId?: string) {
  message = plainText(message);
  try {
    const settings = await new SettingsRepository(createDatabase(env.DB)).getAllSettings();
    const baseUrl = settings.baseUrl || '';
    const base = baseUrl.replace(/\/$/, '');
    await notifyVisitors(env.DB, baseUrl, {
      title: brandOf(settings),
      body: `${title} · ${STAGE_FA[stage]}\n${message.length > 160 ? message.slice(0, 157) + '…' : message}`,
      icon: iconOf(settings),
      url: `${base}/incidents/${incidentId}${updateId ? '#' + updateHash(updateId) : ''}`,
    });
  } catch (err) {
    console.error('[Push] Announcement push failed:', err);
  }
}

/** Affected service ids from a request body: strings only, at most 200. */
const serviceIdsOf = (body: unknown): string[] => {
  const ids = (body as { serviceIds?: unknown })?.serviceIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 200) : [];
};

export const incidentRoutes = new Elysia({ prefix: '/api' })
  .derive(({ store }) => {
    const env = store as unknown as Env;
    const db = createDatabase(env.DB);
    const incidentsRepo = new IncidentsRepository(db);
    const authService = new AuthService(env);
    return { incidentsRepo, authService, timeline: new IncidentUpdates(env.DB) };
  })

  // Public: pinned incidents (is_active) shown under the overall status.
  .get('/incidents', async ({ incidentsRepo, timeline }) => timeline.attach(await incidentsRepo.getActiveIncidents()))

  // Public: everything not pinned, newest first.
  .get('/incidents/history', async ({ incidentsRepo, timeline }) => {
    const incidents = await incidentsRepo.getAllIncidents();
    return timeline.attach(incidents.filter(i => !i.isActive && +i.startAt <= Date.now()).slice(0, 200));
  })

  // Admin: Get all incidents (active & past)
  .get('/admin/incidents', async ({ headers, incidentsRepo, authService, timeline }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);
    return timeline.attach(await incidentsRepo.getAllIncidents());
  })

  // Public: one incident and its timeline, for its own page.
  .get('/incidents/:id', async ({ params, incidentsRepo, timeline }) => {
    const incident = await incidentsRepo.getIncident(params.id);
    if (!incident || +incident.startAt > Date.now()) return ResponseHelper.error('Incident not found', 404);
    return (await timeline.attach([incident]))[0];
  })

  // Admin: post a status update to the timeline.
  .post('/incidents/:id/updates', async ({ headers, params, body, store, incidentsRepo, authService, timeline }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { status, message } = (body ?? {}) as { status?: string; message?: string };
    if (!STAGES.includes(status as Stage)) return ResponseHelper.error('Choose a status for the update', 400);
    if (!message?.trim()) return ResponseHelper.error('Write what changed', 400);
    const found = await incidentsRepo.getIncident(params.id);
    if (!found) return ResponseHelper.error('Incident not found', 404);
    const [incident] = await timeline.attach([found]);
    const now = new Date();
    const updateId = crypto.randomUUID();
    // An incident from before timelines keeps its original message as the first entry.
    const legacy = incident.updates.length === 1 && incident.updates[0].id === incident.id
      ? [timeline.add(incident.id, incident.updates[0].status, incident.message, new Date(incident.startAt))] : [];
    await timeline.run([...legacy, timeline.add(params.id, status as Stage, message.trim(), now, updateId), timeline.setEnd(params.id, status as Stage, now)]);
    await pushAnnouncement(store as unknown as Env, incident.id, incident.title, status as Stage, message.trim(), updateId);
    return { success: true };
  })

  // Admin: correct an update already on the timeline.
  .put('/incidents/:id/updates/:updateId', async ({ headers, params, body, incidentsRepo, authService, timeline }) => {
    if (!(await authService.verifyCookie(headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const { status, message } = (body ?? {}) as { status?: string; message?: string };
    if (!STAGES.includes(status as Stage)) return ResponseHelper.error('Choose a status for the update', 400);
    if (!message?.trim()) return ResponseHelper.error('Write what changed', 400);
    const found = await incidentsRepo.getIncident(params.id);
    if (!found) return ResponseHelper.error('Incident not found', 404);
    const [incident] = await timeline.attach([found]);
    const update = incident.updates.find((u) => u.id === params.updateId);
    if (!update) return ResponseHelper.error('Update not found', 404);
    // An incident from before timelines has no stored rows yet; store its one entry with the new text.
    const write = update.id === incident.id
      ? timeline.add(incident.id, status as Stage, message.trim(), new Date(incident.startAt))
      : timeline.change(incident.id, update.id, status as Stage, message.trim());
    const latest = incident.updates[incident.updates.length - 1].id === update.id;
    await timeline.run([write, ...(latest ? [timeline.setEnd(incident.id, status as Stage, update.createdAt)] : [])]);
    return { success: true };
  })

  // Admin: Create incident banner
  .post('/incidents', async ({ headers, body, store, incidentsRepo, authService, timeline }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      const status = STAGES.includes((body as any)?.status) ? (body as any).status as Stage : 'investigating';
      const incident = await incidentsRepo.createIncident(body as any);
      await timeline.run([timeline.add(incident.id, status, incident.message, incident.startAt), timeline.setEnd(incident.id, status, incident.startAt),
        ...timeline.setAffected(incident.id, serviceIdsOf(body))]);
      // Scheduled announcements stay quiet until they are shown on the page.
      if (+new Date(incident.startAt) <= Date.now()) await pushAnnouncement(store as unknown as Env, incident.id, incident.title, status, incident.message);
      return { success: true, incident };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Error creating incident', 400);
    }
  })

  // Admin: Update incident banner
  .put('/incidents/:id', async ({ headers, params, body, incidentsRepo, authService, timeline }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      await incidentsRepo.updateIncident(params.id, body as any);
      if (Array.isArray((body as any)?.serviceIds)) await timeline.run(timeline.setAffected(params.id, serviceIdsOf(body)));
      return { success: true };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Error updating incident', 400);
    }
  })

  // Admin: Delete incident banner
  .delete('/incidents/:id', async ({ headers, params, incidentsRepo, authService, timeline }) => {
    const isAdmin = await authService.verifyCookie(headers.cookie);
    if (!isAdmin) return ResponseHelper.error('Unauthorized', 401);

    try {
      await incidentsRepo.deleteIncident(params.id);
      await timeline.run(timeline.remove(params.id));
      return { success: true };
    } catch (err) {
      return ResponseHelper.error(err instanceof Error ? err.message : 'Error deleting incident', 400);
    }
  });
