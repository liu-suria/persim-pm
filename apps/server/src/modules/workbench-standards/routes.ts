import { PUBLIC_SPEC_KIND_SQL } from '../../db/project-specs.js';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';

import { DEFAULT_WORKBENCH_STANDARDS, VALID_STANDARD_DIMENSIONS, ensureWorkbenchStandardsTable, listWorkbenchStandards, type WorkbenchStandardItem, type WorkbenchStandardDimension, type WorkbenchStandardRow } from './standards.js';

export async function registerWorkbenchStandardsRoutes(app: FastifyInstance): Promise<void> {
  ensureWorkbenchStandardsTable(app.db);

  // GET /api/workbench/standards
  app.get('/api/workbench/standards', async () => {
    return { standards: listWorkbenchStandards(app.db) };
  });

  type StandardUpdate = Partial<Pick<WorkbenchStandardItem, 'title' | 'summary' | 'markdown' | 'enabled'>> & {
    expectedUpdatedAt?: string;
  };

  function saveStandard(dim: WorkbenchStandardDimension, body: StandardUpdate, actor: string, reset = false) {
    return runTransaction(app.db, () => {
      const row = app.db.prepare('SELECT * FROM workbench_standards WHERE dimension = ?')
        .get(dim) as WorkbenchStandardRow | undefined;
      if (!row) throw Object.assign(new Error('Standard dimension not found'), { statusCode: 404 });
      if (body.expectedUpdatedAt == null || body.expectedUpdatedAt === '') {
        throw Object.assign(new Error('缺少规范更新时间，请刷新页面后再保存'), { statusCode: 428 });
      }
      if (body.expectedUpdatedAt !== row.updated_at) {
        throw Object.assign(new Error('该规范已被他人修改，请刷新后重试'), { statusCode: 409 });
      }
      const title = body.title === undefined ? row.title : String(body.title).trim() || row.title;
      const summary = body.summary === undefined ? row.summary : String(body.summary).trim();
      const markdown = body.markdown === undefined ? row.markdown : String(body.markdown);
      const enabled = body.enabled === undefined ? Boolean(row.enabled) : Boolean(body.enabled);
      // Each successful writer needs a fresh token, even within the same clock millisecond.
      const ts = new Date(Math.max(Date.now(), (Date.parse(row.updated_at) || 0) + 1)).toISOString();
      app.db.prepare(`UPDATE workbench_standards SET title=?, summary=?, markdown=?, enabled=?, updated_by=?, updated_at=?
        WHERE dimension=?`).run(title, summary, markdown, Number(enabled), actor, ts, dim);
      if (!reset) logAudit(app.db, {
        projectId: null, actor, action: 'workbench_standard.updated', entityType: 'workbench_standard',
        entityId: dim, payload: { title, enabled, length: markdown.length }
      });
      return { ok: true, standard: { dimension: dim, title, summary, markdown, enabled, updatedBy: actor, updatedAt: ts } };
    });
  }

  app.put<{ Params: { dimension: string }; Body: StandardUpdate }>(
    '/api/workbench/standards/:dimension', async (request, reply) => {
      const dim = request.params.dimension as WorkbenchStandardDimension;
      if (!VALID_STANDARD_DIMENSIONS.has(dim)) return reply.code(400).send({ error: 'Invalid standard dimension' });
      return saveStandard(dim, request.body ?? {}, workbenchActor(request));
    }
  );

  app.post<{ Params: { dimension: string }; Body: { expectedUpdatedAt?: string } }>(
    '/api/workbench/standards/:dimension/reset', async (request, reply) => {
      const def = DEFAULT_WORKBENCH_STANDARDS.find(d => d.dimension === request.params.dimension);
      if (!def) return reply.code(404).send({ error: 'Standard dimension not found' });
      return saveStandard(def.dimension, { ...def, enabled: true, expectedUpdatedAt: request.body?.expectedUpdatedAt },
        workbenchActor(request), true);
    }
  );

  // GET /api/projects/:id/effective-standards
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/effective-standards',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id, slug, name FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as
        | { id: string; slug: string; name: string }
        | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const standards = listWorkbenchStandards(app.db);
      const specCounts = app.db
        .prepare(
          `SELECT dimension, COUNT(*) AS cnt FROM project_standard_overrides s
           WHERE project_id=? AND kind IN (${PUBLIC_SPEC_KIND_SQL})
             AND (kind!='endpoint_theme' OR EXISTS (SELECT 1 FROM endpoints e WHERE e.project_id=s.project_id AND e.id=s.key))
           GROUP BY dimension`
        )
        .all(project.id);
      const counts = new Map(specCounts.map(row => [String(row.dimension), Number(row.cnt)]));

      return {
        project,
        standards: standards.map(s => ({
          ...s,
          projectOverrideCount: counts.get(s.dimension) ?? 0,
          projectOverrideSummary: `项目覆盖 ${counts.get(s.dimension) ?? 0} 项`,
        })),
      };
    }
  );
}
