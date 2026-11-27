import type { FastifyInstance } from 'fastify';
import type { AuditLogsListResponse } from '@persim/shared';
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

export async function registerAuditLogRoutes(app: FastifyInstance): Promise<void> {
  // ── 3. Audit Logs ───────────────────────────────────────────────────────────

  app.get<{
    Querystring: { limit?: string; projectId?: string };
  }>('/api/audit-logs', async request => {
    const rawLimit = Number(request.query?.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
    const projectId = request.query?.projectId?.trim();

    const rows = projectId
      ? (app.db
          .prepare(
            `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
             FROM audit_logs
             WHERE project_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(projectId, limit) as unknown as AuditLogRow[])
      : (app.db
          .prepare(
            `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
             FROM audit_logs
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(limit) as unknown as AuditLogRow[]);

    return { logs: rows.map(mapAuditRow) } satisfies AuditLogsListResponse;
  });
}
