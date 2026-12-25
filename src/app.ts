import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import { monitoringRoutes } from '@/modules/monitoring';
import { notificationRoutes, visitorPushRoutes } from '@/modules/notifications';
import { authRoutes } from '@/modules/auth';
import { settingsRoutes } from '@/modules/settings/routes';
import { incidentRoutes } from '@/modules/incidents/routes';
import { uiRoutes } from '@/modules/ui';
import { nodeRoutes } from '@/modules/nodes/routes';
import { nodeDownloads } from '@/modules/nodes/download';
import { maintenanceRoutes } from '@/modules/maintenance';
import type { Env } from '@/shared/types';
import { ensureStorage } from '@/shared/database/storage';

export const createApp = (env: Env) =>
  new Elysia({ aot: false, name: 'monitorflare' })
    // Object form: state('DB', obj) silently skips objects with no enumerable keys, which the current D1 binding is.
    .state({ DB: env.DB })
    .state('CF_API_TOKEN', env.CF_API_TOKEN || '')
    .state('ADMIN_PASSWORD', env.ADMIN_PASSWORD || '')
    .state('ADMIN_PASSWORD_HASH', env.ADMIN_PASSWORD_HASH || '')
    .state('SESSION_SECRET', env.SESSION_SECRET || '')
    .state('TELEGRAM_BOT_TOKEN', env.TELEGRAM_BOT_TOKEN || '')
    .state('TELEGRAM_CHAT_ID', env.TELEGRAM_CHAT_ID || '')
    .state('TELEGRAM_BACKUP_CHAT_ID', env.TELEGRAM_BACKUP_CHAT_ID || '')
    .onBeforeHandle(() => ensureStorage(env.DB))
    .use(cors({ credentials: true, origin: true }))
    .use(authRoutes)
    .use(monitoringRoutes)
    .use(visitorPushRoutes)
    .use(notificationRoutes)
    .use(settingsRoutes)
    .use(incidentRoutes)
    .use(maintenanceRoutes)
    .use(nodeRoutes)
    .use(nodeDownloads)
    .use(uiRoutes);
