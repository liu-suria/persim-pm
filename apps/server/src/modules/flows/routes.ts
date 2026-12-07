import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { gcUnreferencedProjectBlobs } from '../../utils/project-assets.js';
import { upgradeFlowNode, type UpgradeInput } from './upgrade-node.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { readReviewStoryboard } from './storyboard.js';
import { reviewReadContext } from '../isolation/visible-pages.js';
import {
  listProjectFlowBlueprints,
  listProjectFlows,
  latestFlowVersionId
} from './service.js';
import {
  checkBoardEndpoint,
  blueprintCode,
  boardSortOrder,
  nextBoardRevision,
  type FlowCanvasUpdateInput,
  type FlowNodeInput,
  replaceFlowNodes,
  updateFlowCanvas
} from './board-writes.js';
import { CommandError } from '../../utils/command.js';

function resolveRequirement(db: FastifyInstance['db'], projectId: string, reqId: string) {
  return db
    .prepare('SELECT id, code, title FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
    .get(reqId, projectId) as { id: string; code: string; title: string } | undefined;
}

function reviewBoard(app: FastifyInstance, request: FastifyRequest, projectId: string) {
  const { snapshot, actorInfo, guestSession } = reviewReadContext(app.db, request, projectId, app.authRequired, true);
  if (!request.reviewSiteProjectId && !actorInfo.memberSession && !guestSession && (actorInfo.workbenchSession || !app.authRequired)) {
    return null; // The workbench manages live boards, including unbound blueprints.
  }
  return readReviewStoryboard(app.db, projectId, snapshot, actorInfo.allowedRequirementIds);
}

const boardWriteOptions = {
  errorHandler(error: Error & {statusCode?: number}, _request: FastifyRequest, reply: FastifyReply) {
    if (!error.statusCode || error.statusCode >= 500) throw error;
    return reply.code(error.statusCode).send({error:error.message});
  }
};

export async function registerFlowRoutes(app: FastifyInstance): Promise<void> {
  // ── Project-level Main Flow Blueprints (v1.2.3) ────────────────────────────
  app.get<{
    Params: { id: string };
    Querystring: { endpointId?: string };
  }>('/api/projects/:id/project-flows', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const review = reviewBoard(app, request, project.id);
    const projectFlows = review
      ? review.projectFlows.filter(f => !request.query.endpointId || f.endpointId === request.query.endpointId)
      : listProjectFlowBlueprints(app.db, project.id, request.query);
    return { projectFlows };
  });

  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      code?: string;
      description?: string;
      status?: 'active' | 'archived';
      endpointId?: string | null;
      expectedUpdatedAt?: string;
      sortOrder?: number;
    };
  }>('/api/projects/:id/project-flows', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    if (!title) return reply.code(400).send({ error: '主流程标题不能为空' });

    const ts = nowIso();
    const pfId = createId('pfl');
    const endpointId = body.endpointId ?? null;
    runTransaction(app.db, () => {
      checkBoardEndpoint(app.db, project.id, endpointId);
      const maxSort = app.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_flows WHERE project_id = ?')
        .get(project.id) as { m: number };
      const sortOrder = boardSortOrder(body.sortOrder, Number(maxSort.m) + 1);

      let code = blueprintCode(body.code, '');
      if (!code) {
        const ep = endpointId
          ? (app.db.prepare('SELECT code_prefix FROM endpoints WHERE id = ? AND project_id = ?').get(endpointId, project.id) as
              | { code_prefix: string | null }
              | undefined)
          : undefined;
        const prefix = ep?.code_prefix ? `F-${ep.code_prefix.toUpperCase()}` : 'F';
        const used = new Set(app.db.prepare('SELECT code FROM project_flows WHERE project_id=? AND endpoint_id IS ?')
          .all(project.id, endpointId).map(row => String(row.code).toUpperCase()));
        let number = 1;
        do { code = `${prefix}-${String(number++).padStart(2, '0')}`; } while (used.has(code));
      } else if (app.db.prepare('SELECT 1 FROM project_flows WHERE project_id=? AND endpoint_id IS ? AND code=? COLLATE NOCASE')
          .get(project.id, endpointId, code)) {
        throw new CommandError('同一端已有此蓝图编号', 409);
      }
      app.db
        .prepare(
          `INSERT INTO project_flows
             (id, project_id, endpoint_id, code, title, description, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(pfId, project.id, endpointId, code, title, String(body.description ?? '').trim(), sortOrder, ts, ts);

      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'project_flow.created',
        entityType: 'project_flow',
        entityId: pfId,
        payload: { code, title, endpointId }
      });
    });

    const [created] = listProjectFlowBlueprints(app.db, project.id).filter(f => f.id === pfId);
    return reply.code(201).send({ projectFlow: created });
  });

  app.put<{
    Params: { id: string; pfId: string };
    Body: {
      title?: string;
      code?: string;
      description?: string;
      status?: 'active' | 'archived';
      endpointId?: string | null;
      expectedUpdatedAt?: string;
      sortOrder?: number;
    };
  }>('/api/projects/:id/project-flows/:pfId', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const existing = app.db
      .prepare("SELECT id, code, title, description, COALESCE(status, 'active') AS status, endpoint_id, sort_order, updated_at FROM project_flows WHERE id = ? AND project_id = ?")
      .get(request.params.pfId, project.id) as
      | { id: string; code: string; title: string; description: string; status: string; endpoint_id: string | null; sort_order: number; updated_at: string }
      | undefined;
    if (!existing) return reply.code(404).send({ error: '主流程不存在' });

    const body = request.body ?? {};
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    if (!title) return reply.code(400).send({ error: '主流程标题不能为空' });
    const code = blueprintCode(body.code, existing.code);
    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const status: 'active' | 'archived' =
      body.status !== undefined
        ? body.status === 'archived'
          ? 'archived'
          : 'active'
        : existing.status === 'archived'
          ? 'archived'
          : 'active';
    const endpointId = body.endpointId !== undefined ? body.endpointId : existing.endpoint_id;
    checkBoardEndpoint(app.db, project.id, endpointId);
    const sortOrder = boardSortOrder(body.sortOrder, existing.sort_order);
    const ts = nextBoardRevision(existing.updated_at, body.expectedUpdatedAt);

    runTransaction(app.db, () => {
      if ((code !== existing.code || endpointId !== existing.endpoint_id) &&
          app.db.prepare('SELECT 1 FROM project_flows WHERE project_id=? AND endpoint_id IS ? AND code=? COLLATE NOCASE AND id!=?')
            .get(project.id, endpointId, code, existing.id))
        throw new CommandError('同一端已有此蓝图编号', 409);
      const write = app.db
        .prepare(
          `UPDATE project_flows
           SET code = ?, title = ?, description = ?, status = ?, endpoint_id = ?, sort_order = ?, updated_at = ?
           WHERE id = ? AND updated_at = ?`
        )
        .run(code, title, description, status, endpointId, sortOrder, ts, existing.id, existing.updated_at);
      if (!write.changes) throw new CommandError('蓝图已更新，请重新读取', 409);

      // Keep all bound requirement flows' title/description in sync with the project flow blueprint
      app.db
        .prepare(
          `UPDATE requirement_flows
           SET title = ?, description = ?, updated_at = ?
           WHERE project_flow_id = ?`
        )
        .run(title, description, ts, existing.id);

      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'project_flow.updated',
        entityType: 'project_flow',
        entityId: existing.id,
        payload: { code, title }
      });
    });

    const [updated] = listProjectFlowBlueprints(app.db, project.id).filter(f => f.id === existing.id);
    return { projectFlow: updated };
  });

  app.delete<{
    Body: { expectedUpdatedAt?: string };
    Querystring: { expectedUpdatedAt?: string };
    Params: { id: string; pfId: string };
  }>('/api/projects/:id/project-flows/:pfId', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const existing = app.db
      .prepare('SELECT id, code, title, updated_at FROM project_flows WHERE id = ? AND project_id = ?')
      .get(request.params.pfId, project.id) as { id: string; code: string; title: string; updated_at: string } | undefined;
    if (!existing) return reply.code(404).send({ error: '主流程不存在' });

    runTransaction(app.db, () => {
      nextBoardRevision(existing.updated_at, request.body?.expectedUpdatedAt ?? request.query.expectedUpdatedAt, true);
      const bound = app.db.prepare('SELECT id,updated_at FROM requirement_flows WHERE project_flow_id=?').all(existing.id);
      for (const flow of bound) {
        app.db.prepare('UPDATE requirement_flows SET updated_at=? WHERE id=?').run(nextBoardRevision(String(flow.updated_at), undefined),flow.id);
      }
      const deleted = app.db.prepare('DELETE FROM project_flows WHERE id = ? AND updated_at = ?').run(existing.id, existing.updated_at);
      if (!deleted.changes) throw new CommandError('画板已更新，请重新读取', 409);
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'project_flow.deleted',
        entityType: 'project_flow',
        entityId: existing.id,
        payload: { code: existing.code, title: existing.title }
      });
    });
    return { ok: true, id: existing.id };
  });

  // Bind a project-level main flow to a requirement (auto-inherits latest bound requirement's nodes as 'reused')
  app.post<{
    Params: { id: string; reqId: string };
    Body: { projectFlowId?: string; inheritLatest?: boolean };
  }>('/api/projects/:id/requirements/:reqId/flows/bind', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: '需求不存在' });

    const pfId = String(request.body?.projectFlowId ?? '').trim();
    if (!pfId) return reply.code(400).send({ error: '请选择要绑定的项目主流程' });
    return runTransaction(app.db, () => {
      const pf = app.db
        .prepare('SELECT id, code, title, description, endpoint_id FROM project_flows WHERE id = ? AND project_id = ?')
        .get(pfId, project.id) as
        | { id: string; code: string; title: string; description: string; endpoint_id: string | null }
        | undefined;
      if (!pf) return reply.code(404).send({ error: '项目主流程不存在' });

      const dup = app.db
        .prepare('SELECT id FROM requirement_flows WHERE requirement_id = ? AND project_flow_id = ?')
        .get(req.id, pf.id) as { id: string } | undefined;
      if (dup) {
        const flow = listProjectFlows(app.db, project.id, { requirementId: req.id }).find(f => f.id === dup.id);
        return { flow, inheritedCount: 0, alreadyBound: true };
      }

      checkBoardEndpoint(app.db, project.id, pf.endpoint_id);
      let inheritedFromFlowId: string | null = null;
      const inheritLatest = request.body?.inheritLatest !== false;
      let inheritedNodes: FlowNodeInput[] = [];
      if (inheritLatest) {
        const latestBoundId = latestFlowVersionId(app.db, project.id, pf.id, req.id);
        const latestBound = latestBoundId ? { id: latestBoundId } : undefined;
        if (latestBound) {
          const [source] = listProjectFlows(app.db, project.id).filter(f => f.id === latestBound.id);
          if (source) {
            inheritedFromFlowId = source.id;
            inheritedNodes = source.nodes
              .filter((n): n is typeof n & { pageId: string } => typeof n.pageId === 'string' && n.pageId.length > 0)
              .map((n, idx) => ({
                pageId: n.pageId,
                nodeRole: 'reused',
                triggerLabel: n.triggerLabel,
                sortOrder: idx,
                branches: n.branches
                  .filter((b): b is typeof b & { pageId: string } => typeof b.pageId === 'string' && b.pageId.length > 0)
                  .map((b, bIdx) => ({
                    pageId: b.pageId,
                    nodeRole: 'reused',
                    triggerLabel: b.triggerLabel,
                    sortOrder: bIdx
                  }))
              }));
          }
        }
      }

      const ts = nowIso();
      const flowId = createId('flw');
      const maxSort = app.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
        .get(req.id) as { m: number };

      app.db
        .prepare(
          `INSERT INTO requirement_flows
             (id, project_id, requirement_id, project_flow_id, endpoint_id, title, description, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          flowId,
          project.id,
          req.id,
          pf.id,
          pf.endpoint_id,
          pf.title,
          pf.description,
          Number(maxSort.m) + 1,
          ts,
          ts
        );
      if (inheritedNodes.length > 0) {
        replaceFlowNodes(app.db, project.id, flowId, inheritedNodes);
      }
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'requirement_flow.bound',
        entityType: 'requirement_flow',
        entityId: flowId,
        payload: { requirementId: req.id, projectFlowId: pf.id, inheritedFromFlowId, inheritedCount: inheritedNodes.length }
      });

      const [created] = listProjectFlows(app.db, project.id, { requirementId: req.id }).filter(
        f => f.id === flowId
      );
      return reply.code(201).send({ flow: created, inheritedCount: inheritedNodes.length, inheritedFromFlowId });
    });
  });

  // List all flows in a project (supports review-site guest/member visibility scope)
  app.get<{
    Params: { id: string };
    Querystring: { requirementId?: string; endpointId?: string };
  }>('/api/projects/:id/flows', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const review = reviewBoard(app, request, project.id);
    const flows = review
      ? review.requirementFlows.filter(f => (!request.query.endpointId || f.endpointId === request.query.endpointId) &&
        (!request.query.requirementId || f.requirementId === request.query.requirementId))
      : listProjectFlows(app.db, project.id, request.query);
    return { flows };
  });

  // List flows for a specific requirement
  app.get<{
    Params: { id: string; reqId: string };
    Querystring: { endpointId?: string };
  }>('/api/projects/:id/requirements/:reqId/flows', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: '需求不存在' });
    const flows = listProjectFlows(app.db, project.id, {
      requirementId: req.id,
      endpointId: request.query.endpointId
    });
    return { flows };
  });

  // Create a new main flow storyboard under a requirement
  app.post<{
    Params: { id: string; reqId: string };
    Body: {
      title?: string;
      description?: string;
      status?: 'active' | 'archived';
      endpointId?: string | null;
      expectedUpdatedAt?: string;
      sortOrder?: number;
      nodes?: FlowNodeInput[];
    };
  }>('/api/projects/:id/requirements/:reqId/flows', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: '需求不存在' });

    const body = request.body ?? {};
    if (body.nodes !== undefined && !Array.isArray(body.nodes)) return reply.code(400).send({error:'nodes 必须是数组'});
    const title = String(body.title ?? '').trim();
    if (!title) return reply.code(400).send({ error: '流程标题不能为空' });
    checkBoardEndpoint(app.db, project.id, body.endpointId);

    const ts = nowIso();
    const flowId = createId('flw');
    const maxSort = app.db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
      .get(req.id) as { m: number };
    const sortOrder = boardSortOrder(body.sortOrder, Number(maxSort.m) + 1);

    try {
      runTransaction(app.db, () => {
        app.db
          .prepare(
            `INSERT INTO requirement_flows
               (id, project_id, requirement_id, endpoint_id, title, description, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            flowId,
            project.id,
            req.id,
            body.endpointId ?? null,
            title,
            String(body.description ?? '').trim(),
            sortOrder,
            ts,
            ts
          );

        if (Array.isArray(body.nodes) && body.nodes.length > 0) {
          replaceFlowNodes(app.db, project.id, flowId, body.nodes);
        }

        logAudit(app.db, {
          projectId: project.id,
          actor: workbenchActor(request),
          action: 'requirement_flow.created',
          entityType: 'requirement_flow',
          entityId: flowId,
          payload: { requirementId: req.id, title }
        });
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 500;
      return reply.code(status).send({ error: (err as Error).message });
    }

    const [created] = listProjectFlows(app.db, project.id, { requirementId: req.id }).filter(
      f => f.id === flowId
    );
    return reply.code(201).send({ flow: created });
  });

  // Update a flow's metadata and/or nodes atomically
  app.put<{
    Params: { id: string; reqId: string; flowId: string };
    Body: {
      title?: string;
      description?: string;
      status?: 'active' | 'archived';
      endpointId?: string | null;
      expectedUpdatedAt?: string;
      sortOrder?: number;
      nodes?: FlowNodeInput[];
    };
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    if (!resolveRequirement(app.db, project.id, request.params.reqId)) return reply.code(404).send({ error: '需求不存在' });
    const existing = app.db
      .prepare('SELECT id, title, description, endpoint_id, sort_order, updated_at FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.flowId, project.id, request.params.reqId) as
      | { id: string; title: string; description: string; endpoint_id: string | null; sort_order: number; updated_at: string }
      | undefined;
    if (!existing) return reply.code(404).send({ error: '流程不存在' });

    const body = request.body ?? {};
    if (body.nodes !== undefined && !Array.isArray(body.nodes)) return reply.code(400).send({error:'nodes 必须是数组'});
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    if (!title) return reply.code(400).send({ error: '流程标题不能为空' });
    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const endpointId = body.endpointId !== undefined ? body.endpointId : existing.endpoint_id;
    checkBoardEndpoint(app.db, project.id, endpointId);
    const sortOrder = boardSortOrder(body.sortOrder, existing.sort_order);
    const ts = nextBoardRevision(existing.updated_at, body.expectedUpdatedAt, body.nodes !== undefined);

    try {
      runTransaction(app.db, () => {
        const write = app.db
          .prepare(
            `UPDATE requirement_flows
             SET title = ?, description = ?, endpoint_id = ?, sort_order = ?, updated_at = ?
             WHERE id = ? AND updated_at = ?`
          )
          .run(title, description, endpointId, sortOrder, ts, existing.id, existing.updated_at);
        if (!write.changes) throw new CommandError('画板已更新，请重新读取', 409);

        if (Array.isArray(body.nodes)) {
          replaceFlowNodes(app.db, project.id, existing.id, body.nodes);
        }

        logAudit(app.db, {
          projectId: project.id,
          actor: workbenchActor(request),
          action: 'requirement_flow.updated',
          entityType: 'requirement_flow',
          entityId: existing.id,
          payload: { requirementId: request.params.reqId, title }
        });
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 500;
      return reply.code(status).send({ error: (err as Error).message });
    }

    const [updated] = listProjectFlows(app.db, project.id, {
      requirementId: request.params.reqId
    }).filter(f => f.id === existing.id);
    return { flow: updated };
  });

  // Delete a flow (cascade deletes its nodes, never deletes pages)
  app.delete<{
    Body: { expectedUpdatedAt?: string };
    Querystring: { expectedUpdatedAt?: string };
    Params: { id: string; reqId: string; flowId: string };
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    if (!resolveRequirement(app.db, project.id, request.params.reqId)) return reply.code(404).send({error:'需求不存在'});
    const existing = app.db
      .prepare('SELECT id, title, updated_at FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.flowId, project.id, request.params.reqId) as { id: string; title: string; updated_at: string } | undefined;
    if (!existing) return reply.code(404).send({ error: '流程不存在' });

    runTransaction(app.db, () => {
      nextBoardRevision(existing.updated_at, request.body?.expectedUpdatedAt ?? request.query.expectedUpdatedAt, true);
      const deleted = app.db.prepare('DELETE FROM requirement_flows WHERE id = ? AND updated_at = ?').run(existing.id, existing.updated_at);
      if (!deleted.changes) throw new CommandError('画板已更新，请重新读取', 409);
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'requirement_flow.deleted',
        entityType: 'requirement_flow',
        entityId: existing.id,
        payload: { requirementId: request.params.reqId, title: existing.title }
      });
    });
    return { ok: true, id: existing.id };
  });

  // Clone an existing flow from another requirement (all nodes start as 'reused')
  app.post<{
    Params: { id: string; reqId: string };
    Body: { sourceFlowId?: string; title?: string };
  }>('/api/projects/:id/requirements/:reqId/flows/clone', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: '需求不存在' });

    const sourceFlowId = String(request.body?.sourceFlowId ?? '').trim();
    if (!sourceFlowId) return reply.code(400).send({ error: '请指定要继承的源流程 sourceFlowId' });
    const [source] = listProjectFlows(app.db, project.id).filter(f => f.id === sourceFlowId);
    if (!source) return reply.code(404).send({ error: '源流程不存在' });

    const ts = nowIso();
    const newFlowId = createId('flw');
    const maxSort = app.db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
      .get(req.id) as { m: number };
    const title = String(request.body?.title ?? '').trim() || source.title;

    const clonedNodes: FlowNodeInput[] = source.nodes
      .filter((n): n is typeof n & { pageId: string } => typeof n.pageId === 'string' && n.pageId.length > 0)
      .map((n, idx) => ({
        pageId: n.pageId,
        nodeRole: 'reused',
        triggerLabel: n.triggerLabel,
        sortOrder: idx,
        branches: n.branches
          .filter((b): b is typeof b & { pageId: string } => typeof b.pageId === 'string' && b.pageId.length > 0)
          .map((b, bIdx) => ({
            pageId: b.pageId,
            nodeRole: 'reused',
            triggerLabel: b.triggerLabel,
            sortOrder: bIdx
          }))
      }));

    runTransaction(app.db, () => {
      app.db
        .prepare(
          `INSERT INTO requirement_flows
             (id, project_id, requirement_id, endpoint_id, title, description, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          newFlowId,
          project.id,
          req.id,
          source.endpointId,
          title,
          source.description,
          Number(maxSort.m) + 1,
          ts,
          ts
        );
      replaceFlowNodes(app.db, project.id, newFlowId, clonedNodes);
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'requirement_flow.cloned',
        entityType: 'requirement_flow',
        entityId: newFlowId,
        payload: { requirementId: req.id, sourceFlowId, title }
      });
    });

    const [created] = listProjectFlows(app.db, project.id, { requirementId: req.id }).filter(
      f => f.id === newFlowId
    );
    return reply.code(201).send({ flow: created });
  });

  app.post<{
    Params: { id: string; reqId: string; flowId: string; nodeId: string };
    Body: UpgradeInput;
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId/nodes/:nodeId/upgrade', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({error:PROJECT_NOT_FOUND});
    const req = resolveRequirement(app.db,project.id,request.params.reqId);
    if (!req) return reply.code(404).send({error:'需求不存在'});
    const {allowedRequirementIds} = resolveReviewActor(app.db,request,project.id);
    const {created,...result}=upgradeFlowNode(app.db,resolveAssetsRootDir(app.db.location()),project,req,
      request.params.flowId,request.params.nodeId,request.body ?? {},workbenchActor(request),allowedRequirementIds);
    const flow=listProjectFlows(app.db,project.id,{requirementId:req.id,allowedRequirementIds}).find(f=>f.id===request.params.flowId);
    return reply.code(created ? 201 : 200).send({...result,flow});
  });

  // Update 2D Flow Canvas 2.0 layout, node positions/lanes/terminal flags, and DAG edges
  app.put<{
    Params: { id: string; flowId: string };
    Body: FlowCanvasUpdateInput;
  }>('/api/projects/:id/requirement-flows/:flowId/canvas', boardWriteOptions, async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const body = request.body ?? {};
    runTransaction(app.db, () => {
      updateFlowCanvas(app.db, project.id, request.params.flowId, body);
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'requirement_flow.canvas_updated',
        entityType: 'requirement_flow',
        entityId: request.params.flowId,
        payload: {
          layoutDirection: body.layoutDirection,
          nodeCount: body.nodes?.length ?? 0,
          edgeCount: body.edges?.length,
          resetPositions: Boolean(body.resetPositions)
        }
      });
    });
    const updated = listProjectFlows(app.db, project.id).find(f => f.id === request.params.flowId);
    if (!updated) return reply.code(404).send({ error: '流程不存在' });
    return { flow: updated };
  });

  // Dry-run or execute orphan blob GC for a project
  app.post<{
    Params: { id: string };
    Body: { dryRun?: boolean };
  }>('/api/projects/:id/blobs/gc', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const assetsRoot = resolveAssetsRootDir(app.db.location());
    if (!/^[a-zA-Z0-9_-]+$/.test(project.slug)) return reply.code(409).send({error:'项目资源目录名无效'});
    const projectRoot = join(assetsRoot, project.slug);
    const result = runTransaction(app.db, () => gcUnreferencedProjectBlobs(projectRoot, {
      dryRun: request.body?.dryRun !== false
    }));
    return { ok: !result.blockedReason, dryRun: request.body?.dryRun !== false, ...result };
  });
}
