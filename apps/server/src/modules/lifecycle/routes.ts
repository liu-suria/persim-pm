/** Lifecycle domain routes aggregator. */
import type { FastifyInstance } from 'fastify';
import { registerCharterRoutes } from './charter-routes.js';
import { registerBacklogRoutes } from './backlog-routes.js';
import { registerRetroRoutes } from './retro-routes.js';

export async function registerLifecycleRoutes(app: FastifyInstance): Promise<void> {
  await registerCharterRoutes(app);
  await registerBacklogRoutes(app);
  await registerRetroRoutes(app);
}
