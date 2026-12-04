import { type AnnotationAnchorRow } from '../work-order-model/work-order-pipeline.js';
import type { AgentContentScope } from '../auth/content-scope.js';
import type { FastifyRequest } from 'fastify';
import { GUEST_COOKIE_NAME } from '../review-access/guest-session.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import type { DatabaseSync } from 'node:sqlite';
import { annotationRequirementId, isAnnotationWithinActorScope, resolveReviewTargetActor } from '../review-access/target-scope.js';
import { isConfigAdmin } from '@persim/shared';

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
    reviewSource: row.review_source || '',
    snapshotId: row.snapshot_id ?? null,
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

/**
 * The project PM or admin who may sort and convert review comments; with workbench auth off and
 * no review identity, the local operator. Null when the caller may not manage annotations.
 */
export function resolveAnnotationManager(db: DatabaseSync, request: FastifyRequest, projectId: string, requireAuth: boolean) {
  const actor = resolveReviewTargetActor(db, request, projectId);
  const role = actor.memberSession?.role ?? actor.workbenchSession?.user.role;
  if (isConfigAdmin(role)) return actor;
  if (!requireAuth && !request.reviewSiteProjectId && !role &&
      !request.cookies[MEMBER_COOKIE_NAME] && !request.cookies[GUEST_COOKIE_NAME]) return actor;
  return null;
}
