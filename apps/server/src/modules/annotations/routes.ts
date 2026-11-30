import { issuePriority } from '../dev-collab/issue-priority.js';
import { mapOrderForReader } from '../work-orders/work-order-pipeline.js';
import { runTransaction } from '../../db/connection.js';
import type { AgentContentScope } from '../dev-collab/content-scope.js';
import { assertWorkbenchProjectAccess, projectScopeSql } from '../auth/project-scope.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AnnotationCommentCreateResponse, AnnotationDeleteResponse, AnnotationResponse, AnnotationsListResponse, AnnotationsToWorkOrderResponse } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { annotationRequirementId, canAccessReviewTarget, resolveReviewTargetActor, isAnnotationWithinActorScope } from '../review/target-scope.js';
import {
  formatAnnotationsChecklist,
  type AnnotationAnchorRow,
  type WorkOrderRow
} from '../work-orders/work-order-pipeline.js';
import { workbenchActor } from '../../utils/actor.js';

const VALID_ANNOTATION_STATUSES = ['open', 'resolved', 'dismissed'] as const;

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

function visibleAnnotation(db: DatabaseSync, row: AnnotationAnchorRow, comments: AnnotationCommentDTO[], canViewPrd: boolean) {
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

type ConversionInput = {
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

export async function registerAnnotationRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Querystring: {
      projectId?: string;
      workOrderId?: string;
      requirementId?: string;
      milestoneId?: string;
      pageId?: string;
      targetType?: string;
      targetId?: string;
      includeUnassigned?: string;
      status?: string;
    };
  }>('/api/annotations', async request => {
    const clauses: string[] = [];
    const params: string[] = [];

    const scope = projectScopeSql(request.workbenchProjectScope, 'project_id');
    clauses.push(scope.sql);
    params.push(...scope.params);
    if (request.query.projectId) {
      clauses.push('project_id = ?');
      params.push(request.query.projectId);
    }
    const pageId =
      request.query.pageId?.trim() ||
      (request.query.targetType === 'page' ? request.query.targetId?.trim() : undefined);
    const workOrderId = request.query.workOrderId?.trim();
    const requirementId = request.query.requirementId?.trim();
    const includeUnassigned =
      request.query.includeUnassigned === '1' || request.query.includeUnassigned === 'true';

    if (includeUnassigned && (workOrderId || requirementId || pageId)) {
      // Closed-loop query: return annotations bound to this work order, its page, OR its requirement/pages
      const orParts: string[] = [];
      if (workOrderId) {
        orParts.push('work_order_id = ?');
        params.push(workOrderId);
      }
      if (pageId) {
        orParts.push('page_id = ?');
        params.push(pageId);
      }
      if (requirementId) {
        orParts.push('page_id IN (SELECT id FROM pages WHERE requirement_id = ?)');
        params.push(requirementId);
        orParts.push("(target_type = 'requirement' AND (COALESCE(requirement_id, anchor_text) = ? OR (requirement_id IS NULL AND anchor_text = ?)))");
        params.push(requirementId, `requirement:${requirementId}`);
      }
      if (orParts.length > 0) {
        clauses.push(`(${orParts.join(' OR ')})`);
      }
    } else {
      if (pageId) {
        clauses.push('page_id = ?');
        params.push(pageId);
      }
      if (workOrderId) {
        clauses.push('work_order_id = ?');
        params.push(workOrderId);
      }
      if (requirementId) {
        clauses.push(
          "(page_id IN (SELECT id FROM pages WHERE requirement_id = ?) OR (target_type = 'requirement' AND (COALESCE(requirement_id, anchor_text) = ? OR (requirement_id IS NULL AND anchor_text = ?))))"
        );
        params.push(requirementId, requirementId, `requirement:${requirementId}`);
      }
    }
    if (request.query.milestoneId) {
      clauses.push('milestone_id = ?');
      params.push(request.query.milestoneId);
    }
    if (request.query.targetType) {
      clauses.push('target_type = ?');
      params.push(request.query.targetType);
      if (request.query.targetType === 'requirement' && request.query.targetId?.trim()) {
        clauses.push("COALESCE(requirement_id, CASE WHEN anchor_text LIKE 'requirement:%' THEN substr(anchor_text, 13) ELSE anchor_text END) = ?");
        params.push(request.query.targetId.trim());
      }
    } else if (request.query.targetId?.trim()) {
      clauses.push('(page_id = ? OR anchor_text = ?)');
      params.push(request.query.targetId.trim(), request.query.targetId.trim());
    }
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }

    // v2.7.14: annotations on trashed pages stay hidden until the page is restored.
    clauses.push('(page_id IS NULL OR page_id NOT IN (SELECT id FROM pages WHERE deleted_at IS NOT NULL))');
    const where = `WHERE ${clauses.join(' AND ')}`;
    const rows = app.db
      .prepare(`SELECT * FROM annotations ${where} ORDER BY created_at ASC, id ASC`)
      .all(...params) as unknown as AnnotationAnchorRow[];

    const actors = new Map([...new Set(rows.map(row=>row.project_id))].map(projectId=>
      [projectId, resolveReviewTargetActor(app.db,request,projectId)] as const));
    const visible = rows.filter(row=>{
      const actor = actors.get(row.project_id)!;
      return !actor.allowedRequirementIds || isAnnotationWithinActorScope(app.db,row.project_id,row,actor);
    });
    return { annotations: mapAnnotationRowsWithComments(app.db, visible, projectId=>actors.get(projectId)?.memberPermissions?.canViewPrd !== false) } satisfies AnnotationsListResponse;
  });

  app.post<{
    Body: {
      projectId?: string;
      workOrderId?: string | null;
      milestoneId?: string | null;
      pageId?: string | null;
      targetType?: string;
      category?: string;
      xPct?: number;
      yPct?: number;
      cssSelector?: string;
      elementTag?: string;
      entryName?: string;
      viewport?: string;
      anchorText?: string;
      content?: string;
      authorName?: string;
      authorRole?: string;
    };
  }>('/api/annotations', async (request, reply) => {
    const body = request.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const content = String(body.content ?? '').trim();

    if (!projectId) {
      return reply.code(400).send({ error: 'projectId is required' });
    }
    if (!content) {
      return reply.code(400).send({ error: 'Annotation content is required' });
    }

    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(projectId) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    if (!isAnnotationWithinActorScope(app.db, project.id, {
      page_id: body.pageId ?? null, target_type: body.targetType ?? 'prototype',
      anchor_text: body.anchorText ?? '', work_order_id: body.workOrderId ?? null, milestone_id: body.milestoneId ?? null
    }, { allowedRequirementIds: null, publishedPageIds: null })) {
      return reply.code(400).send({ error: 'Invalid annotation target for project' });
    }
    const id = createId('ann');
    const ts = nowIso();
    const xPct = typeof body.xPct === 'number' && Number.isFinite(body.xPct) ? body.xPct : 0;
    const yPct = typeof body.yPct === 'number' && Number.isFinite(body.yPct) ? body.yPct : 0;

    app.db
      .prepare(
        `INSERT INTO annotations (
           id, project_id, page_id, work_order_id, milestone_id, target_type, category,
           x_pct, y_pct, css_selector, element_tag, entry_name, viewport, anchor_text,
           content, status, author_name, author_role, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        body.pageId ?? null,
        body.workOrderId ?? null,
        body.milestoneId ?? null,
        String(body.targetType ?? 'prototype').trim() || 'prototype',
        String(body.category ?? 'general').trim() || 'general',
        xPct,
        yPct,
        String(body.cssSelector ?? '').trim(),
        String(body.elementTag ?? '').trim(),
        String(body.entryName ?? '').trim(),
        String(body.viewport ?? 'desktop').trim() || 'desktop',
        String(body.anchorText ?? '').trim(),
        content,
        workbenchActor(request, body.authorName, 'reviewer'),
        request.workbenchUser?.role ?? (String(body.authorRole ?? 'pm').trim() || 'pm'),
        ts,
        ts
      );

    const row = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(id) as unknown as AnnotationAnchorRow;
    return reply.code(201).send({ annotation: mapAnnotationRow(row) } satisfies AnnotationResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      status?: 'open' | 'resolved' | 'dismissed';
      content?: string;
      category?: string;
    };
  }>('/api/annotations/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM annotations WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      if (!VALID_ANNOTATION_STATUSES.includes(body.status)) {
        return reply.code(400).send({ error: `Invalid annotation status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(body.status);
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE annotations SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
    }

    const row = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(existing.id) as unknown as AnnotationAnchorRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [row.id]);
    return { annotation: mapAnnotationRow(row, commentsMap.get(row.id) ?? []) } satisfies AnnotationResponse;
  });

  app.delete<{
    Params: { id: string };
  }>('/api/annotations/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id FROM annotations WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }
    app.db.prepare('DELETE FROM annotations WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      actor: workbenchActor(request),
      action: 'annotation.deleted',
      entityType: 'annotation',
      entityId: existing.id,
      payload: {}
    });
    return { deleted: true, id: existing.id } satisfies AnnotationDeleteResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { content?: string; authorName?: string; authorRole?: string };
  }>('/api/annotations/:id/comments', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(request.params.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }
    const content = String(request.body?.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: 'Comment content is required' });
    }
    const id = createId('annc');
    const ts = nowIso();
    const authorName = workbenchActor(request, request.body?.authorName);
    const authorRole = request.workbenchUser?.role ?? (String(request.body?.authorRole ?? 'pm').trim() || 'pm');

    app.db
      .prepare(
        `INSERT INTO annotation_comments (id, annotation_id, project_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, existing.id, existing.project_id, authorName, authorRole, content, ts);
    app.db.prepare('UPDATE annotations SET updated_at = ? WHERE id = ?').run(ts, existing.id);

    const commentRow = app.db
      .prepare('SELECT * FROM annotation_comments WHERE id = ?')
      .get(id) as unknown as AnnotationCommentRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    const updatedRow = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(existing.id) as unknown as AnnotationAnchorRow;

    return reply.code(201).send({
      comment: mapAnnotationCommentRow(commentRow),
      annotation: mapAnnotationRow(updatedRow, commentsMap.get(existing.id) ?? [])
    } satisfies AnnotationCommentCreateResponse);
  });

  app.post<{Body: ConversionInput}>('/api/annotations/to-work-order', async (request, reply) =>
    convertAnnotationSelection(app, request, reply, request.body ?? {}, workbenchActor(request, request.body?.actor)));

  // Project-scoped annotation routes (also accessible on formal review hosts for the matched project)
  app.get<{
    Params: { id: string };
    Querystring: {
      workOrderId?: string;
      milestoneId?: string;
      pageId?: string;
      targetType?: string;
      targetId?: string;
      includeUnassigned?: string;
      status?: string;
    };
  }>('/api/projects/:id/annotations', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];

    const pageId =
      request.query.pageId?.trim() ||
      (request.query.targetType === 'page' ? request.query.targetId?.trim() : undefined);
    const workOrderId = request.query.workOrderId?.trim();
    const includeUnassigned =
      request.query.includeUnassigned === '1' || request.query.includeUnassigned === 'true';

    if (pageId) {
      clauses.push('page_id = ?');
      params.push(pageId);
    }
    if (workOrderId) {
      if (pageId && includeUnassigned) {
        clauses.push('(work_order_id = ? OR work_order_id IS NULL)');
        params.push(workOrderId);
      } else {
        clauses.push('work_order_id = ?');
        params.push(workOrderId);
      }
    }
    if (request.query.milestoneId) {
      clauses.push('milestone_id = ?');
      params.push(request.query.milestoneId);
    }
    if (request.query.targetType) {
      clauses.push('target_type = ?');
      params.push(request.query.targetType);
    } else if (request.query.targetId?.trim()) {
      clauses.push('(page_id = ? OR anchor_text = ?)');
      params.push(request.query.targetId.trim(), request.query.targetId.trim());
    }
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }

    clauses.push('(page_id IS NULL OR page_id NOT IN (SELECT id FROM pages WHERE deleted_at IS NOT NULL))'); // v2.7.14: hide annotations on trashed pages
    const rows = app.db
      .prepare(`SELECT * FROM annotations WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC, id ASC`)
      .all(...params) as unknown as AnnotationAnchorRow[];

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    const reqFilter = request.query.targetType === 'requirement' ? request.query.targetId?.trim() : undefined;
    const filtered = rows.filter(row =>
      (!reqFilter || annotationRequirementId(app.db, project.id, row) === reqFilter) &&
      (!actorInfo.allowedRequirementIds || isAnnotationWithinActorScope(app.db, project.id, row, actorInfo)));
    return { annotations: mapAnnotationRowsWithComments(app.db, filtered, !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      workOrderId?: string | null;
      milestoneId?: string | null;
      pageId?: string | null;
      targetType?: string;
      targetId?: string | null;
      category?: string;
      xPct?: number;
      yPct?: number;
      cssSelector?: string;
      elementTag?: string;
      entryName?: string;
      viewport?: string;
      anchorText?: string;
      content?: string;
      authorName?: string;
      authorRole?: string;
    };
  }>('/api/projects/:id/annotations', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const content = String(body.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: 'Annotation content is required' });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    const id = createId('ann');
    const ts = nowIso();
    const xPct = typeof body.xPct === 'number' && Number.isFinite(body.xPct) ? body.xPct : 0;
    const yPct = typeof body.yPct === 'number' && Number.isFinite(body.yPct) ? body.yPct : 0;
    const targetType = String(body.targetType ?? 'prototype').trim() || 'prototype';
    const rawTargetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const rawPageId = typeof body.pageId === 'string' ? body.pageId.trim() : '';
    const rawAnchorText = String(body.anchorText ?? '').trim();

    const resolvedPageId =
      rawPageId || (targetType === 'page' && rawTargetId ? rawTargetId : null);
    const resolvedAnchorText =
      rawAnchorText || (targetType === 'requirement' && rawTargetId ? rawTargetId : '');
    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    const requirementId = targetType === 'requirement' ? rawTargetId || resolvedAnchorText.replace(/^requirement:/, '') : null;
    if ((targetType === 'page' && (!resolvedPageId || (rawTargetId && rawTargetId !== resolvedPageId))) ||
        !isAnnotationWithinActorScope(app.db, project.id, {
          target_type: targetType, page_id: resolvedPageId, requirement_id: requirementId,
          anchor_text: resolvedAnchorText, work_order_id: body.workOrderId ?? null, milestone_id: body.milestoneId ?? null
        }, actorInfo)) {
      return reply.code(403).send({ error: '批注目标超出可见范围' });
    }
    const authorName = String(body.authorName ?? 'reviewer').trim() || 'reviewer';
    const authorRole = String(body.authorRole ?? 'customer').trim() || 'customer';

    app.db
      .prepare(
        `INSERT INTO annotations (
           id, project_id, requirement_id, page_id, work_order_id, milestone_id, target_type, category,
           x_pct, y_pct, css_selector, element_tag, entry_name, viewport, anchor_text,
           content, status, author_name, author_role, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        requirementId,
        resolvedPageId,
        body.workOrderId ?? null,
        body.milestoneId ?? null,
        targetType,
        String(body.category ?? 'general').trim() || 'general',
        xPct,
        yPct,
        String(body.cssSelector ?? '').trim(),
        String(body.elementTag ?? '').trim(),
        String(body.entryName ?? '').trim(),
        String(body.viewport ?? 'desktop').trim() || 'desktop',
        resolvedAnchorText,
        content,
        authorName,
        authorRole,
        ts,
        ts
      );

    try {
      dispatchRoutedNotification(app.db, {
        projectId: project.id,
        eventKey: 'review_annotation',
        annotationId: id,
        title: `收到新的批注（${authorName}）`,
        body: content.slice(0, 140),
        targetTab: 'work-orders',
        targetId: resolvedPageId || rawTargetId || null,
        entityType: resolvedPageId ? 'page' : targetType === 'requirement' ? 'requirement' : 'annotation',
        entityId: resolvedPageId || (targetType === 'requirement' ? requirementId : id),
        excludeMemberId: actorInfo.memberSession?.memberId ?? null,
        excludeActorUsername: actorInfo.memberSession?.username ?? null
      });
    } catch {
      // Best-effort notification: never break annotation creation
    }

    const row = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(id) as unknown as AnnotationAnchorRow;
    return reply.code(201).send({ annotation: visibleAnnotation(app.db, row, [], !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationResponse);
  });

  // Project-scoped PATCH / DELETE / COMMENTS for Formal Review Site & Workbench
  app.patch<{
    Params: { id: string; annId: string };
    Body: {
      status?: 'open' | 'resolved' | 'dismissed';
      content?: string;
      category?: string;
    };
  }>('/api/projects/:id/annotations/:annId', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (actorInfo.allowedRequirementIds && !isAnnotationWithinActorScope(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权修改权限范围外的批注' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      if (!VALID_ANNOTATION_STATUSES.includes(body.status)) {
        return reply.code(400).send({ error: `Invalid annotation status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(body.status);
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE annotations SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor,
        action: 'annotation.updated',
        entityType: 'annotation',
        entityId: existing.id,
        payload: { status: body.status, contentChanged: typeof body.content === 'string' }
      });
    }

    const updated = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(existing.id) as unknown as AnnotationAnchorRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [updated.id]);
    return { annotation: visibleAnnotation(app.db, updated, commentsMap.get(updated.id) ?? [], !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationResponse;
  });

  app.delete<{
    Params: { id: string; annId: string };
  }>('/api/projects/:id/annotations/:annId', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (actorInfo.allowedRequirementIds && !isAnnotationWithinActorScope(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权删除权限范围外的批注' });
    }

    app.db.prepare('DELETE FROM annotations WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: project.id,
      actor: actorInfo.actor,
      action: 'annotation.deleted',
      entityType: 'annotation',
      entityId: existing.id,
      payload: { contentPreview: existing.content.slice(0, 80) }
    });
    return { deleted: true, id: existing.id } satisfies AnnotationDeleteResponse;
  });

  app.get<{
    Params: { id: string; annId: string };
  }>('/api/projects/:id/annotations/:annId/comments', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }
    const actor = resolveReviewTargetActor(app.db, request, project.id);
    if (actor.allowedRequirementIds && !isAnnotationWithinActorScope(app.db, project.id, existing, actor)) {
      return reply.code(403).send({ error: '无权查看权限范围外的批注' });
    }
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    return { comments: commentsMap.get(existing.id) ?? [] };
  });

  app.post<{
    Params: { id: string; annId: string };
    Body: { content?: string; authorName?: string; authorRole?: string };
  }>('/api/projects/:id/annotations/:annId/comments', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (actorInfo.allowedRequirementIds && !isAnnotationWithinActorScope(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权评论权限范围外的批注' });
    }

    const content = String(request.body?.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: '评论内容不能为空' });
    }

    const id = createId('annc');
    const ts = nowIso();
    const authorName = String(request.body?.authorName ?? actorInfo.actor).trim() || actorInfo.actor;
    const authorRole = String(request.body?.authorRole ?? 'member').trim() || 'member';

    app.db
      .prepare(
        `INSERT INTO annotation_comments (id, annotation_id, project_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, existing.id, project.id, authorName, authorRole, content, ts);
    app.db.prepare('UPDATE annotations SET updated_at = ? WHERE id = ?').run(ts, existing.id);

    const reqId = existing.target_type === 'requirement' ? annotationRequirementId(app.db, project.id, existing) : null;
    try {
      dispatchRoutedNotification(app.db, {
        projectId: project.id,
        eventKey: 'review_annotation_comment',
        annotationId: existing.id,
        title: `批注有新回复（${authorName}）`,
        body: content.slice(0, 140),
        targetTab: 'work-orders',
        targetId: existing.page_id || existing.id,
        entityType: existing.page_id ? 'page' : reqId ? 'requirement' : 'annotation',
        entityId: existing.page_id || reqId || existing.id,
        excludeMemberId: actorInfo.memberSession?.memberId ?? null,
        excludeActorUsername: actorInfo.memberSession?.username ?? null
      });
    } catch {
      // best effort
    }

    const commentRow = app.db
      .prepare('SELECT * FROM annotation_comments WHERE id = ?')
      .get(id) as unknown as AnnotationCommentRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    const updatedRow = app.db
      .prepare('SELECT * FROM annotations WHERE id = ?')
      .get(existing.id) as unknown as AnnotationAnchorRow;

    return reply.code(201).send({
      comment: mapAnnotationCommentRow(commentRow),
      annotation: visibleAnnotation(app.db, updatedRow, commentsMap.get(existing.id) ?? [], !!actorInfo.memberPermissions?.canViewPrd)
    } satisfies AnnotationCommentCreateResponse);
  });
}
