import { Elysia } from 'elysia';
import { AuthService } from '../auth/service';
import { NotificationRepository } from '../notifications/repository';
import { NotificationService } from '../notifications/service';
import { SettingsRepository } from '../settings/repository';
import { createDatabase } from '@/shared/database';
import { AppError } from '@/shared/errors';
import { ResponseHelper } from '@/shared/response';
import type { Env } from '@/shared/types';
import { AgentsService } from './agents';
import { NodesService } from './service';
import { LIVE_SECONDS, NODE_VERSION } from '@/shared/node-metrics';

const signedIn = (store: unknown, cookie?: string) => new AuthService(store as Env).verifyCookie(cookie);
const nodes = (store: unknown) => new NodesService((store as Env).DB);
const refused = (err: unknown) => (err instanceof AppError ? ResponseHelper.error(err.message, 400) : ResponseHelper.error('Could not save the server', 500));

export const nodeRoutes = new Elysia({ prefix: '/api' })
  // From the servers themselves, with their own token.
  .post('/node/report', async ({ store, request, body }) => {
    const env = store as unknown as Env;
    const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return new Response('Invalid token', { status: 401 });
    const db = createDatabase(env.DB);
    const settings = await new SettingsRepository(db).getAllSettings();
    const service = new NodesService(env.DB, new NotificationService(new NotificationRepository(db), env, settings), settings.baseUrl || '');
    const { status, text } = await service.receive(token, String(body ?? ''), request.headers.get('cf-connecting-ip') ?? '');
    return new Response(text, { status });
  }, { parse: 'text' })

  // Held open until someone opens the server's page; then a reading every few seconds. See waitForViewer().
  .post('/node/live', async ({ store, request, body }) => {
    const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return new Response('Invalid token', { status: 401 });
    const { status, text } = await nodes(store).receiveLive(token, String(body ?? ''));
    return new Response(text, { status });
  }, { parse: 'text' })

  .get('/admin/agents', async ({ store, headers }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return new AgentsService((store as unknown as Env).DB).list();
  })

  .put('/admin/agents', async ({ store, headers, body }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    try { await new AgentsService((store as unknown as Env).DB).save(body); return { success: true }; } catch (err) { return refused(err); }
  })

  .get('/admin/nodes', async ({ store, headers }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    return { version: NODE_VERSION, now: Math.floor(Date.now() / 1000), nodes: await nodes(store).list() };
  })

  .get('/admin/nodes/:id', async ({ store, headers, params, query }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const hours = [1, 6, 24, 168, 720].find((h) => h === Number(query.hours)) ?? 24;
    const history = await nodes(store).history(params.id, hours);
    return history ? new Response(history, { headers: { 'Content-Type': 'application/json' } }) : ResponseHelper.error('Server not found', 404);
  })

  .get('/admin/nodes/:id/live', async ({ store, headers, params, query }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    if (query.every === '0') return nodes(store).unwatch(params.id);
    return (await nodes(store).live(params.id, LIVE_SECONDS.find((s) => s === Number(query.every)))) ?? ResponseHelper.error('Server not found', 404);
  })

  .post('/admin/nodes', async ({ store, headers, body }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    try { return await nodes(store).create(body); } catch (err) { return refused(err); }
  })

  .put('/admin/nodes/:id', async ({ store, headers, params, body }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    try {
      return (await nodes(store).update(params.id, body)) ? { success: true } : ResponseHelper.error('Server not found', 404);
    } catch (err) { return refused(err); }
  })

  .post('/admin/nodes/:id/token', async ({ store, headers, params }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    const token = await nodes(store).renew(params.id);
    return token ? { token } : ResponseHelper.error('Server not found', 404);
  })

  .delete('/admin/nodes/:id', async ({ store, headers, params }) => {
    if (!(await signedIn(store, headers.cookie))) return ResponseHelper.error('Unauthorized', 401);
    await nodes(store).remove(params.id);
    return { success: true };
  });
