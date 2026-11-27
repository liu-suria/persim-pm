import type { FastifyInstance } from 'fastify';
import { registerDevTokenRoutes } from './dev-token-routes.js';
import { registerDictionaryRoutes } from './dictionaries-routes.js';
import { registerEndpointConfigRoutes } from './endpoints-routes.js';
import { registerMemberRoutes } from './members-routes.js';
import { registerSpecRoutes } from './specs-routes.js';
import { registerStatusConfigRoutes } from './status-routes.js';

export async function registerProjectConfigRoutes(app: FastifyInstance): Promise<void> {
  await registerMemberRoutes(app);
  await registerEndpointConfigRoutes(app);
  await registerSpecRoutes(app);
  await registerDevTokenRoutes(app);
  await registerStatusConfigRoutes(app);
  await registerDictionaryRoutes(app);
}
