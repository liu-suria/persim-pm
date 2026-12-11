/** Project Charter, KPIs & Competitors routes (strictly internal workbench-only). */
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { readProjectContextPack } from './context-pack.js';

const VALID_KPI_STATUSES = new Set(['on_track', 'at_risk', 'achieved', 'paused']);

export async function registerCharterRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/projects/:id/charter', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const { charter, kpis, competitors } = readProjectContextPack(app.db, project.id);
    return { charter, kpis, competitors };
  });

  app.put<{
    Params: { id: string };
    Body: {
      vision?: string;
      problemStatement?: string;
      targetUsers?: string;
      nonGoals?: string;
      successSummary?: string;
      businessObjectives?: string;
      businessValue?: string;
      marketOpportunity?: string;
      valueProposition?: string;
      risksAssumptions?: string;
    };
  }>('/api/projects/:id/charter', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const body = request.body ?? {};
    const now = nowIso();
    const actor = workbenchActor(request);
    runTransaction(app.db, () => {
      const existing = app.db
        .prepare(
          `SELECT vision, problem_statement, target_users, non_goals, success_summary,
                  business_objectives, business_value, market_opportunity, value_proposition, risks_assumptions
           FROM project_charters WHERE project_id = ?`
        )
        .get(project.id) as
        | {
            vision: string;
            problem_statement: string;
            target_users: string;
            non_goals: string;
            success_summary: string;
            business_objectives: string;
            business_value: string;
            market_opportunity: string;
            value_proposition: string;
            risks_assumptions: string;
          }
        | undefined;
      app.db
        .prepare(
          `INSERT INTO project_charters (
             project_id, vision, problem_statement, target_users, non_goals, success_summary,
             business_objectives, business_value, market_opportunity, value_proposition, risks_assumptions,
             updated_by, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET
             vision = excluded.vision,
             problem_statement = excluded.problem_statement,
             target_users = excluded.target_users,
             non_goals = excluded.non_goals,
             success_summary = excluded.success_summary,
             business_objectives = excluded.business_objectives,
             business_value = excluded.business_value,
             market_opportunity = excluded.market_opportunity,
             value_proposition = excluded.value_proposition,
             risks_assumptions = excluded.risks_assumptions,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
        .run(
          project.id,
          body.vision !== undefined ? String(body.vision).slice(0, 4000) : (existing?.vision ?? ''),
          body.problemStatement !== undefined ? String(body.problemStatement).slice(0, 4000) : (existing?.problem_statement ?? ''),
          body.targetUsers !== undefined ? String(body.targetUsers).slice(0, 4000) : (existing?.target_users ?? ''),
          body.nonGoals !== undefined ? String(body.nonGoals).slice(0, 4000) : (existing?.non_goals ?? ''),
          body.successSummary !== undefined ? String(body.successSummary).slice(0, 4000) : (existing?.success_summary ?? ''),
          body.businessObjectives !== undefined ? String(body.businessObjectives).slice(0, 4000) : (existing?.business_objectives ?? ''),
          body.businessValue !== undefined ? String(body.businessValue).slice(0, 4000) : (existing?.business_value ?? ''),
          body.marketOpportunity !== undefined ? String(body.marketOpportunity).slice(0, 4000) : (existing?.market_opportunity ?? ''),
          body.valueProposition !== undefined ? String(body.valueProposition).slice(0, 4000) : (existing?.value_proposition ?? ''),
          body.risksAssumptions !== undefined ? String(body.risksAssumptions).slice(0, 4000) : (existing?.risks_assumptions ?? ''),
          actor,
          now
        );

      logAudit(app.db, {
        projectId: project.id,
        actor,
        action: 'charter.update',
        entityType: 'project_charter',
        entityId: project.id,
        payload: { updatedAt: now },
      });
    });
    return { ok: true, updatedAt: now };
  });

  app.post<{
    Params: { id: string };
    Body: { name?: string; metricUnit?: string; baselineValue?: string; targetValue?: string; currentValue?: string; status?: string; owner?: string };
  }>('/api/projects/:id/kpis', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const name = String(request.body?.name ?? '').trim().slice(0, 120);
    if (!name) return reply.code(400).send({ error: '指标名称不能为空' });
    const status = String(request.body?.status ?? 'on_track');
    if (!VALID_KPI_STATUSES.has(status)) return reply.code(400).send({ error: '无效的 KPI 状态' });

    const id = createId('kpi');
    const now = nowIso();
    app.db
      .prepare(
        `INSERT INTO project_kpis (id, project_id, name, metric_unit, baseline_value, target_value, current_value, status, owner, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        name,
        String(request.body?.metricUnit ?? '').slice(0, 32),
        String(request.body?.baselineValue ?? '').slice(0, 64),
        String(request.body?.targetValue ?? '').slice(0, 64),
        String(request.body?.currentValue ?? '').slice(0, 64),
        status,
        String(request.body?.owner ?? '').slice(0, 64),
        now,
        now
      );
    return reply.code(201).send({ id, name, status, updatedAt: now });
  });

  app.patch<{
    Params: { id: string; kpiId: string };
    Body: { name?: string; metricUnit?: string; baselineValue?: string; targetValue?: string; currentValue?: string; status?: string; owner?: string };
  }>('/api/projects/:id/kpis/:kpiId', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const existing = app.db
      .prepare('SELECT * FROM project_kpis WHERE id = ? AND project_id = ?')
      .get(request.params.kpiId, project.id) as Record<string, string> | undefined;
    if (!existing) return reply.code(404).send({ error: 'KPI 不存在' });

    const body = request.body ?? {};
    if (body.status !== undefined && !VALID_KPI_STATUSES.has(body.status)) {
      return reply.code(400).send({ error: '无效的 KPI 状态' });
    }
    const now = nowIso();
    app.db
      .prepare(
        `UPDATE project_kpis
         SET name = ?, metric_unit = ?, baseline_value = ?, target_value = ?, current_value = ?, status = ?, owner = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`
      )
      .run(
        typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : existing.name,
        typeof body.metricUnit === 'string' ? body.metricUnit.slice(0, 32) : existing.metric_unit,
        typeof body.baselineValue === 'string' ? body.baselineValue.slice(0, 64) : existing.baseline_value,
        typeof body.targetValue === 'string' ? body.targetValue.slice(0, 64) : existing.target_value,
        typeof body.currentValue === 'string' ? body.currentValue.slice(0, 64) : existing.current_value,
        body.status ?? existing.status,
        typeof body.owner === 'string' ? body.owner.slice(0, 64) : existing.owner,
        now,
        request.params.kpiId,
        project.id
      );
    return { ok: true, id: request.params.kpiId, updatedAt: now };
  });

  app.delete<{ Params: { id: string; kpiId: string } }>(
    '/api/projects/:id/kpis/:kpiId',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const res = app.db
        .prepare('DELETE FROM project_kpis WHERE id = ? AND project_id = ?')
        .run(request.params.kpiId, project.id);
      if (Number(res.changes) === 0) return reply.code(404).send({ error: 'KPI 不存在' });
      return { ok: true };
    }
  );

  app.post<{
    Params: { id: string };
    Body: { name?: string; url?: string; strengths?: string; weaknesses?: string; differentiation?: string };
  }>('/api/projects/:id/competitors', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const name = String(request.body?.name ?? '').trim().slice(0, 120);
    if (!name) return reply.code(400).send({ error: '竞品名称不能为空' });

    const id = createId('comp');
    const now = nowIso();
    app.db
      .prepare(
        `INSERT INTO project_competitors (id, project_id, name, url, strengths, weaknesses, differentiation, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        name,
        String(request.body?.url ?? '').slice(0, 300),
        String(request.body?.strengths ?? '').slice(0, 1000),
        String(request.body?.weaknesses ?? '').slice(0, 1000),
        String(request.body?.differentiation ?? '').slice(0, 1000),
        now,
        now
      );
    return reply.code(201).send({ id, name, updatedAt: now });
  });

  app.delete<{ Params: { id: string; compId: string } }>(
    '/api/projects/:id/competitors/:compId',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const res = app.db
        .prepare('DELETE FROM project_competitors WHERE id = ? AND project_id = ?')
        .run(request.params.compId, project.id);
      if (Number(res.changes) === 0) return reply.code(404).send({ error: '竞品记录不存在' });
      return { ok: true };
    }
  );
}
