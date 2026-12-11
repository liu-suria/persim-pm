/** Voice of Customer (VOC) Insights service & REST routes (strictly internal workbench-only). */
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { InsightSourceChannel, ProjectCustomerInsight } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { CommandError, refuse } from '../../utils/command.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export interface ListCustomerInsightsOpts {
  sourceChannel?: InsightSourceChannel;
  linkedRequirementId?: string;
  linkedBacklogId?: string;
}

export interface CreateCustomerInsightInput {
  sourceChannel?: InsightSourceChannel;
  actorRole?: string;
  verbatimQuote?: string;
  painSummary?: string;
  linkedBacklogId?: string | null;
  linkedRequirementId?: string | null;
}

export interface UpdateCustomerInsightInput {
  sourceChannel?: InsightSourceChannel;
  actorRole?: string;
  verbatimQuote?: string;
  painSummary?: string;
  linkedBacklogId?: string | null;
  linkedRequirementId?: string | null;
}

const VALID_CHANNELS = new Set<InsightSourceChannel>([
  'support',
  'interview',
  'store',
  'analytics',
  'competitor',
]);

interface InsightRow {
  id: string;
  project_id: string;
  source_channel: InsightSourceChannel;
  actor_role: string;
  verbatim_quote: string;
  pain_summary: string;
  linked_backlog_id: string | null;
  linked_requirement_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

function rowToInsight(row: InsightRow): ProjectCustomerInsight {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceChannel: row.source_channel,
    actorRole: row.actor_role,
    verbatimQuote: row.verbatim_quote,
    painSummary: row.pain_summary,
    linkedBacklogId: row.linked_backlog_id,
    linkedRequirementId: row.linked_requirement_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateLinkedRequirement(
  db: DatabaseSync,
  projectId: string,
  requirementId: string | null
): void {
  if (!requirementId) return;
  const req = db
    .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
    .get(requirementId, projectId);
  if (!req) {
    refuse('关联的需求不存在或不属于当前项目', 400);
  }
}

export function listCustomerInsights(
  db: DatabaseSync,
  projectId: string,
  opts: ListCustomerInsightsOpts = {}
): ProjectCustomerInsight[] {
  const clauses: string[] = ['project_id = ?'];
  const params: string[] = [projectId];
  if (opts.sourceChannel) {
    if (!VALID_CHANNELS.has(opts.sourceChannel)) {
      refuse('无效的客户反馈来源渠道', 400);
    }
    clauses.push('source_channel = ?');
    params.push(opts.sourceChannel);
  }
  if (opts.linkedRequirementId) {
    clauses.push('linked_requirement_id = ?');
    params.push(opts.linkedRequirementId);
  }
  if (opts.linkedBacklogId) {
    clauses.push('linked_backlog_id = ?');
    params.push(opts.linkedBacklogId);
  }
  const rows = db
    .prepare(
      `SELECT * FROM project_customer_insights
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC`
    )
    .all(...params) as unknown as InsightRow[];
  return rows.map(rowToInsight);
}

export function createCustomerInsight(
  db: DatabaseSync,
  projectId: string,
  input: CreateCustomerInsightInput,
  actor: string
): ProjectCustomerInsight {
  const sourceChannel = (input.sourceChannel ?? 'interview') as InsightSourceChannel;
  if (!VALID_CHANNELS.has(sourceChannel)) {
    refuse('无效的客户反馈来源渠道', 400);
  }
  const verbatimQuote = String(input.verbatimQuote ?? '').trim().slice(0, 4000);
  if (!verbatimQuote) {
    refuse('客户原话 (verbatimQuote) 不能为空', 400);
  }
  const actorRole = String(input.actorRole ?? '').trim().slice(0, 120);
  const painSummary = String(input.painSummary ?? '').trim().slice(0, 1000);
  const linkedBacklogId = input.linkedBacklogId ? String(input.linkedBacklogId).trim().slice(0, 120) : null;
  const linkedRequirementId = input.linkedRequirementId
    ? String(input.linkedRequirementId).trim().slice(0, 120)
    : null;
  validateLinkedRequirement(db, projectId, linkedRequirementId);

  const id = createId('ins');
  const now = nowIso();
  db.prepare(
    `INSERT INTO project_customer_insights (
       id, project_id, source_channel, actor_role, verbatim_quote, pain_summary,
       linked_backlog_id, linked_requirement_id, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    projectId,
    sourceChannel,
    actorRole,
    verbatimQuote,
    painSummary,
    linkedBacklogId,
    linkedRequirementId,
    actor.slice(0, 80),
    now,
    now
  );
  logAudit(db, {
    projectId,
    actor,
    action: 'customer_insight.create',
    entityType: 'customer_insight',
    entityId: id,
    payload: { sourceChannel },
  });
  const row = db
    .prepare('SELECT * FROM project_customer_insights WHERE id = ?')
    .get(id) as unknown as InsightRow;
  return rowToInsight(row);
}

export function updateCustomerInsight(
  db: DatabaseSync,
  projectId: string,
  insightId: string,
  input: UpdateCustomerInsightInput,
  actor: string
): ProjectCustomerInsight {
  const existing = db
    .prepare('SELECT * FROM project_customer_insights WHERE id = ? AND project_id = ?')
    .get(insightId, projectId) as InsightRow | undefined;
  if (!existing) {
    refuse('客户洞察记录不存在', 404);
  }

  const sourceChannel = (input.sourceChannel ?? existing.source_channel) as InsightSourceChannel;
  if (!VALID_CHANNELS.has(sourceChannel)) {
    refuse('无效的客户反馈来源渠道', 400);
  }
  const verbatimQuote =
    input.verbatimQuote !== undefined
      ? String(input.verbatimQuote).trim().slice(0, 4000)
      : existing.verbatim_quote;
  if (!verbatimQuote) {
    refuse('客户原话 (verbatimQuote) 不能为空', 400);
  }
  const actorRole =
    input.actorRole !== undefined ? String(input.actorRole).trim().slice(0, 120) : existing.actor_role;
  const painSummary =
    input.painSummary !== undefined ? String(input.painSummary).trim().slice(0, 1000) : existing.pain_summary;
  const linkedBacklogId =
    input.linkedBacklogId !== undefined
      ? input.linkedBacklogId
        ? String(input.linkedBacklogId).trim().slice(0, 120)
        : null
      : existing.linked_backlog_id;
  const linkedRequirementId =
    input.linkedRequirementId !== undefined
      ? input.linkedRequirementId
        ? String(input.linkedRequirementId).trim().slice(0, 120)
        : null
      : existing.linked_requirement_id;
  validateLinkedRequirement(db, projectId, linkedRequirementId);

  const now = nowIso();
  db.prepare(
    `UPDATE project_customer_insights
     SET source_channel = ?, actor_role = ?, verbatim_quote = ?, pain_summary = ?,
         linked_backlog_id = ?, linked_requirement_id = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  ).run(
    sourceChannel,
    actorRole,
    verbatimQuote,
    painSummary,
    linkedBacklogId,
    linkedRequirementId,
    now,
    insightId,
    projectId
  );
  logAudit(db, {
    projectId,
    actor,
    action: 'customer_insight.update',
    entityType: 'customer_insight',
    entityId: insightId,
    payload: { sourceChannel },
  });
  const row = db
    .prepare('SELECT * FROM project_customer_insights WHERE id = ?')
    .get(insightId) as unknown as InsightRow;
  return rowToInsight(row);
}

export function deleteCustomerInsight(
  db: DatabaseSync,
  projectId: string,
  insightId: string
): boolean {
  const res = db
    .prepare('DELETE FROM project_customer_insights WHERE id = ? AND project_id = ?')
    .run(insightId, projectId);
  return Number(res.changes) > 0;
}

export async function registerInsightsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string };
    Querystring: {
      sourceChannel?: InsightSourceChannel;
      linkedRequirementId?: string;
      linkedBacklogId?: string;
    };
  }>('/api/projects/:id/insights', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    try {
      const insights = listCustomerInsights(app.db, project.id, {
        sourceChannel: request.query?.sourceChannel || undefined,
        linkedRequirementId: request.query?.linkedRequirementId || undefined,
        linkedBacklogId: request.query?.linkedBacklogId || undefined,
      });
      return { insights };
    } catch (err) {
      if (err instanceof CommandError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string }; Body: CreateCustomerInsightInput }>(
    '/api/projects/:id/insights',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      try {
        const insight = createCustomerInsight(
          app.db,
          project.id,
          request.body ?? {},
          workbenchActor(request)
        );
        return reply.code(201).send({ insight });
      } catch (err) {
        if (err instanceof CommandError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.patch<{ Params: { id: string; insightId: string }; Body: UpdateCustomerInsightInput }>(
    '/api/projects/:id/insights/:insightId',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      try {
        const insight = updateCustomerInsight(
          app.db,
          project.id,
          request.params.insightId,
          request.body ?? {},
          workbenchActor(request)
        );
        return { insight };
      } catch (err) {
        if (err instanceof CommandError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.delete<{ Params: { id: string; insightId: string } }>(
    '/api/projects/:id/insights/:insightId',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      const deleted = deleteCustomerInsight(app.db, project.id, request.params.insightId);
      if (!deleted) return reply.code(404).send({ error: '客户洞察记录不存在' });
      return { ok: true };
    }
  );
}
