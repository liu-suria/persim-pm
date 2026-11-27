import type { FastifyInstance } from 'fastify';
import { registerDevTokenRoutes } from './dev-token-routes.js';
import { registerDictionaryRoutes } from './dictionaries-routes.js';
import { registerEndpointConfigRoutes } from './endpoints-routes.js';
import { registerMemberRoutes } from './members-routes.js';
import { registerSpecRoutes } from './specs-routes.js';
import { registerStatusConfigRoutes } from './status-routes.js';

// v2.7.7: the former 1,260-line module is split per concern; shared helpers live in
// config-shared.ts. Re-exports keep existing importers (auth, review, notifications…) working.
export {
  MEMBER_COOKIE_NAME,
  verifyMemberCookie,
  type DevTokenTrack,
  type MemberScopeType,
  type MemberSessionPayload,
  type ProjectMemberRole
} from './config-shared.js';

export async function registerProjectConfigRoutes(app: FastifyInstance): Promise<void> {
  await registerMemberRoutes(app);
  await registerEndpointConfigRoutes(app);
  await registerSpecRoutes(app);
  await registerDevTokenRoutes(app);
  await registerStatusConfigRoutes(app);
  await registerDictionaryRoutes(app);
}
