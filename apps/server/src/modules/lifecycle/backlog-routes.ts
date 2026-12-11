/** Idempotent Backlog Promotion & RICE Scoring routes. */
import type { FastifyInstance } from 'fastify';
import { allocateNextRequirementCode, createId, nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

const VALID_BACKLOG_SOURCES = new Set(['manual', 'retrospective', 'annotation', 'dev_issue']);

function computeRice(reach: number, impact: number, confidence: number, effort: number): number {
  const r = Math.max(0, Number.isFinite(reach) ? reach : 1);
  const i = Math.max(0, Number.isFinite(impact) ? impact : 1);
  const c = Math.max(0, Math.min(1, Number.isFinite(confidence) ? confidence : 0.8));
  const e = Math.max(0.1, Number.isFinite(effort) ? effort : 1);
  return Math.round(((r * i * c) / e) * 100) / 100;
}

export async function registerBacklogRoutes(app: FastifyInstance): Promise<void> {
  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      summary?: string;
      sourceType?: string;
      sourceRefId?: string;
      riceReach?: number;
      riceImpact?: number;
      riceConfidence?: number;
      riceEffort?: number;
    };
  }>('/api/projects/:id/backlog/promote', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const title = String(request.body?.title ?? '').trim().slice(0, 160);
    if (!title) return reply.code(400).send({ error: '需求标题不能为空' });
    const sourceType = String(request.body?.sourceType ?? 'manual');
    if (!VALID_BACKLOG_SOURCES.has(sourceType)) {
      return reply.code(400).send({ error: '无效的需求来源类型' });
    }
    const sourceRefId = String(request.body?.sourceRefId ?? '').trim().slice(0, 160) || null;

    const outcome = runTransaction(app.db, () => {
      if (sourceRefId) {
        const existing = app.db
          .prepare(
            `SELECT r.id, r.code, r.title, r.status, r.deleted_at, m.rice_score
             FROM requirement_backlog_meta m
             JOIN requirements r ON r.id = m.requirement_id
             WHERE m.project_id = ? AND m.source_type = ? AND m.source_ref_id = ?`
          )
          .get(project.id, sourceType, sourceRefId) as
          | { id: string; code: string; title: string; status: string; deleted_at: string | null; rice_score: number }
          | undefined;
        if (existing) {
          if (existing.deleted_at) {
            return {
              trashed: true as const,
              requirement: { id: existing.id, code: existing.code, title: existing.title, status: existing.status, rice_score: existing.rice_score },
            };
          }
          return {
            trashed: false as const,
            deduplicated: true,
            requirement: { id: existing.id, code: existing.code, title: existing.title, status: existing.status, rice_score: existing.rice_score },
          };
        }
      }

      const reqId = createId('req');
      const code = allocateNextRequirementCode(app.db, project.id);
      const now = nowIso();
      const reach = Number(request.body?.riceReach ?? 1);
      const impact = Number(request.body?.riceImpact ?? 1);
      const confidence = Number(request.body?.riceConfidence ?? 0.8);
      const effort = Number(request.body?.riceEffort ?? 1);
      const score = computeRice(reach, impact, confidence, effort);

      app.db
        .prepare(
          `INSERT INTO requirements (id, project_id, code, title, summary, status, priority, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'draft', 'p1', ?, ?)`
        )
        .run(reqId, project.id, code, title, String(request.body?.summary ?? '').slice(0, 2000), now, now);

      app.db
        .prepare(
          `INSERT INTO requirement_backlog_meta (
             requirement_id, project_id, source_type, source_ref_id,
             rice_reach, rice_impact, rice_confidence, rice_effort, rice_score, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(reqId, project.id, sourceType, sourceRefId, reach, impact, confidence, effort, score, now, now);

      return {
        trashed: false as const,
        deduplicated: false,
        requirement: { id: reqId, code, title, status: 'draft', rice_score: score },
      };
    });

    if (outcome.trashed) {
      return reply.code(409).send({
        error: `该来源已关联需求 ${outcome.requirement.code}（目前在回收站中），请先恢复后再操作`,
        requirement: outcome.requirement,
        deleted: true,
      });
    }
    return reply.code(outcome.deduplicated ? 200 : 201).send({
      deduplicated: outcome.deduplicated,
      requirement: outcome.requirement,
    });
  });
}
