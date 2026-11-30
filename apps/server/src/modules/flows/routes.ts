import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { gcUnreferencedProjectBlobs } from '../../utils/project-assets.js';
import {
  allocateNextVersionNum,
  formatVersionedCode,
  parseBaseCodeAndVersion
} from '../requirements/page-code.js';
import { normalizeCanonicalKey } from '../page-graph/service.js';
import { resolveReviewActor } from '../review/auth.js';
import {
  type FlowNodeInput,
  listProjectFlows,
  replaceFlowNodes
} from './service.js';

function resolveProject(db: FastifyInstance['db'], idOrSlug: string) {
  return db
    .prepare('SELECT id, slug FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(idOrSlug, idOrSlug) as { id: string; slug: string } | undefined;
}

function resolveRequirement(db: FastifyInstance['db'], projectId: string, reqId: string) {
  return db
    .prepare('SELECT id, code, title FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
    .get(reqId, projectId) as { id: string; code: string; title: string } | undefined;
}

export async function registerFlowRoutes(app: FastifyInstance): Promise<void> {
  // List all flows in a project (supports review-site guest/member visibility scope)
  app.get<{
    Params: { id: string };
    Querystring: { requirementId?: string; endpointId?: string };
  }>('/api/projects/:id/flows', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const actor = resolveReviewActor(app.db, request, project.id);
    const flows = listProjectFlows(app.db, project.id, {
      requirementId: request.query.requirementId,
      endpointId: request.query.endpointId,
      allowedRequirementIds: actor.allowedRequirementIds
    });
    return { flows };
  });

  // List flows for a specific requirement
  app.get<{
    Params: { id: string; reqId: string };
    Querystring: { endpointId?: string };
  }>('/api/projects/:id/requirements/:reqId/flows', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: 'Requirement not found' });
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
      endpointId?: string | null;
      sortOrder?: number;
      nodes?: FlowNodeInput[];
    };
  }>('/api/projects/:id/requirements/:reqId/flows', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: 'Requirement not found' });

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    if (!title) return reply.code(400).send({ error: '流程标题不能为空' });

    const ts = nowIso();
    const flowId = createId('flw');
    const maxSort = app.db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
      .get(req.id) as { m: number };
    const sortOrder = Number.isFinite(body.sortOrder) ? Number(body.sortOrder) : Number(maxSort.m) + 1;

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
      endpointId?: string | null;
      sortOrder?: number;
      nodes?: FlowNodeInput[];
    };
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const existing = app.db
      .prepare('SELECT id, title, description, endpoint_id, sort_order FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.flowId, project.id, request.params.reqId) as
      | { id: string; title: string; description: string; endpoint_id: string | null; sort_order: number }
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Flow not found' });

    const body = request.body ?? {};
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    if (!title) return reply.code(400).send({ error: '流程标题不能为空' });
    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    const endpointId = body.endpointId !== undefined ? body.endpointId : existing.endpoint_id;
    const sortOrder = body.sortOrder !== undefined ? Number(body.sortOrder) : existing.sort_order;
    const ts = nowIso();

    try {
      runTransaction(app.db, () => {
        app.db
          .prepare(
            `UPDATE requirement_flows
             SET title = ?, description = ?, endpoint_id = ?, sort_order = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(title, description, endpointId, sortOrder, ts, existing.id);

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
    Params: { id: string; reqId: string; flowId: string };
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const existing = app.db
      .prepare('SELECT id, title FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.flowId, project.id, request.params.reqId) as { id: string; title: string } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Flow not found' });

    runTransaction(app.db, () => {
      app.db.prepare('DELETE FROM requirement_flows WHERE id = ?').run(existing.id);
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
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: 'Requirement not found' });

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

    const clonedNodes: FlowNodeInput[] = source.nodes.map((n, idx) => ({
      pageId: n.pageId,
      nodeRole: 'reused',
      triggerLabel: n.triggerLabel,
      sortOrder: idx,
      branches: n.branches.map((b, bIdx) => ({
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

  /**
   * "基于此页生成新版本并切换":
   * Clones the node's currently bound page (vN) into a new page version (vN+1) owned by `reqId`
   * (supports both cross-requirement revision AND same-requirement milestone revision),
   * copies its HTML folder on disk, and atomically switches this flow node to the new page_id
   * with node_role = 'modified', while preserving vN intact in the version chain.
   */
  app.post<{
    Params: { id: string; reqId: string; flowId: string; nodeId: string };
    Body: { title?: string; changeNote?: string };
  }>('/api/projects/:id/requirements/:reqId/flows/:flowId/nodes/:nodeId/upgrade', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const req = resolveRequirement(app.db, project.id, request.params.reqId);
    if (!req) return reply.code(404).send({ error: 'Requirement not found' });

    const node = app.db
      .prepare(
        `SELECT n.id, n.flow_id, n.page_id
         FROM requirement_flow_nodes n
         JOIN requirement_flows f ON f.id = n.flow_id
         WHERE n.id = ? AND f.id = ? AND f.project_id = ? AND f.requirement_id = ?`
      )
      .get(request.params.nodeId, request.params.flowId, project.id, req.id) as
      | { id: string; flow_id: string; page_id: string }
      | undefined;
    if (!node) return reply.code(404).send({ error: 'Flow node not found' });

    const sourcePage = app.db
      .prepare(
        `SELECT id, project_id, requirement_id, endpoint_id, code, base_code, version_num,
                legacy_code, spec_md, title, entry_file, sort_order, is_reusable, menu_path, canonical_key
         FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
      )
      .get(node.page_id, project.id) as
      | {
          id: string;
          project_id: string;
          requirement_id: string;
          endpoint_id: string | null;
          code: string;
          base_code: string | null;
          version_num: number | null;
          legacy_code: string | null;
          spec_md: string | null;
          title: string;
          entry_file: string;
          sort_order: number;
          is_reusable: number;
          menu_path: string;
          canonical_key: string;
        }
      | undefined;
    if (!sourcePage) return reply.code(404).send({ error: 'Bound page not found' });

    const ts = nowIso();
    const newPageId = createId('pg');
    const sourceParsed = parseBaseCodeAndVersion(sourcePage.code);
    const baseCode =
      (sourcePage.base_code ?? '').trim().toUpperCase() ||
      (sourceParsed.versionNum !== null ? sourceParsed.baseCode : sourcePage.code.trim().toUpperCase());
    const nextVersionNum = allocateNextVersionNum(app.db, project.id, sourcePage.endpoint_id, baseCode);
    const nextCode = formatVersionedCode(baseCode, nextVersionNum);
    const canonicalKey =
      (sourcePage.canonical_key ?? '').trim() ||
      normalizeCanonicalKey(baseCode || sourcePage.code, sourcePage.title, sourcePage.endpoint_id);
    const title = String(request.body?.title ?? '').trim() || sourcePage.title;
    const changeNote = String(request.body?.changeNote ?? '').trim();

    runTransaction(app.db, () => {
      if (!sourcePage.canonical_key?.trim()) {
        app.db.prepare('UPDATE pages SET canonical_key = ? WHERE id = ?').run(canonicalKey, sourcePage.id);
      }

      app.db
        .prepare(
          `INSERT INTO pages (
             id, project_id, requirement_id, endpoint_id, code, base_code, version_num, legacy_code,
             title, entry_file, spec_md, sort_order, is_reusable, menu_path, canonical_key,
             source_page_id, change_role, change_note, review_status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'modified', ?, 'ready', ?, ?)`
        )
        .run(
          newPageId,
          project.id,
          req.id,
          sourcePage.endpoint_id,
          nextCode,
          baseCode,
          nextVersionNum,
          sourcePage.legacy_code ?? '',
          title,
          sourcePage.entry_file || 'index.html',
          sourcePage.spec_md ?? '',
          sourcePage.sort_order,
          sourcePage.is_reusable ?? 1,
          sourcePage.menu_path ?? '',
          canonicalKey,
          sourcePage.id,
          changeNote,
          ts,
          ts
        );

      // Switch the flow node to point to the newly created v(N+1) page
      app.db
        .prepare(
          `UPDATE requirement_flow_nodes
           SET page_id = ?, node_role = 'modified', updated_at = ?
           WHERE id = ?`
        )
        .run(newPageId, ts, node.id);

      app.db
        .prepare('UPDATE requirement_flows SET updated_at = ? WHERE id = ?')
        .run(ts, node.flow_id);

      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: 'requirement_flow.node_upgraded',
        entityType: 'requirement_flow_node',
        entityId: node.id,
        payload: {
          flowId: node.flow_id,
          requirementId: req.id,
          sourcePageId: sourcePage.id,
          newPageId,
          nextCode,
          nextVersionNum
        }
      });
    });

    // Copy page-local HTML folder on disk (blobs/ are already shared by hash, so this only copies tiny HTML)
    const assetsRoot = resolveAssetsRootDir(app.db.location());
    const srcDir = join(assetsRoot, project.slug, 'pages', sourcePage.id);
    const dstDir = join(assetsRoot, project.slug, 'pages', newPageId);
    if (existsSync(srcDir)) {
      mkdirSync(join(assetsRoot, project.slug, 'pages'), { recursive: true, mode: 0o755 });
      cpSync(srcDir, dstDir, { recursive: true });
    }

    const [updatedFlow] = listProjectFlows(app.db, project.id, { requirementId: req.id }).filter(
      f => f.id === node.flow_id
    );
    return reply.code(201).send({
      pageId: newPageId,
      code: nextCode,
      versionNum: nextVersionNum,
      flow: updatedFlow
    });
  });

  // Dry-run or execute orphan blob GC for a project
  app.post<{
    Params: { id: string };
    Body: { dryRun?: boolean };
  }>('/api/projects/:id/blobs/gc', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const assetsRoot = resolveAssetsRootDir(app.db.location());
    const projectRoot = join(assetsRoot, project.slug);
    const result = gcUnreferencedProjectBlobs(projectRoot, {
      dryRun: request.body?.dryRun !== false
    });
    return { ok: true, dryRun: request.body?.dryRun !== false, ...result };
  });
}
