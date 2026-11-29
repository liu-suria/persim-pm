import type { FastifyInstance } from 'fastify';
export * from './knowledge-service.js';
export { BUILTIN_KNOWLEDGE_RULES, isBuiltinKnowledgeRule } from './product-methods.js';
import { registerKnowledgeRuleRoutes } from './rules-routes.js';
import { registerIntegrationRoutes } from './integrations-routes.js';
import { registerAuditLogRoutes } from './audit-routes.js';
import { registerMethodReplayRoutes } from './method-replays.js';
import { registerLessonRoutes } from './lessons-routes.js';
import { registerSkillDocRoutes } from './skill-doc-routes.js';

// v2.7.10: split per concern (rules / integrations / audit logs / lessons / skill doc).
export async function registerKnowledgeRoutes(app: FastifyInstance): Promise<void> {
  await registerKnowledgeRuleRoutes(app);
  await registerIntegrationRoutes(app);
  await registerAuditLogRoutes(app);
  await registerLessonRoutes(app);
  registerMethodReplayRoutes(app);
  await registerSkillDocRoutes(app);
}
