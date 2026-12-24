import { createApp } from './app';
import { denied } from '@/modules/auth/access';
import { HealthScheduler } from '@/modules/health';
import { liveStatus, withPublicCache } from '@/shared/public-cache';
import type { Env } from '@/shared/types';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const handle = async (r: Request) => await denied(r, env) ?? createApp(env).handle(r);
    if (request.method === 'GET' && new URL(request.url).pathname === '/api/live') return liveStatus(request, handle);
    return withPublicCache(request, () => handle(request));
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const scheduler = new HealthScheduler(env);
    ctx.waitUntil(scheduler.run());
  },
};
