import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { issuePriority, type AnnotationsToWorkOrderResponse } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { mapAnnotationRowsWithComments, resolveAnnotationManager } from '../annotations/service.js';
import { annotationRequirementId, canAccessReviewTarget, isAnnotationWithinActorScope, resolveReviewTargetActor } from '../review-access/target-scope.js';
import { formatAnnotationsChecklist, mapOrderForReader, type AnnotationAnchorRow, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

/**
 * Review comments become a work order, or join an existing one, in one transaction. The routes keep
 * their annotation paths; the command creates and updates work orders, so it lives here.
 */
export type ConversionInput = {
  projectId?: string;
  annotationIds?: string[];
  transfer?: boolean;
  title?: string;
  note?: string;
  requirementId?: string | null;
  workflowType?: string;
  actor?: string;
};

export function convertAnnotationSelection(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: ConversionInput, actor: string) {
  return runTransaction(app.db, () => {
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const annotationIds = Array.isArray(body.annotationIds)
      ? Array.from(new Set(body.annotationIds.map(id => typeof id === 'string' ? id.trim() : '')))
      : [];

    if (!projectId) {
      return reply.code(400).send({ error: 'projectId is required' });
    }
    if (annotationIds.length === 0) {
      return reply.code(400).send({ error: 'annotationIds must be a non-empty array' });
    }

    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(projectId) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    const selectedIds = JSON.stringify(annotationIds);
    const rows = app.db
      .prepare(
        `SELECT a.* FROM annotations a LEFT JOIN work_orders wo ON wo.id = a.work_order_id
         WHERE a.project_id = ? AND (a.work_order_id IS NULL OR wo.project_id = a.project_id)
           AND a.id IN (SELECT value FROM json_each(?)) ORDER BY a.created_at ASC, a.id ASC`
      )
      .all(projectId, selectedIds) as unknown as AnnotationAnchorRow[];

    if (rows.length !== annotationIds.length) {
      return reply.code(404).send({ error: 'Annotations not found in project' });
    }

    // Idempotency: if all selected annotations are already bound to the same existing work order, return it
    const reader = resolveReviewTargetActor(app.db, request, projectId);
    const canViewPrd = reader.memberPermissions?.canViewPrd ?? true;
    const ownerByAnnotation = new Map(rows.map(row => [row.id, annotationRequirementId(app.db, projectId, row)]));
    if (!rows.every(row => isAnnotationWithinActorScope(app.db, projectId, row, reader) &&
        canAccessReviewTarget(app.db, projectId, reader, ownerByAnnotation.get(row.id)))) {
      return reply.code(403).send({ error: '批注不在授权范围内' });
    }
    const distinctWorkOrderIds = Array.from(new Set(rows.map(r => r.work_order_id).filter(Boolean))) as string[];
    if (distinctWorkOrderIds.length === 1 && rows.every(r => r.work_order_id === distinctWorkOrderIds[0])) {
      const existingWo = app.db
        .prepare(
          `SELECT wo.*,
            (SELECT COUNT(*) FROM annotations a WHERE a.work_order_id = wo.id AND a.status = 'open') AS open_annotation_count
           FROM work_orders wo WHERE wo.id = ? AND wo.project_id = ?`
        )
        .get(distinctWorkOrderIds[0], projectId) as unknown as WorkOrderRow | undefined;
      if (existingWo) {
        return {
          workOrder: mapOrderForReader(existingWo, { canViewPrd }),
          annotations: mapAnnotationRowsWithComments(app.db, rows, canViewPrd),
          created: false,
          boundCount: rows.length
        } satisfies AnnotationsToWorkOrderResponse;
      }
    }

    const conflicts = rows.flatMap(r => r.work_order_id ? [{ annotationId: r.id, workOrderId: r.work_order_id }] : []);
    if (conflicts.length && body.transfer !== true) {
      return reply.code(409).send({ error: '部分批注已归属其他工单，请核对后明确转移', conflicts });
    }
    const transferredFrom = distinctWorkOrderIds.map(workOrderId => ({
      workOrderId, count: conflicts.filter(c => c.workOrderId === workOrderId).length
    }));

    // Preserve the ownership of every annotation in the reusable work order, including
    // legacy PRD excerpts whose requirement can only be recovered from their old binding.
    const requirements = new Set([...ownerByAnnotation.values()].filter((id): id is string => !!id));
    const pages = [...new Set(rows.flatMap(row => row.page_id ? [row.page_id] : []))];
    const pageRows = app.db.prepare(`SELECT id,requirement_id FROM pages WHERE project_id=? AND deleted_at IS NULL
      AND id IN (SELECT value FROM json_each(?))`).all(projectId, JSON.stringify(pages));
    const pageOwners = new Map(pageRows.map(row => [String(row.id), String(row.requirement_id)]));
    const inferredRequirementId = body.requirementId ?? pageOwners.get(pages[0]) ?? requirements.values().next().value ?? null;
    const firstPageId = pages.find(id => pageOwners.get(id) === inferredRequirementId) ?? null;
    if (!canAccessReviewTarget(app.db, projectId, reader, inferredRequirementId, firstPageId)) {
      return reply.code(400).send({ error: 'Invalid work order target for project' });
    }

    const woId = createId('wo');
    const ts = nowIso();
    const title = String(body.title ?? '').trim() || `画布批注修改工单（共 ${rows.length} 项）`;
    const goal = String(body.note ?? '').trim() || '根据评审画布 4D 批注逐项完成原型与交互修订';
    const workflowType = String(body.workflowType ?? 'prototype').trim() || 'prototype';
    const checklistRows = canViewPrd ? rows : rows.map(row => row.target_type === 'requirement'
      ? { ...row, anchor_text: ownerByAnnotation.get(row.id) ?? '' } : row);
    const brief = formatAnnotationsChecklist(checklistRows, {
      heading: '4D 画布批注转工单清单',
      note: body.note,
      timestamp: ts
    });

    app.db
      .prepare(
        `INSERT INTO work_orders (
           id, project_id, requirement_id, page_id, title, goal, workflow_type,
           brief, description, status, priority, assignee, created_by, created_at, updated_at, linked_requirement_ids_json, linked_page_ids_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 'ai', ?, ?, ?, ?, ?)`
      )
      .run(
        woId,
        projectId,
        inferredRequirementId,
        firstPageId,
        title,
        goal,
        workflowType,
        brief,
        goal,
        rows.some(row => issuePriority(row.category) === 'p0') ? 'p0' : 'p1',
        actor,
        ts,
        ts,
        JSON.stringify([...requirements].filter(id => id !== inferredRequirementId)),
        JSON.stringify(pages.filter(id => id !== firstPageId))
      );

    const bind = app.db.prepare(`UPDATE annotations SET work_order_id=?, updated_at=?,
      requirement_id=COALESCE(requirement_id, ?) WHERE project_id=? AND id=?`);
    for (const row of rows) {
      const owner = row.target_type === 'requirement' ? ownerByAnnotation.get(row.id) : null;
      bind.run(woId, ts, owner ?? null, projectId, row.id);
    }

    logAudit(app.db, {
      projectId,
      actor: actor,
      action: 'annotations.to_work_order',
      entityType: 'work_order',
      entityId: woId,
      payload: { annotationIds: rows.map(r => r.id), title, boundCount: rows.length, transferredFrom }
    });

    for (const source of transferredFrom) {
      logAudit(app.db, {
        projectId, actor: actor, action: 'annotations.transferred',
        entityType: 'work_order', entityId: source.workOrderId,
        payload: { fromWorkOrderId: source.workOrderId, toWorkOrderId: woId, count: source.count }
      });
    }

    const woRow = app.db
      .prepare(
        `SELECT wo.*,
          (SELECT COUNT(*) FROM annotations a WHERE a.work_order_id = wo.id AND a.status = 'open') AS open_annotation_count
         FROM work_orders wo WHERE wo.id = ? AND wo.project_id = ?`
      )
      .get(woId, projectId) as unknown as WorkOrderRow;
    const updatedAnns = app.db
      .prepare(`SELECT * FROM annotations WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, id ASC`)
      .all(selectedIds) as unknown as AnnotationAnchorRow[];

    reply.code(201);
    return {
      workOrder: mapOrderForReader(woRow, { canViewPrd }),
      annotations: mapAnnotationRowsWithComments(app.db, updatedAnns, canViewPrd),
      created: true,
      boundCount: updatedAnns.length
    } satisfies AnnotationsToWorkOrderResponse;
  });
}

export function registerAnnotationConversionRoutes(app: FastifyInstance, options: { requireAuth: boolean }): void {
  const { requireAuth } = options;
  app.post<{Body: ConversionInput}>('/api/annotations/to-work-order', async (request, reply) =>
    convertAnnotationSelection(app, request, reply, request.body ?? {}, workbenchActor(request, request.body?.actor)));

  app.post<{
    Params: { id: string };
    Body: { annotationIds?: string[]; title?: string; priority?: string };
  }>('/api/projects/:id/annotations/batch-to-work-order', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const actor = resolveAnnotationManager(app.db, request, project.id, requireAuth);
    if (!actor) return reply.code(403).send({error:'仅项目 PM 或管理员可以合并转工单'});
    const result = convertAnnotationSelection(app, request, reply, {
      projectId: project.id, annotationIds: request.body?.annotationIds, title: request.body?.title
    }, actor.isMemberOrWorkbench ? actor.actor : 'pm');
    if (!('workOrder' in result)) return result;
    const order = result.workOrder;
    return {workOrderId:order.id, title:order.title, linkedAnnotationCount:result.boundCount,
      linkedPageIds:[...new Set([order.pageId,...order.linkedPageIds].filter(Boolean))],
      linkedRequirementIds:[...new Set([order.requirementId,...order.linkedRequirementIds].filter(Boolean))],
      created: result.created};
  });
}
