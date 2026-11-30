import { issuePriority } from '../dev-collab/issue-priority.js';
import { mapOrderForReader, formatAnnotationsChecklist, type AnnotationAnchorRow, type WorkOrderRow } from '../work-orders/work-order-pipeline.js';
import { runTransaction } from '../../db/connection.js';
import type { AgentContentScope } from '../dev-collab/content-scope.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AnnotationsToWorkOrderResponse } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { annotationRequirementId, canAccessReviewTarget, isAnnotationWithinActorScope, resolveReviewTargetActor } from '../review/target-scope.js';
import { workbenchActor } from '../../utils/actor.js';

export const VALID_ANNOTATION_STATUSES = ['open', 'resolved', 'dismissed'] as const;

export interface AnnotationCommentRow {
  id: string;
  annotation_id: string;
  project_id: string;
  author_name: string;
  author_role: string;
  content: string;
  created_at: string;
}

export interface AnnotationCommentDTO {
  id: string;
  annotationId: string;
  projectId: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
}

export function mapAnnotationCommentRow(row: AnnotationCommentRow): AnnotationCommentDTO {
  return {
    id: row.id,
    annotationId: row.annotation_id,
    projectId: row.project_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    content: row.content,
    createdAt: row.created_at
  };
}

export function loadAnnotationCommentsMap(
  db: DatabaseSync,
  annotationIds: string[]
): Map<string, AnnotationCommentDTO[]> {
  const map = new Map<string, AnnotationCommentDTO[]>();
  if (annotationIds.length === 0) return map;
  const selectedIds = JSON.stringify(annotationIds);
  const rows = db
    .prepare(
      `SELECT * FROM annotation_comments
       WHERE annotation_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at ASC, id ASC`
    )
    .all(selectedIds) as unknown as AnnotationCommentRow[];
  for (const row of rows) {
    const list = map.get(row.annotation_id) ?? [];
    list.push(mapAnnotationCommentRow(row));
    map.set(row.annotation_id, list);
  }
  return map;
}

export function mapAnnotationRow(
  row: AnnotationAnchorRow,
  comments: AnnotationCommentDTO[] = []
) {
  return {
    id: row.id,
    projectId: row.project_id,
    pageId: row.page_id,
    workOrderId: row.work_order_id,
    milestoneId: row.milestone_id,
    targetType: row.target_type,
    targetId: row.target_type === 'requirement' ? row.requirement_id ?? row.anchor_text.replace(/^requirement:/, '') : row.page_id,
    category: row.category,
    xPct: Number(row.x_pct ?? 0),
    yPct: Number(row.y_pct ?? 0),
    cssSelector: row.css_selector,
    elementTag: row.element_tag,
    entryName: row.entry_name,
    viewport: row.viewport,
    anchorText: row.anchor_text,
    content: row.content,
    status: row.status,
    authorName: row.author_name,
    authorRole: row.author_role,
    comments,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function visibleAnnotation(db: DatabaseSync, row: AnnotationAnchorRow, comments: AnnotationCommentDTO[], canViewPrd: boolean) {
  const annotation = mapAnnotationRow(row, comments);
  if (row.target_type !== 'requirement') return annotation;
  const requirement = annotationRequirementId(db, row.project_id, row);
  return { ...annotation, targetId: requirement, anchorText: canViewPrd ? row.anchor_text : requirement ?? '' };
}

export function mapAnnotationRowsWithComments(db: DatabaseSync, rows: AnnotationAnchorRow[], canViewPrd: boolean | ((projectId:string) => boolean) = true) {
  const commentsMap = loadAnnotationCommentsMap(
    db,
    rows.map(r => r.id)
  );
  return rows.map(row => visibleAnnotation(db, row, commentsMap.get(row.id) ?? [], typeof canViewPrd === 'function' ? canViewPrd(row.project_id) : canViewPrd));
}

/**
 * Load all open annotations relevant to a work order:
 * 1) directly bound to this work order (work_order_id = wo.id)
 * 2) targeting this work order's page (page_id = wo.page_id)
 * 3) targeting any page belonging to wo.requirement_id
 * 4) targeting wo.requirement_id directly (target_type = 'requirement')
 */
export function loadWorkOrderRelatedAnnotations(
  db: DatabaseSync,
  wo: { id: string; project_id: string; requirement_id: string | null; page_id: string | null },
  options?: { onlyOpen?: boolean; access?: AgentContentScope }
): Array<AnnotationAnchorRow & { comments: AnnotationCommentDTO[] }> {
  const onlyOpen = options?.onlyOpen ?? true;
  const conditions: string[] = ['work_order_id = ?'];
  const params: string[] = [wo.id];

  if (wo.page_id) {
    conditions.push('page_id = ?');
    params.push(wo.page_id);
  }

  if (wo.requirement_id) {
    conditions.push(
      'page_id IN (SELECT id FROM pages WHERE project_id = ? AND requirement_id = ?)'
    );
    params.push(wo.project_id, wo.requirement_id);
    conditions.push(
      "(target_type = 'requirement' AND (COALESCE(requirement_id, anchor_text) = ? OR (requirement_id IS NULL AND anchor_text = ?)))"
    );
    params.push(wo.requirement_id, `requirement:${wo.requirement_id}`);
  }

  const statusClause = onlyOpen ? "status = 'open' AND " : '';
  const rows = db
    .prepare(
      `SELECT * FROM annotations
       WHERE project_id = ? AND ${statusClause}(${conditions.join(' OR ')})
       ORDER BY created_at ASC, id ASC`
    )
    .all(wo.project_id, ...params) as unknown as AnnotationAnchorRow[];

  const commentsMap = loadAnnotationCommentsMap(
    db,
    rows.map(r => r.id)
  );
  const allowed = options?.access?.allowedRequirementIds;
  const scope = { allowedRequirementIds: allowed ? new Set(allowed) : null, publishedPageIds: null };
  const visible = allowed ? rows.filter(row => isAnnotationWithinActorScope(db, wo.project_id, row, scope)) : rows;
  return visible.map(row => ({
    ...row,
    anchor_text: options?.access?.canViewPrd === false && row.target_type === 'requirement'
      ? annotationRequirementId(db, wo.project_id, row) ?? '' : row.anchor_text,
    comments: commentsMap.get(row.id) ?? []
  }));
}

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
      return reply.code(404).send({ error: 'Project not found' });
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
