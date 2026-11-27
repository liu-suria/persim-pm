import type { FastifyInstance } from 'fastify';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import {
  type AuditLogRow,
  BUILTIN_KNOWLEDGE_RULES,
  type IntegrationRow,
  type KnowledgeCategory,
  type KnowledgeRuleRow,
  type KnowledgeScope,
  type LessonStatus,
  type RuleVersionRow,
  SECRET_KEY_PATTERN,
  VALID_CATEGORIES,
  VALID_LESSON_STATUSES,
  VALID_SCOPES,
  type WorkOrderLessonRow,
  buildWorkbenchSkillMarkdown,
  ensureBaselineRuleVersion,
  mapAuditRow,
  mapIntegrationRow,
  mapLessonRow,
  mapRuleRow,
  mapRuleVersionRow,
  maskSecretString,
  maskSecretsDeep,
  pickConfigString,
  preserveMaskedSecrets,
  safeParseObject,
  snapshotRuleVersion,
} from './knowledge-service.js';

export * from './knowledge-service.js';
import { registerKnowledgeRuleRoutes } from './rules-routes.js';
import { registerIntegrationRoutes } from './integrations-routes.js';
import { registerAuditLogRoutes } from './audit-routes.js';
import { registerLessonRoutes } from './lessons-routes.js';
import { registerSkillDocRoutes } from './skill-doc-routes.js';

// v2.7.10: split per concern (rules / integrations / audit logs / lessons / skill doc).
export async function registerKnowledgeRoutes(app: FastifyInstance): Promise<void> {
  await registerKnowledgeRuleRoutes(app);
  await registerIntegrationRoutes(app);
  await registerAuditLogRoutes(app);
  await registerLessonRoutes(app);
  await registerSkillDocRoutes(app);
}
