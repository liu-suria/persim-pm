import { BUILTIN_KNOWLEDGE_RULES, isBuiltinKnowledgeRule } from './product-methods.js';
import { projectScopeSql } from '../auth/project-scope.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isTaskRuleScene, type TaskRuleScene, type RuleCaseSelection } from '@persim/shared';
import type { KnowledgeRuleOkResponse, KnowledgeRuleResponse, KnowledgeRulesListResponse, OkResponse, PurgeDisabledResponse, RuleVersionsListResponse } from '@persim/shared';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor, type ActorSource } from '../../utils/actor.js';
import { createId, nowIso } from '../../utils/ids.js';
import {
  type AuditLogRow,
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

import { caseSource, requireCaseProject } from './rule-case-evidence.js';
import type { RuleProposal } from './rule-analysis.js';
import { analyzeDraft, closeReview, confirmDraft, evidenceReviewState, detachChangedRuleGuards, pendingReview, pendingReviews, proposalFor, proposeRule } from './rule-review.js';
import { previewTaskRules } from './task-rules.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

type ReviewReader = Pick<FastifyRequest, 'workbenchUser' | 'workbenchProjectScope'>;

function canReadRuleDraft(request: ReviewReader, projectId: string | null) {
  const role = request.workbenchUser?.role;
  return (!role || role === 'admin' || role === 'pm')
    && (!request.workbenchProjectScope || Boolean(projectId && request.workbenchProjectScope.has(projectId)));
}

export async function registerKnowledgeRuleRoutes(app: FastifyInstance): Promise<void> {
  runTransaction(app.db, () => {
    const ts = nowIso();
    const insert = app.db.prepare(`INSERT INTO knowledge_rules
      (id, project_id, scope, category, title, content, enabled, updated_at, task_stage)
      VALUES (?, NULL, 'global', ?, ?, ?, 1, ?, ?) ON CONFLICT(id) DO NOTHING`);
    for (const rule of BUILTIN_KNOWLEDGE_RULES) {
      if (insert.run(rule.id, rule.category, rule.title, rule.content, ts, rule.scene).changes) {
        snapshotRuleVersion(app.db, rule, '内置规则基线', 'system');
      }
    }
  });

  const projectExists = (id: string) => Boolean(app.db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(id));
  app.get<{ Params: { id: string }; Querystring: { scene?: string } }>('/api/projects/:id/task-rules', async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const scene = request.query.scene;
    if (scene !== undefined && !isTaskRuleScene(scene)) return reply.code(400).send({ error: '未知的规则场景' });
    return previewTaskRules(app.db, request.params.id, scene ?? null);
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/rule-overrides', async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const rows = app.db.prepare('SELECT rule_id AS ruleId, enabled, content FROM project_rule_overrides WHERE project_id = ?')
      .all(request.params.id);
    return { overrides: rows.map(r => ({ ...r, enabled: Boolean(r.enabled) })), reviews: canReadRuleDraft(request, request.params.id) ? pendingReviews(app.db, request.params.id) : [] };
  });
  app.put<{ Params: { id: string; ruleId: string }; Body: { enabled?: boolean; content?: string | null } }>(
    '/api/projects/:id/rule-overrides/:ruleId', async (request, reply) => {
      const { id, ruleId } = request.params;
      if (!projectExists(id) || !isBuiltinKnowledgeRule(ruleId)) return reply.code(404).send({ error: '项目或内置规则不存在' });
      const { enabled, content } = request.body ?? {};
      if (typeof enabled !== 'boolean' || (content != null && (typeof content !== 'string' || !content.trim()))) {
        return reply.code(400).send({ error: '请提供启用状态及有效的覆盖正文' });
      }
      const actor = workbenchActor(request);
      return runTransaction(app.db, () => {
        const row = app.db.prepare('SELECT * FROM knowledge_rules WHERE id=?').get(ruleId) as unknown as KnowledgeRuleRow;
        const builtin = BUILTIN_KNOWLEDGE_RULES.find(rule => rule.id === ruleId)!;
        const original = row.title === builtin.title && row.content === builtin.content && row.task_stage === builtin.scene && row.category === 'rule';
        if (enabled && (content != null || !original)) {
          const review = proposeRule(app.db, { ...proposalFor(row), content: content?.trim() ?? row.content, scope: 'project', projectId: id },
            actor, id, content == null);
          return { ok: true, review };
        }
        closeReview(app.db, ruleId, id);
        if (enabled) {
          app.db.prepare('DELETE FROM project_rule_overrides WHERE project_id=? AND rule_id=?').run(id, ruleId);
        } else {
          app.db.prepare(`INSERT INTO project_rule_overrides(project_id,rule_id,enabled,content) VALUES (?,?,0,NULL)
            ON CONFLICT(project_id,rule_id) DO UPDATE SET enabled=0,content=NULL`).run(id, ruleId);
          if (content) {
            return { ok: true, review: proposeRule(app.db,
              { ...proposalFor(row), content: content.trim(), scope: 'project', projectId: id }, actor, id) };
          }
        }
        logAudit(app.db, { projectId: id, actor, action: 'knowledge_rule.project_override',
          entityType: 'knowledge_rule', entityId: ruleId, payload: { enabled } });
        return { ok: true };
      });
    });

  app.get<{
    Querystring: {
      methodsOnly?: string;
      category?: string;
      q?: string;
      scope?: string;
      projectId?: string;
    };
  }>('/api/knowledge/rules', async request => {
    const access = projectScopeSql(request.workbenchProjectScope, 'r.project_id', true);
    const where = [access.sql];
    if (request.query.methodsOnly === '1') {
      where.push('NOT EXISTS (SELECT 1 FROM skill_metadata m WHERE m.rule_id = r.id)');
    }
    const params = [...access.params];

    const category = request.query?.category?.trim();
    if (category && (VALID_CATEGORIES as string[]).includes(category)) {
      where.push('r.category = ?');
      params.push(category);
    }

    const scope = request.query?.scope?.trim();
    if (scope && (VALID_SCOPES as string[]).includes(scope)) {
      where.push('r.scope = ?');
      params.push(scope);
    }

    const projectId = request.query?.projectId?.trim();
    if (projectId) {
      where.push('r.project_id = ?');
      params.push(projectId);
    }

    const q = request.query?.q?.trim();
    if (q) {
      const pattern = `%${q}%`;
      where.push('(r.title LIKE ? OR r.content LIKE ?)');
      params.push(pattern, pattern);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = app.db
      .prepare(
        `SELECT r.id, r.project_id, r.scope, r.category, r.title, r.content, r.enabled,
                r.task_stage, r.enforced_by_guard_id, g.code AS enforced_guard_code, r.updated_at, r.first_public_version
         FROM knowledge_rules r
         LEFT JOIN custom_lint_guards g ON g.id = r.enforced_by_guard_id AND g.enabled = 1
         ${whereClause}
         ORDER BY r.updated_at DESC, r.id DESC`
      )
      .all(...params) as unknown as Array<KnowledgeRuleRow & { first_public_version: number | null }>;

    const editable = rows.filter(row => canReadRuleDraft(request, row.project_id)).map(row => row.id);
    const reviews = new Map(pendingReviews(app.db, null, editable).map(review => [review.ruleId, review]));
    const visible = rows.filter(row => row.category !== 'rule' || isBuiltinKnowledgeRule(row.id)
      || row.first_public_version !== null || canReadRuleDraft(request, row.project_id));
    return { rules: visible.map(row => ({ ...mapRuleRow(row), review: reviews.get(row.id) })) } satisfies KnowledgeRulesListResponse;
  });

  app.post<{
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      scope?: KnowledgeScope;
      projectId?: string | null;
      scene?: TaskRuleScene | null;
      enabled?: boolean;
      changeNote?: string;
      reason?: string;
      changedBy?: string;
    };
  }>('/api/knowledge/rules', async (request, reply) => {
    const body = request.body ?? {};
    if (body.scene != null && !isTaskRuleScene(body.scene)) return reply.code(400).send({ error: '未知的规则场景' });
    const content = String(body.content ?? '').trim();
    const title = String(body.title ?? '').trim() || Array.from(content.split('\n')[0] ?? '').slice(0, 48).join('');
    if (!title) {
      return reply.code(400).send({ error: 'Rule title is required' });
    }
    if (!content) {
      return reply.code(400).send({ error: 'Rule content is required' });
    }

    const category: KnowledgeCategory =
      body.category && VALID_CATEGORIES.includes(body.category) ? body.category : 'rule';
    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;

    if (projectId) {
      const proj = app.db
        .prepare('SELECT id FROM projects WHERE id = ?')
        .get(projectId) as { id: string } | undefined;
      if (!proj) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }
    }

    const scope: KnowledgeScope =
      body.scope && VALID_SCOPES.includes(body.scope)
        ? body.scope
        : projectId
          ? 'project'
          : 'global';
    if ((scope === 'project') !== Boolean(projectId)) return reply.code(400).send({ error: '规则范围与项目不匹配' });
    const enabled = category !== 'rule' && body.enabled !== false ? 1 : 0;
    const changeNote = String(body.changeNote ?? body.reason ?? '初始创建').trim() || '初始创建';
    const changedBy = workbenchActor(request, body.changedBy);

    const id = createId('knw');
    const ts = nowIso();

    const snapshotVersion = runTransaction(app.db, () => {
      app.db
        .prepare(
          `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at, task_stage, first_public_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, projectId, scope, category, title, content, enabled, ts, body.scene ?? null, category === 'rule' ? null : 1);

      if (category === 'rule') {
        proposeRule(app.db, { id, title, content, scene: body.scene ?? null, projectId, scope }, changedBy);
      }
      return snapshotRuleVersion(
        app.db,
        { id, title, content, category },
        changeNote,
        changedBy
      );
    });

    logAudit(app.db, {
      projectId,
      actor: changedBy,
      action: 'knowledge_rule.create',
      entityType: 'knowledge_rule',
      entityId: id,
      payload: { category, scope, title, snapshotVersion }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(id) as unknown as KnowledgeRuleRow;
    return reply.code(201).send({ rule: mapRuleRow(row), review: pendingReview(app.db, id) });
  });

  async function reviewResponse(reply: FastifyReply, action: () => unknown) {
    try {
      return await action();
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (!(error instanceof Error) || !statusCode || statusCode === 500) throw error;
      return reply.code(statusCode).send({ error: error.message });
    }
  }

  app.post<{ Params: { id: string }; Body: { example?: RuleCaseSelection; draftId?: string } }>('/api/knowledge/rules/:id/analyze', (request, reply) =>
    reviewResponse(reply, () => analyzeDraft(app, request.params.id, null, request, request.body?.example, request.body?.draftId)));
  app.post<{ Params: { id: string }; Body: { analysisId?: string } }>('/api/knowledge/rules/:id/confirm', (request, reply) =>
    reviewResponse(reply, () => confirmDraft(app, request.params.id, null, request.body?.analysisId, workbenchActor(request), request)));
  app.post<{ Params: { id: string; ruleId: string }; Body: { example?: RuleCaseSelection; draftId?: string } }>('/api/projects/:id/rule-overrides/:ruleId/analyze', (request, reply) =>
    reviewResponse(reply, () => analyzeDraft(app, request.params.ruleId, request.params.id, request, request.body?.example, request.body?.draftId)));
  app.post<{ Params: { id: string; ruleId: string }; Body: { analysisId?: string } }>('/api/projects/:id/rule-overrides/:ruleId/confirm', (request, reply) =>
    reviewResponse(reply, () => confirmDraft(app, request.params.ruleId, request.params.id, request.body?.analysisId, workbenchActor(request), request)));

  app.get<{ Params: { id: string; analysisId: string } }>('/api/projects/:id/rule-case-evidence/:analysisId', (request, reply) =>
    reviewResponse(reply, () => {
      const { id, analysisId } = request.params;
      requireCaseProject(app,request,id);
      const saved = app.db.prepare(`SELECT e.*,d.proposal_json FROM rule_case_evidence e
        JOIN rule_review_drafts d ON d.id=e.draft_id WHERE e.project_id=? AND e.analysis_id=?`).get(id,analysisId);
      if (!saved) return { evidence: null };
      const proposal: RuleProposal = JSON.parse(String(saved.proposal_json));
      if (!canReadRuleDraft(request,proposal.projectId)) return { evidence: null };
      const selection = { draftId: String(saved.draft_id), projectId: id, workOrderId: String(saved.work_order_id) };
      let state = evidenceReviewState(app,selection.draftId,analysisId,proposal);
      try {
        const current = caseSource(app,request,selection.draftId,proposal,selection);
        if (state === 'current' && current.sourceHash !== saved.source_hash) state = 'stale';
      } catch (error) {
        // Stage and override applicability may change after the order access checks.
        if ((error as {statusCode?:number}).statusCode !== 422) throw error;
        if (state === 'current') state = 'stale';
      }
      return { evidence: JSON.parse(String(saved.evidence_json)), state, stale: state !== 'current' };
    }));

  const handlePatchKnowledgeRule = async (
    request: ActorSource & {
      params: { id: string };
      body: {
        scene?: TaskRuleScene | null;
        category?: KnowledgeCategory;
        title?: string;
        content?: string;
        enabled?: boolean;
        reason?: string;
        changeNote?: string;
        changedBy?: string;
      };
    },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as unknown as KnowledgeRuleRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const body = request.body ?? {};
    if (('scope' in body && body.scope !== existing.scope) || ('projectId' in body && body.projectId !== existing.project_id)) {
      return reply.code(400).send({ error: '修改项目归属需在目标范围内创建待审规则' });
    }
    const updates: string[] = [];
    const params: Array<string | number | null> = [];

    if (body.scene !== undefined) {
      if (body.scene !== null && !isTaskRuleScene(body.scene)) return reply.code(400).send({ error: '未知的规则场景' });
      updates.push('task_stage = ?');
      params.push(body.scene);
    }

    const nextCategory =
      body.category && VALID_CATEGORIES.includes(body.category)
        ? body.category
        : existing.category;
    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
    const nextContent =
      typeof body.content === 'string' && body.content.trim()
        ? body.content.trim()
        : existing.content;

    if (body.category && VALID_CATEGORIES.includes(body.category)) {
      updates.push('category = ?');
      params.push(body.category);
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.enabled === 'boolean') {
      updates.push('enabled = ?');
      params.push(body.enabled ? 1 : 0);
    }

    const contentChanged =
      nextCategory !== existing.category ||
      nextTitle !== existing.title ||
      nextContent !== existing.content;

    if (existing.category !== nextCategory && (existing.category === 'rule' || nextCategory === 'rule')) {
      return reply.code(400).send({ error: '不能改变现有资料或规则的类别，请新建目标类别' });
    }
    const sceneChanged = body.scene !== undefined && body.scene !== existing.task_stage;
    const enabling = body.enabled === true && !existing.enabled;
    if (existing.category === 'rule' && (contentChanged || sceneChanged || enabling || (body.enabled !== false && pendingReview(app.db, existing.id)))) {
      const actor = workbenchActor(request, body.changedBy);
      const review = runTransaction(app.db, () => {
        const pending = pendingReview(app.db, existing.id);
        const proposal = proposalFor(existing);
        proposal.title = typeof body.title === 'string' && body.title.trim() ? nextTitle : pending?.title ?? nextTitle;
        proposal.content = typeof body.content === 'string' && body.content.trim() ? nextContent : pending?.content ?? nextContent;
        proposal.scene = body.scene !== undefined ? body.scene : pending ? pending.scene : proposal.scene;
        if (body.enabled === false) app.db.prepare('UPDATE knowledge_rules SET enabled=0,updated_at=? WHERE id=?').run(nowIso(), existing.id);
        return proposeRule(app.db, proposal, actor);
      });
      const row = app.db.prepare('SELECT * FROM knowledge_rules WHERE id=?').get(existing.id) as unknown as KnowledgeRuleRow;
      return { rule: mapRuleRow(row), review };
    }

    if (updates.length > 0) {
      const changeNote =
        String(body.changeNote ?? body.reason ?? '更新规则内容').trim() || '更新规则内容';
      const changedBy = workbenchActor(request, body.changedBy);

      const snapshotVersion = runTransaction(app.db, () => {
        if (body.enabled === false) closeReview(app.db, existing.id);
        let ver: number | undefined;
        if (contentChanged) {
          ensureBaselineRuleVersion(app.db, existing, changedBy);
        }

        updates.push('updated_at = ?');
        params.push(nowIso());
        params.push(existing.id);
        app.db
          .prepare(`UPDATE knowledge_rules SET ${updates.join(', ')} WHERE id = ?`)
          .run(...params);

        if (contentChanged) {
          ver = snapshotRuleVersion(
            app.db,
            { id: existing.id, title: nextTitle, content: nextContent, category: nextCategory },
            changeNote,
            changedBy
          );
        }
        return ver;
      });

      logAudit(app.db, {
        projectId: existing.project_id,
        actor: changedBy,
        action: 'knowledge_rule.update',
        entityType: 'knowledge_rule',
        entityId: existing.id,
        payload: snapshotVersion !== undefined ? { snapshotVersion } : {}
      });
    }

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(existing.id) as unknown as KnowledgeRuleRow;
    return { rule: mapRuleRow(row) } satisfies KnowledgeRuleResponse;
  };

  app.patch<{
    Params: { id: string };
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      enabled?: boolean;
      reason?: string;
      changeNote?: string;
      changedBy?: string;
    };
  }>('/api/knowledge/rules/:id', handlePatchKnowledgeRule);

  app.patch<{
    Params: { id: string };
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      enabled?: boolean;
      reason?: string;
      changeNote?: string;
      changedBy?: string;
    };
  }>('/api/knowledge-rules/:id', handlePatchKnowledgeRule);

  const handleListRuleVersions = async (
    request: ReviewReader & { params: { id: string } },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare(`SELECT r.id,r.category,r.project_id,r.first_public_version FROM knowledge_rules r WHERE r.id=?`)
      .get(request.params.id) as { id: string; category: string; project_id: string | null; first_public_version: number | null } | undefined;
    const publishedOnly = existing?.category === 'rule' && !isBuiltinKnowledgeRule(existing.id) && !canReadRuleDraft(request, existing.project_id);
    if (!existing || (publishedOnly && existing.first_public_version === null)) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const rows = app.db
      .prepare(
        `SELECT id, rule_id, version, title, content, category, reason, change_note, changed_by, created_at
         FROM rule_versions
         WHERE rule_id = ? AND version >= ?
         ORDER BY version DESC`
      )
      .all(existing.id, publishedOnly ? existing.first_public_version! : 1) as unknown as RuleVersionRow[];

    return { versions: rows.map(mapRuleVersionRow) } satisfies RuleVersionsListResponse;
  };

  app.get<{ Params: { id: string } }>('/api/knowledge/rules/:id/versions', handleListRuleVersions);
  app.get<{ Params: { id: string } }>('/api/knowledge-rules/:id/versions', handleListRuleVersions);

  const handleRollbackRule = async (
    request: ActorSource & {
      params: { id: string };
      body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
    },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as unknown as KnowledgeRuleRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const body = request.body ?? {};
    const targetVersion = Number(body.version);
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      return reply.code(400).send({ error: 'Valid target version is required' });
    }

    const target = app.db
      .prepare(
        `SELECT id, rule_id, version, title, content, category, reason, change_note, changed_by, created_at
         FROM rule_versions
         WHERE rule_id = ? AND version = ?`
      )
      .get(existing.id, targetVersion) as unknown as RuleVersionRow | undefined;
    if (!target) {
      return reply.code(404).send({ error: 'Rule version not found' });
    }

    const reason =
      typeof (body.changeNote ?? body.reason) === 'string' &&
      String(body.changeNote ?? body.reason).trim()
        ? String(body.changeNote ?? body.reason).trim()
        : `Rollback to v${targetVersion}`;
    const changedBy = workbenchActor(request, body.changedBy);

    const restoredCategory: KnowledgeCategory = (VALID_CATEGORIES as string[]).includes(
      target.category
    )
      ? (target.category as KnowledgeCategory)
      : existing.category;

    if (existing.category !== restoredCategory && (existing.category === 'rule' || restoredCategory === 'rule')) return reply.code(409).send({ error: '不能跨类别回滚' });
    if (restoredCategory === 'rule') {
      const review = runTransaction(app.db, () => proposeRule(app.db, {
        ...proposalFor(existing), title: target.title, content: target.content,
      }, changedBy));
      return { ok: true, rule: mapRuleRow(existing), review };
    }

    const snapshotVersion = runTransaction(app.db, () => {
      const latest = app.db
        .prepare('SELECT title, content, category FROM rule_versions WHERE rule_id = ? ORDER BY version DESC LIMIT 1')
        .get(existing.id) as { title: string; content: string; category: string } | undefined;
      if (
        !latest ||
        latest.title !== existing.title ||
        latest.content !== existing.content ||
        latest.category !== existing.category
      ) {
        snapshotRuleVersion(app.db, existing, '回滚前状态快照', changedBy);
      }

      app.db
        .prepare(
          `UPDATE knowledge_rules
           SET title = ?, content = ?, category = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(target.title, target.content, restoredCategory, nowIso(), existing.id);

      return snapshotRuleVersion(
        app.db,
        { id: existing.id, title: target.title, content: target.content, category: restoredCategory },
        reason,
        changedBy
      );
    });

    logAudit(app.db, {
      projectId: existing.project_id,
      actor: changedBy,
      action: 'knowledge_rule.rollback',
      entityType: 'knowledge_rule',
      entityId: existing.id,
      payload: { targetVersion, snapshotVersion, reason }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(existing.id) as unknown as KnowledgeRuleRow;
    return { ok: true, rule: mapRuleRow(row) } satisfies KnowledgeRuleOkResponse;
  };

  app.post<{
    Params: { id: string };
    Body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
  }>('/api/knowledge/rules/:id/rollback', handleRollbackRule);

  app.post<{
    Params: { id: string };
    Body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
  }>('/api/knowledge-rules/:id/rollback', handleRollbackRule);

  function restoreBuiltin(builtin: (typeof BUILTIN_KNOWLEDGE_RULES)[number], changedBy: string, ts: string) {
    const previous = app.db.prepare('SELECT * FROM knowledge_rules WHERE id = ?').get(builtin.id) as unknown as KnowledgeRuleRow | undefined;
    closeReview(app.db, builtin.id);
    detachChangedRuleGuards(app.db, builtin.id, builtin.content, builtin.scene);
    if (previous) ensureBaselineRuleVersion(app.db, previous, changedBy);
    app.db.prepare(`INSERT INTO knowledge_rules
      (id, project_id, scope, category, title, content, task_stage, enabled, updated_at)
      VALUES (?, NULL, 'global', ?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET category=excluded.category, title=excluded.title,
        content=excluded.content, task_stage=excluded.task_stage, enabled=1, updated_at=excluded.updated_at`)
      .run(builtin.id, builtin.category, builtin.title, builtin.content, builtin.scene ?? null, ts);
    return snapshotRuleVersion(app.db, builtin, '重置为内置规则基线', changedBy);
  }

  const handleResetBuiltinRule = async (
    request: ActorSource & { params: { id: string }; body?: { changedBy?: string } },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const builtin = BUILTIN_KNOWLEDGE_RULES.find(r => r.id === request.params.id);
    if (!builtin) {
      return reply.code(404).send({ error: 'Built-in knowledge rule not found' });
    }
    const changedBy = workbenchActor(request, request.body?.changedBy);
    const ts = nowIso();

    const snapshotVersion = runTransaction(app.db, () => restoreBuiltin(builtin, changedBy, ts));

    logAudit(app.db, {
      actor: changedBy,
      action: 'knowledge_rule.reset',
      entityType: 'knowledge_rule',
      entityId: builtin.id,
      payload: { snapshotVersion }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(builtin.id) as unknown as KnowledgeRuleRow;
    return { ok: true, rule: mapRuleRow(row) } satisfies KnowledgeRuleOkResponse;
  };

  app.post<{ Params: { id: string }; Body?: { changedBy?: string } }>(
    '/api/knowledge/rules/:id/reset',
    handleResetBuiltinRule
  );

  const handleResetAllBuiltinRules = async (request: ActorSource & { body?: { changedBy?: string } }) => {
    const changedBy = workbenchActor(request, request.body?.changedBy);
    const ts = nowIso();
    const resetIds: string[] = [];

    runTransaction(app.db, () => {
      for (const builtin of BUILTIN_KNOWLEDGE_RULES) {
        restoreBuiltin(builtin, changedBy, ts);
        resetIds.push(builtin.id);
      }
    });

    logAudit(app.db, {
      actor: changedBy,
      action: 'knowledge_rule.reset_builtins',
      entityType: 'knowledge_rule',
      entityId: 'builtins',
      payload: { count: resetIds.length, resetIds }
    });

    return { ok: true, resetCount: resetIds.length, resetIds };
  };

  app.post<{ Body?: { changedBy?: string } }>('/api/knowledge/rules/reset-builtins', handleResetAllBuiltinRules);
  app.post<{ Body?: { changedBy?: string } }>('/api/knowledge/reset-builtins', handleResetAllBuiltinRules);

  const handlePurgeDisabledRules = async (request: { workbenchProjectScope?: Set<string>; body?: { projectId?: string | null } }) => {
    const projectId =
      typeof request.body?.projectId === 'string' && request.body.projectId.trim()
        ? request.body.projectId.trim()
        : null;

    const access = projectScopeSql(request.workbenchProjectScope, 'project_id');
    const builtinIds = JSON.stringify(BUILTIN_KNOWLEDGE_RULES.map(r => r.id));
    const deletedCount = runTransaction(app.db, () => {
      const res = projectId
        ? app.db.prepare(`DELETE FROM knowledge_rules WHERE enabled = 0 AND category='rule' AND id NOT IN (SELECT rule_id FROM rule_review_drafts WHERE status='pending') AND id NOT IN (SELECT rule_id FROM skill_metadata) AND project_id = ? AND id NOT IN (SELECT value FROM json_each(?))`).run(projectId, builtinIds)
        : app.db.prepare(`DELETE FROM knowledge_rules WHERE enabled = 0 AND category='rule' AND id NOT IN (SELECT rule_id FROM rule_review_drafts WHERE status='pending') AND id NOT IN (SELECT rule_id FROM skill_metadata) AND ${access.sql} AND id NOT IN (SELECT value FROM json_each(?))`).run(...access.params, builtinIds);
      return Number(res.changes ?? 0);
    });

    logAudit(app.db, {
      projectId,
      action: 'knowledge_rule.purge_disabled',
      entityType: 'knowledge_rule',
      entityId: projectId ?? 'global',
      payload: { deletedCount }
    });

    return { ok: true, deletedCount } satisfies PurgeDisabledResponse;
  };

  app.post<{ Body?: { projectId?: string | null } }>('/api/knowledge/purge-disabled', handlePurgeDisabledRules);
  app.post<{ Body?: { projectId?: string | null } }>('/api/knowledge/rules/purge-disabled', handlePurgeDisabledRules);

  app.delete<{ Params: { id: string } }>('/api/knowledge/rules/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string | null; title: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    if (isBuiltinKnowledgeRule(existing.id)) {
      return reply.code(409).send({ error: '内置规则可停用，停用状态跨重启保留' });
    }
    app.db.prepare('DELETE FROM knowledge_rules WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      action: 'knowledge_rule.delete',
      entityType: 'knowledge_rule',
      entityId: existing.id,
      payload: { title: existing.title }
    });
    return { ok: true } satisfies OkResponse;
  });
}
