import { readAcceptanceItems } from '../requirements/acceptance-items.js';
import type { FastifyInstance } from 'fastify';
import { allocateNextRequirementCode, createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { parseJsonArray, resolveActiveProject, PROJECT_NOT_FOUND, requirementInProject } from '../../utils/primitives.js';
import { readProjectContextPack } from './context-pack.js';

const VALID_KPI_STATUSES = new Set(['on_track', 'at_risk', 'achieved', 'paused']);
const VALID_AC_STATUSES = new Set(['pending', 'passed', 'failed', 'waived']);
const VALID_BACKLOG_SOURCES = new Set(['manual', 'retrospective', 'annotation', 'dev_issue']);

function computeRice(reach: number, impact: number, confidence: number, effort: number): number {
  const r = Math.max(0, Number.isFinite(reach) ? reach : 1);
  const i = Math.max(0, Number.isFinite(impact) ? impact : 1);
  const c = Math.max(0, Math.min(1, Number.isFinite(confidence) ? confidence : 0.8));
  const e = Math.max(0.1, Number.isFinite(effort) ? effort : 1);
  return Math.round(((r * i * c) / e) * 100) / 100;
}

const safeParseJsonArray = parseJsonArray;

export async function registerLifecycleRoutes(app: FastifyInstance): Promise<void> {

  // ── 1. Project Charter, KPIs & Competitors (strictly internal workbench-only) ──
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

  // ── 2. Idempotent Backlog Promotion & RICE Scoring ──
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

  // ── 3. Requirement Acceptance Criteria (AC Drafts) ──
  app.get<{ Params: { id: string; reqId: string } }>(
    '/api/projects/:id/requirements/:reqId/acceptance-items',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const req = requirementInProject(app.db, project.id, request.params.reqId);
      if (!req) return reply.code(404).send({ error: '需求不存在' });

      return { items: readAcceptanceItems(app.db, project.id, request.params.reqId) };
    }
  );

  app.post<{
    Params: { id: string; reqId: string };
    Body: { title?: string; givenText?: string; whenText?: string; thenText?: string };
  }>('/api/projects/:id/requirements/:reqId/acceptance-items', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const req = requirementInProject(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: '需求不存在' });

    const title = String(request.body?.title ?? '').trim().slice(0, 200);
    if (!title) return reply.code(400).send({ error: '验收条目名称不能为空' });
    const id = createId('ac');
    const now = nowIso();
    const sortOrder = runTransaction(app.db, () => {
      const maxRow = app.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_acceptance_items WHERE requirement_id = ?')
        .get(request.params.reqId) as { m: number };
      const nextOrder = Number(maxRow?.m ?? -1) + 1;
      app.db
        .prepare(
          `INSERT INTO requirement_acceptance_items (
             id, project_id, requirement_id, title, given_text, when_text, then_text, status, verified_by, sort_order, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?, ?)`
        )
        .run(
          id,
          project.id,
          request.params.reqId,
          title,
          String(request.body?.givenText ?? '').slice(0, 1000),
          String(request.body?.whenText ?? '').slice(0, 1000),
          String(request.body?.thenText ?? '').slice(0, 1000),
          nextOrder,
          now,
          now
        );
      return nextOrder;
    });
    return reply.code(201).send({ id, title, status: 'pending', sortOrder, updatedAt: now });
  });

  app.patch<{
    Params: { id: string; reqId: string; itemId: string };
    Body: { title?: string; givenText?: string; whenText?: string; thenText?: string; status?: string };
  }>('/api/projects/:id/requirements/:reqId/acceptance-items/:itemId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const activeReq = requirementInProject(app.db, project.id, request.params.reqId);
    if (!activeReq) return reply.code(404).send({ error: '需求不存在或已在回收站中' });

    const existing = app.db
      .prepare('SELECT * FROM requirement_acceptance_items WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.itemId, project.id, request.params.reqId) as Record<string, string> | undefined;
    if (!existing) return reply.code(404).send({ error: '验收条目不存在' });

    const body = request.body ?? {};
    if (body.status !== undefined && !VALID_AC_STATUSES.has(body.status)) {
      return reply.code(400).send({ error: '无效的验收状态' });
    }
    const now = nowIso();
    const actor = workbenchActor(request);
    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : existing.title;
    const nextGiven = typeof body.givenText === 'string' ? body.givenText.slice(0, 1000) : existing.given_text;
    const nextWhen = typeof body.whenText === 'string' ? body.whenText.slice(0, 1000) : existing.when_text;
    const nextThen = typeof body.thenText === 'string' ? body.thenText.slice(0, 1000) : existing.then_text;
    const contentModified =
      nextTitle !== existing.title ||
      nextGiven !== existing.given_text ||
      nextWhen !== existing.when_text ||
      nextThen !== existing.then_text;

    // P1-4: Modifying acceptance criteria text invalidates prior pass/fail sign-off unless explicitly re-verified.
    let nextStatus = body.status ?? existing.status;
    let nextVerifiedBy = existing.verified_by;
    if (contentModified && body.status === undefined && (existing.status === 'passed' || existing.status === 'failed')) {
      nextStatus = 'pending';
      nextVerifiedBy = '';
    } else if (body.status !== undefined && body.status !== existing.status) {
      nextVerifiedBy = nextStatus === 'passed' || nextStatus === 'failed' ? actor : '';
    }

    app.db
      .prepare(
        `UPDATE requirement_acceptance_items
         SET title = ?, given_text = ?, when_text = ?, then_text = ?, status = ?, verified_by = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND requirement_id = ?`
      )
      .run(
        nextTitle,
        nextGiven,
        nextWhen,
        nextThen,
        nextStatus,
        nextVerifiedBy,
        now,
        request.params.itemId,
        project.id,
        request.params.reqId
      );
    return { ok: true, id: request.params.itemId, status: nextStatus, verifiedBy: nextVerifiedBy, updatedAt: now };
  });

  app.delete<{ Params: { id: string; reqId: string; itemId: string } }>(
    '/api/projects/:id/requirements/:reqId/acceptance-items/:itemId',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const activeReq = requirementInProject(app.db, project.id, request.params.reqId);
      if (!activeReq) return reply.code(404).send({ error: '需求不存在或已在回收站中' });

      const res = app.db
        .prepare('DELETE FROM requirement_acceptance_items WHERE id = ? AND project_id = ? AND requirement_id = ?')
        .run(request.params.itemId, project.id, request.params.reqId);
      if (Number(res.changes) === 0) return reply.code(404).send({ error: '验收条目不存在' });
      return { ok: true };
    }
  );

  // ── 4. Version Retrospectives & Follow-up to Backlog ──
  app.get<{ Params: { id: string; versionId: string } }>(
    '/api/projects/:id/versions/:versionId/retrospective',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const ver = app.db
        .prepare('SELECT id FROM project_versions WHERE id = ? AND project_id = ?')
        .get(request.params.versionId, project.id);
      if (!ver) return reply.code(404).send({ error: '版本不存在' });

      const row = app.db
        .prepare('SELECT * FROM version_retrospectives WHERE project_id = ? AND version_id = ?')
        .get(project.id, request.params.versionId) as
        | {
            id: string;
            summary: string;
            what_went_well: string;
            what_to_improve: string;
            kpi_results_json: string;
            follow_up_items_json: string;
            updated_by: string;
            updated_at: string;
          }
        | undefined;

      return {
        retrospective: row
          ? {
              id: row.id,
              versionId: request.params.versionId,
              summary: row.summary,
              whatWentWell: row.what_went_well,
              whatToImprove: row.what_to_improve,
              kpiResults: safeParseJsonArray<{ kpiId: string; name: string; actualValue: string; met: boolean }>(row.kpi_results_json),
              followUpItems: safeParseJsonArray<{ key: string; title: string; promotedRequirementId?: string; promotedRuleId?: string }>(row.follow_up_items_json),
              updatedBy: row.updated_by,
              updatedAt: row.updated_at,
            }
          : {
              id: null,
              versionId: request.params.versionId,
              summary: '',
              whatWentWell: '',
              whatToImprove: '',
              kpiResults: [],
              followUpItems: [],
              updatedBy: '',
              updatedAt: null,
            },
      };
    }
  );

  app.put<{
    Params: { id: string; versionId: string };
    Body: {
      summary?: string;
      whatWentWell?: string;
      whatToImprove?: string;
      kpiResults?: Array<{ kpiId: string; name: string; actualValue: string; met: boolean }>;
      followUpItems?: Array<{ key: string; title: string; promotedRequirementId?: string }>;
    };
  }>('/api/projects/:id/versions/:versionId/retrospective', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const ver = app.db
      .prepare('SELECT id FROM project_versions WHERE id = ? AND project_id = ?')
      .get(request.params.versionId, project.id);
    if (!ver) return reply.code(404).send({ error: '版本不存在' });

    const body = request.body ?? {};
    if (body.followUpItems !== undefined) {
      if (!Array.isArray(body.followUpItems) || body.followUpItems.length > 30) {
        return reply.code(400).send({ error: '后续行动项必须为最多 30 项的数组' });
      }
      const seenKeys = new Set<string>();
      for (const it of body.followUpItems) {
        if (!it || typeof it !== 'object' || typeof it.key !== 'string' || !it.key.trim() || typeof it.title !== 'string' || !it.title.trim()) {
          return reply.code(400).send({ error: '每条后续行动项必须包含非空的 key 与 title' });
        }
        if (seenKeys.has(it.key.trim())) {
          return reply.code(400).send({ error: `后续行动项 key 重复：${it.key.trim()}` });
        }
        seenKeys.add(it.key.trim());
      }
    }
    if (body.kpiResults !== undefined) {
      if (!Array.isArray(body.kpiResults) || body.kpiResults.length > 30) {
        return reply.code(400).send({ error: 'KPI 复盘结果必须为最多 30 项的数组' });
      }
    }

    const now = nowIso();
    const actor = workbenchActor(request);
    const id = createId('retro');
    const conflict = runTransaction(app.db, () => {
      const existing = app.db
        .prepare('SELECT summary, what_went_well, what_to_improve, kpi_results_json, follow_up_items_json, updated_at FROM version_retrospectives WHERE version_id = ?')
        .get(request.params.versionId) as
        | { summary: string; what_went_well: string; what_to_improve: string; kpi_results_json: string; follow_up_items_json: string; updated_at: string }
        | undefined;
      const expectedUpdatedAt = (body as { expectedUpdatedAt?: string }).expectedUpdatedAt;
      if (expectedUpdatedAt !== undefined) {
        if (expectedUpdatedAt === '' && existing) {
          return existing.updated_at;
        }
        if (expectedUpdatedAt !== '' && existing && expectedUpdatedAt !== existing.updated_at) {
          return existing.updated_at;
        }
      }
      // P1-9: Server-managed promotedRequirementId and promotedRuleId cannot be wiped or forged by client PUT.
      const existingPromotedReqByKey = new Map<string, string>();
      const existingPromotedRuleByKey = new Map<string, string>();
      for (const prevItem of safeParseJsonArray<{ key: string; promotedRequirementId?: string; promotedRuleId?: string }>(existing?.follow_up_items_json)) {
        if (prevItem.key && prevItem.promotedRequirementId) {
          existingPromotedReqByKey.set(prevItem.key, prevItem.promotedRequirementId);
        }
        if (prevItem.key && prevItem.promotedRuleId) {
          existingPromotedRuleByKey.set(prevItem.key, prevItem.promotedRuleId);
        }
      }
      const mergedFollowUps =
        body.followUpItems !== undefined
          ? body.followUpItems.map((it) => {
              const serverPromotedReq = existingPromotedReqByKey.get(it.key.trim());
              const serverPromotedRule = existingPromotedRuleByKey.get(it.key.trim());
              return {
                key: it.key.trim(),
                title: it.title.trim().slice(0, 200),
                ...(serverPromotedReq ? { promotedRequirementId: serverPromotedReq } : {}),
                ...(serverPromotedRule ? { promotedRuleId: serverPromotedRule } : {}),
              };
            })
          : null;

      app.db
        .prepare(
          `INSERT INTO version_retrospectives (
             id, project_id, version_id, summary, what_went_well, what_to_improve,
             kpi_results_json, follow_up_items_json, updated_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(version_id) DO UPDATE SET
             summary = excluded.summary,
             what_went_well = excluded.what_went_well,
             what_to_improve = excluded.what_to_improve,
             kpi_results_json = excluded.kpi_results_json,
             follow_up_items_json = excluded.follow_up_items_json,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
        .run(
          id,
          project.id,
          request.params.versionId,
          body.summary !== undefined ? String(body.summary).slice(0, 4000) : (existing?.summary ?? ''),
          body.whatWentWell !== undefined ? String(body.whatWentWell).slice(0, 4000) : (existing?.what_went_well ?? ''),
          body.whatToImprove !== undefined ? String(body.whatToImprove).slice(0, 4000) : (existing?.what_to_improve ?? ''),
          body.kpiResults !== undefined ? JSON.stringify(body.kpiResults) : (existing?.kpi_results_json ?? '[]'),
          mergedFollowUps !== null ? JSON.stringify(mergedFollowUps) : (existing?.follow_up_items_json ?? '[]'),
          actor,
          now,
          now
        );
      return null;
    });
    if (conflict) {
      return reply.code(409).send({ error: '版本复盘已被更新，请刷新后重试', currentUpdatedAt: conflict });
    }
    return { ok: true, updatedAt: now };
  });

  // Atomic retrospective follow-up promotion (backlog requirement or project knowledge rule)
  app.post<{
    Params: { id: string; versionId: string };
    Body: { key?: string; title?: string; content?: string; target?: 'backlog' | 'project_rule'; expectedUpdatedAt?: string };
  }>('/api/projects/:id/versions/:versionId/retrospective/promote-followup', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const ver = app.db
      .prepare('SELECT id FROM project_versions WHERE id = ? AND project_id = ?')
      .get(request.params.versionId, project.id);
    if (!ver) return reply.code(404).send({ error: '版本不存在' });

    const key = String(request.body?.key ?? '').trim().slice(0, 80);
    const title = String(request.body?.title ?? '').trim().slice(0, 160);
    if (!key || !title) return reply.code(400).send({ error: '行动项 key 与 title 不能为空' });

    const rawTarget = request.body?.target ?? 'backlog';
    if (rawTarget !== 'backlog' && rawTarget !== 'project_rule') {
      return reply.code(400).send({ error: '无效的晋升目标，仅支持 backlog 或 project_rule' });
    }

    const sourceRefId = `${request.params.versionId}:${key}`;
    const now = nowIso();
    const actor = workbenchActor(request);

    if (rawTarget === 'project_rule') {
      const ruleContent = String(request.body?.content ?? '').trim().slice(0, 4000) || title;
      const ruleOutcome = runTransaction(app.db, () => {
        const retroRow = app.db
          .prepare('SELECT id, follow_up_items_json, updated_at FROM version_retrospectives WHERE version_id = ?')
          .get(request.params.versionId) as { id: string; follow_up_items_json: string; updated_at: string } | undefined;
        const expectedUpdatedAt = request.body?.expectedUpdatedAt;
        if (expectedUpdatedAt !== undefined) {
          if (expectedUpdatedAt === '' && retroRow) {
            return { conflictUpdatedAt: retroRow.updated_at };
          }
          if (expectedUpdatedAt !== '' && retroRow && expectedUpdatedAt !== retroRow.updated_at) {
            return { conflictUpdatedAt: retroRow.updated_at };
          }
        }
        const items = safeParseJsonArray<{ key: string; title: string; promotedRequirementId?: string; promotedRuleId?: string }>(
          retroRow?.follow_up_items_json
        );
        const found = items.some((it) => it.key === key);
        if (!found && items.length >= 30) {
          return { limitExceeded: true as const };
        }

        const existingRule = app.db
          .prepare('SELECT id, updated_at FROM knowledge_rules WHERE project_id = ? AND retro_source_ref = ?')
          .get(project.id, sourceRefId) as { id: string; updated_at: string } | undefined;

        let ruleId: string;
        let deduplicated = false;
        let resultUpdatedAt = now;
        if (existingRule) {
          deduplicated = true;
          ruleId = existingRule.id;
          resultUpdatedAt = retroRow?.updated_at ?? existingRule.updated_at;
        } else {
          ruleId = createId('rule');
          app.db
            .prepare(
              `INSERT INTO knowledge_rules (
                 id, project_id, scope, category, title, content, enabled, retro_source_ref, updated_at
               ) VALUES (?, ?, 'project', 'rule', ?, ?, 1, ?, ?)`
            )
            .run(ruleId, project.id, title, ruleContent, sourceRefId, now);
        }

        const needsItemUpdate =
          !found || items.some((it) => it.key === key && it.promotedRuleId !== ruleId);
        if (needsItemUpdate) {
          const nextItems = found
            ? items.map((it) => (it.key === key ? { ...it, promotedRuleId: ruleId } : it))
            : [...items, { key, title, promotedRuleId: ruleId }];
          if (retroRow) {
            app.db
              .prepare('UPDATE version_retrospectives SET follow_up_items_json = ?, updated_by = ?, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(nextItems), actor, now, retroRow.id);
          } else {
            app.db
              .prepare(
                `INSERT INTO version_retrospectives (
                   id, project_id, version_id, summary, what_went_well, what_to_improve,
                   kpi_results_json, follow_up_items_json, updated_by, created_at, updated_at
                 ) VALUES (?, ?, ?, '', '', '', '[]', ?, ?, ?, ?)`
              )
              .run(createId('retro'), project.id, request.params.versionId, JSON.stringify(nextItems), actor, now, now);
          }
          resultUpdatedAt = now;
        }

        return { limitExceeded: false as const, deduplicated, ruleId, updatedAt: resultUpdatedAt };
      });

      if ('conflictUpdatedAt' in ruleOutcome && ruleOutcome.conflictUpdatedAt) {
        return reply.code(409).send({ error: '版本复盘已被其他人更新，请刷新后再晋升为项目规则', currentUpdatedAt: ruleOutcome.conflictUpdatedAt });
      }
      if ('limitExceeded' in ruleOutcome && ruleOutcome.limitExceeded) {
        return reply.code(400).send({ error: '单次版本复盘最多支持 30 条后续改进项' });
      }
      return reply.code(ruleOutcome.deduplicated ? 200 : 201).send({
        ruleId: ruleOutcome.ruleId,
        deduplicated: ruleOutcome.deduplicated,
        updatedAt: ruleOutcome.updatedAt,
      });
    }

    const outcome = runTransaction(app.db, () => {
      const retroRow = app.db
        .prepare('SELECT id, follow_up_items_json, updated_at FROM version_retrospectives WHERE version_id = ?')
        .get(request.params.versionId) as { id: string; follow_up_items_json: string; updated_at: string } | undefined;
      const expectedUpdatedAt = request.body?.expectedUpdatedAt;
      if (expectedUpdatedAt !== undefined) {
        if (expectedUpdatedAt === '' && retroRow) {
          return { conflictUpdatedAt: retroRow.updated_at };
        }
        if (expectedUpdatedAt !== '' && retroRow && expectedUpdatedAt !== retroRow.updated_at) {
          return { conflictUpdatedAt: retroRow.updated_at };
        }
      }
      const items = safeParseJsonArray<{ key: string; title: string; promotedRequirementId?: string; promotedRuleId?: string }>(
        retroRow?.follow_up_items_json
      );
      const found = items.some((it) => it.key === key);
      if (!found && items.length >= 30) {
        return { limitExceeded: true as const };
      }

      const existing = app.db
        .prepare(
          `SELECT r.id, r.code, r.title, r.status, r.deleted_at, m.rice_score
           FROM requirement_backlog_meta m
           JOIN requirements r ON r.id = m.requirement_id
           WHERE m.project_id = ? AND m.source_type = 'retrospective' AND m.source_ref_id = ?`
        )
        .get(project.id, sourceRefId) as
        | { id: string; code: string; title: string; status: string; deleted_at: string | null; rice_score: number }
        | undefined;

      if (existing?.deleted_at) {
        return { trashed: true as const, requirement: existing };
      }

      let req: { id: string; code: string; title: string; status: string; rice_score: number };
      let deduplicated = false;
      if (existing) {
        deduplicated = true;
        req = { id: existing.id, code: existing.code, title: existing.title, status: existing.status, rice_score: existing.rice_score };
      } else {
        const reqId = createId('req');
        const code = allocateNextRequirementCode(app.db, project.id);
        app.db
          .prepare(
            `INSERT INTO requirements (id, project_id, code, title, summary, status, priority, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', 'draft', 'p1', ?, ?)`
          )
          .run(reqId, project.id, code, title, now, now);
        app.db
          .prepare(
            `INSERT INTO requirement_backlog_meta (
               requirement_id, project_id, source_type, source_ref_id,
               rice_reach, rice_impact, rice_confidence, rice_effort, rice_score, created_at, updated_at
             ) VALUES (?, ?, 'retrospective', ?, 1, 1, 0.8, 1, 0.8, ?, ?)`
          )
          .run(reqId, project.id, sourceRefId, now, now);
        req = { id: reqId, code, title, status: 'draft', rice_score: 0.8 };
      }

      // Atomically persist promotedRequirementId into version_retrospectives.follow_up_items_json
      const nextItems = found
        ? items.map((it) => (it.key === key ? { ...it, promotedRequirementId: req.id } : it))
        : [...items, { key, title, promotedRequirementId: req.id }];

      if (retroRow) {
        app.db
          .prepare('UPDATE version_retrospectives SET follow_up_items_json = ?, updated_by = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(nextItems), actor, now, retroRow.id);
      } else {
        app.db
          .prepare(
            `INSERT INTO version_retrospectives (
               id, project_id, version_id, summary, what_went_well, what_to_improve,
               kpi_results_json, follow_up_items_json, updated_by, created_at, updated_at
             ) VALUES (?, ?, ?, '', '', '', '[]', ?, ?, ?, ?)`
          )
          .run(createId('retro'), project.id, request.params.versionId, JSON.stringify(nextItems), actor, now, now);
      }

      return { trashed: false as const, limitExceeded: false as const, deduplicated, requirement: req, updatedAt: now };
    });

    if ('conflictUpdatedAt' in outcome && outcome.conflictUpdatedAt) {
      return reply.code(409).send({ error: '版本复盘已被其他人更新，请刷新后再转入需求池', currentUpdatedAt: outcome.conflictUpdatedAt });
    }
    if ('limitExceeded' in outcome && outcome.limitExceeded) {
      return reply.code(400).send({ error: '单次版本复盘最多支持 30 条后续改进项' });
    }
    if (outcome.trashed) {
      return reply.code(409).send({
        error: `该复盘行动项已关联需求 ${outcome.requirement.code}（目前在回收站中），请先恢复`,
        deleted: true,
      });
    }
    return reply.code(outcome.deduplicated ? 200 : 201).send({
      deduplicated: outcome.deduplicated,
      requirement: outcome.requirement,
      updatedAt: outcome.updatedAt,
    });
  });
}
