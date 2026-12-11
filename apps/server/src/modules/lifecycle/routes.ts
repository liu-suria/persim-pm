/** Lifecycle domain routes aggregator. */
import type { FastifyInstance } from 'fastify';
import { registerCharterRoutes } from './charter-routes.js';
import { registerBacklogRoutes } from './backlog-routes.js';
import { registerRetroRoutes } from './retro-routes.js';
import { registerTrackingRoutes } from './tracking-routes.js';
import { registerInsightsRoutes } from './insights-routes.js';
import { registerLaunchReadinessRoutes } from './launch-readiness-routes.js';

export async function registerLifecycleRoutes(app: FastifyInstance): Promise<void> {
  await registerCharterRoutes(app);
  await registerBacklogRoutes(app);
  await registerRetroRoutes(app);
  await registerTrackingRoutes(app);
  await registerInsightsRoutes(app);
  await registerLaunchReadinessRoutes(app);
}
