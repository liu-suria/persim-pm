import type { FastifyInstance, FastifyRequest } from 'fastify';
import { CreateFlowRuleSchema, UpdateFlowRuleSchema } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso } from '../../utils/ids.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review/guest-session.js';
import { resolveReviewActor } from '../review/auth.js';
import { snapshotRows } from '../review/snapshot-rows.js';
import { reviewFlowRows, reviewNotificationRows, visibleFlowRules, visibleNotifications } from './review-relations.js';
import { reviewReadContext, visibleReviewPages } from '../review/visible-pages.js';
import { CascadeConflict, checkRelatedPage, checkRequirement, deleteFlowRules, FlowError, mapFlowRuleRow, projectPage,
  readFlowRule, writeFlowRule } from './flow-rules.js';

function resolveProject(app: FastifyInstance, idOrSlug: string) {
  return app.db.prepare('SELECT id FROM projects WHERE (id=? OR slug=?) AND deleted_at IS NULL')
    .get(idOrSlug, idOrSlug) as { id: string } | undefined;
}

export function registerFlowRuleRoutes(app: FastifyInstance, requireAuth: boolean): void {
  /** v2.13.4: a project-scoped workbench account must be scoped to the project the handler resolved. */
  function checkWorkbenchScope(request: FastifyRequest, projectId: string) {
    if (request.workbenchProjectScope && !request.workbenchProjectScope.has(projectId)) {
      throw new FlowError(403, '当前账号无权访问该项目');
    }
  }
  function writeScope(request: FastifyRequest, projectId: string) {
    checkWorkbenchScope(request, projectId);
    const actor = resolveReviewActor(app.db, request, projectId);
    const local = !requireAuth && !actor.isMemberOrWorkbench && !verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
    if (!local && !actor.workbenchSession && !(actor.memberSession && actor.rolePermissions.canEditSpec)) {
      throw new FlowError(403, '当前账号没有编辑页面规范的权限');
    }
    return actor.allowedRequirementIds;
  }
  function readAccess(request: FastifyRequest, projectId: string) {
    checkWorkbenchScope(request, projectId);
    const { snapshot, actorInfo } = reviewReadContext(app.db, request, projectId, requireAuth);
    const scope = actorInfo.allowedRequirementIds;
    const pages = visibleReviewPages(app.db, projectId, snapshot, scope);
    return { snapshot, scope, visible: new Map(pages.map(page => [String(page.id), page])) };
  }

  app.get<{ Params: { id: string }; Querystring: { pageId?: string; requirementId?: string } }>(
    '/api/projects/:id/flow-rules', async (request, reply) => {
      const project = resolveProject(app, request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const { visible, scope, snapshot } = readAccess(request, project.id);
      const pid = request.query.pageId?.trim();
      if (pid && !visible.has(pid)) return reply.code(404).send({ error: 'Page not visible' });
      const rid = request.query.requirementId?.trim();
      if (rid) {
        if (snapshot) {
          if (!snapshotRows(snapshot, 'requirements').some(r => r.id === rid)) throw new FlowError(404, 'Requirement not found');
          if (scope && !scope.has(rid)) throw new FlowError(403, '当前账号无权查看该需求');
        } else {
          checkRequirement(app.db, project.id, rid, scope);
        }
      }
      const rows = visibleFlowRules(reviewFlowRows(app.db, project.id, snapshot), new Set(visible.keys()), scope);
      return { rules: rows.filter(r => (!rid || r.requirement_id === rid) &&
        (!pid || [r.page_id, r.source_page_id, r.target_page_id].includes(pid))).map(mapFlowRuleRow) };
    }
  );

  app.post<{ Params: { id: string } }>('/api/projects/:id/flow-rules', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const scope = writeScope(request, project.id);
    const parsed = CreateFlowRuleSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0].message });
    const rule = runTransaction(app.db, () => writeFlowRule(app.db, project.id, parsed.data.pageId, parsed.data, { scope }));
    return reply.code(201).send({ ok: true, rule });
  });

  app.patch<{ Params: { id: string; ruleId: string } }>('/api/projects/:id/flow-rules/:ruleId', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const parsed = UpdateFlowRuleSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0].message });
    const rule = runTransaction(app.db, () => {
      const scope = writeScope(request, project.id);
      const existing = readFlowRule(app.db, project.id, request.params.ruleId);
      return writeFlowRule(app.db, project.id, existing.pageId, parsed.data, { existing, scope });
    });
    return { ok: true, rule };
  });

  app.delete<{ Params: { id: string; ruleId: string }; Body: { expectedDescendantIds?: string[]; expectedVersions?: Record<string, string> } }>('/api/projects/:id/flow-rules/:ruleId', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const id = request.params.ruleId;
    const expectedDescendantIds = request.body?.expectedDescendantIds;
    if (expectedDescendantIds !== undefined && (!Array.isArray(expectedDescendantIds) ||
        expectedDescendantIds.some(value => typeof value !== 'string' || !value.trim()))) {
      return reply.code(400).send({ error: 'expectedDescendantIds 必须是规则 ID 数组' });
    }
    const expectedVersions = request.body?.expectedVersions;
    if (expectedVersions !== undefined && (typeof expectedVersions !== 'object' || expectedVersions === null || Array.isArray(expectedVersions) ||
        Object.values(expectedVersions).some(v => typeof v !== 'string'))) {
      return reply.code(400).send({ error: 'expectedVersions 必须是 { 规则ID: 更新时间 } 对象' });
    }
    try {
      const affectedRuleIds = runTransaction(app.db, () =>
        deleteFlowRules(app.db, project.id, { id, expectedDescendantIds, expectedVersions, requireSeen: true }, writeScope(request, project.id)));
      return { ok: true, id, affectedRuleIds };
    } catch (err) {
      if (err instanceof CascadeConflict) return reply.code(409).send({ error: err.message, actualDescendantIds: err.actualDescendantIds });
      if (err instanceof FlowError) return reply.code(err.statusCode).send({ error: err.message });
      throw err;
    }
  });

  // ── Page Notifications CRUD (structured message / push triggers) ─────────────
  app.get<{ Params: { id: string; pageId: string } }>(
    '/api/projects/:id/pages/:pageId/notifications',
    async (request, reply) => {
      const project = resolveProject(app, request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const { visible, snapshot } = readAccess(request, project.id);
      if (!visible.has(request.params.pageId)) return reply.code(404).send({ error: 'Page not visible' });
      const rows = reviewNotificationRows(app.db, project.id, snapshot, request.params.pageId);
      return { notifications: visibleNotifications(rows, visible) };
    }
  );

  app.post<{
    Params: { id: string; pageId: string };
    Body: {
      requirementId?: string | null;
      triggerEvent?: string;
      channel?: string;
      title?: string;
      bodyTemplate?: string;
      targetPageId?: string | null;
      sortOrder?: number;
    };
  }>('/api/projects/:id/pages/:pageId/notifications', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const scope = writeScope(request, project.id);
    const result = runTransaction(app.db, () => {
      const pageRow = projectPage(app.db, project.id, request.params.pageId);
      checkRequirement(app.db, project.id, pageRow.requirement_id, scope);
      const body = request.body ?? {};
      if (body.requirementId) checkRequirement(app.db, project.id, String(body.requirementId).trim(), scope);
      const targetPageId = String(body.targetPageId ?? '').trim() || null;
      if (targetPageId) checkRelatedPage(app.db, project.id, pageRow, targetPageId, scope);

      const id = createId('pnf');
      const ts = nowIso();
      app.db
        .prepare(
          `INSERT INTO page_notifications (
            id, project_id, page_id, trigger_event, channel, title, body_template, target_page_id, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          project.id,
          pageRow.id,
          String(body.triggerEvent ?? '').trim(),
          String(body.channel ?? 'in_app').trim() || 'in_app',
          String(body.title ?? '').trim(),
          String(body.bodyTemplate ?? '').trim(),
          targetPageId,
          Number.isFinite(body.sortOrder) ? Number(body.sortOrder) : 0,
          ts,
          ts
        );

      return {
        ok: true,
        notification: {
          id,
          projectId: project.id,
          pageId: pageRow.id,
          triggerEvent: String(body.triggerEvent ?? '').trim(),
          channel: String(body.channel ?? 'in_app').trim() || 'in_app',
          title: String(body.title ?? '').trim(),
          bodyTemplate: String(body.bodyTemplate ?? '').trim(),
          targetPageId,
          sortOrder: Number.isFinite(body.sortOrder) ? Number(body.sortOrder) : 0,
          createdAt: ts,
          updatedAt: ts,
        },
      };
    });
    return reply.code(201).send(result);
  });

  app.delete<{ Params: { id: string; pageId: string; notifId: string } }>(
    '/api/projects/:id/pages/:pageId/notifications/:notifId',
    async (request, reply) => {
      const project = resolveProject(app, request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const scope = writeScope(request, project.id);
      const owner = projectPage(app.db, project.id, request.params.pageId);
      checkRequirement(app.db, project.id, owner.requirement_id, scope);
      const res = app.db
        .prepare('DELETE FROM page_notifications WHERE id = ? AND project_id = ? AND page_id = ?')
        .run(request.params.notifId, project.id, request.params.pageId);
      if (Number(res.changes) === 0) return reply.code(404).send({ error: 'Notification not found' });
      return { ok: true, id: request.params.notifId };
    }
  );
}
