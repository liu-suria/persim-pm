import { workOrderInScope } from '../dev-collab/content-scope.js';
import type { AnnotationAnchorRow } from '../work-orders/work-order-pipeline.js';
import type { DevIssueRow, ContractRow } from '../dev-collab/routes.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { resolveReviewActor } from './auth.js';
import { snapshotRows } from './snapshot-rows.js';
import { activeReviewSnapshot } from './snapshot-content.js';

export interface ReviewTargetScope {
  allowedRequirementIds: Set<string> | null;
  publishedPageIds: Set<string> | null;
}

/** Use the same frozen requirement/version bindings as the formal review site. */
export function resolveReviewTargetActor(db: DatabaseSync, request: FastifyRequest, projectId: string) {
  const snapshot = activeReviewSnapshot(db, projectId);
  const actor = resolveReviewActor(db, request, projectId, snapshot?.manifest.catalog);
  const allowed = actor.allowedRequirementIds;
  const publishedPageIds = snapshot && allowed
    ? new Set(snapshotRows(snapshot, 'pages').filter(p => allowed.has(String(p.requirement_id))).map(p => String(p.id)))
    : null;
  return { ...actor, publishedPageIds };
}

/** Verify each supplied reference, including both sides of a requirement/page pair. */
export function canAccessReviewTarget(
  db: DatabaseSync,
  projectId: string,
  scope: ReviewTargetScope,
  requirementId?: string | null,
  pageId?: string | null
): boolean {
  const allowed = scope.allowedRequirementIds;
  if (requirementId) {
    if (allowed && !allowed.has(requirementId)) return false;
    if (!db.prepare('SELECT 1 FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(requirementId, projectId)) return false;
  }
  if (pageId) {
    if (scope.publishedPageIds && !scope.publishedPageIds.has(pageId)) return false;
    const row = db.prepare('SELECT requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(pageId, projectId);
    if (!row || (allowed && !allowed.has(String(row.requirement_id)))) return false;
  }
  return true;
}

export function canAccessIssue(db: DatabaseSync, projectId: string, scope: ReviewTargetScope, issue: Pick<DevIssueRow, 'requirement_id' | 'page_id' | 'contract_id' | 'work_order_id'>) {
  if (!canAccessReviewTarget(db, projectId, scope, issue.requirement_id, issue.page_id)) return false;
  if (issue.contract_id) {
    const contract = db.prepare('SELECT requirement_id FROM api_contracts WHERE id = ? AND project_id = ?')
      .get(issue.contract_id, projectId) as Pick<ContractRow, 'requirement_id'> | undefined;
    if (!contract || !canAccessReviewTarget(db, projectId, scope, contract.requirement_id)) return false;
  }
  if (issue.work_order_id) {
    const order = db.prepare('SELECT requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ? AND project_id = ?')
      .get(issue.work_order_id, projectId) as Parameters<typeof workOrderInScope>[2] | undefined;
    if (!order || !workOrderInScope(db, scope, order) || !canAccessReviewTarget(db, projectId, scope, order.requirement_id, order.page_id)) return false;
  }
  return true;
}


type AnnotationTarget = Pick<AnnotationAnchorRow, 'page_id' | 'requirement_id' | 'target_type' | 'anchor_text' | 'work_order_id' | 'milestone_id'>;

export function annotationRequirementId(db: DatabaseSync, projectId: string, row: AnnotationTarget): string | null {
  if (row.requirement_id) return row.requirement_id;
  const anchor = row.anchor_text.replace(/^requirement:/, '');
  const req = db.prepare('SELECT id FROM requirements WHERE project_id=? AND (id=? OR code=?)').get(projectId, anchor, anchor);
  if (req) return String(req.id);
  if (row.page_id) {
    const page = db.prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=?').get(projectId, row.page_id);
    if (page?.requirement_id) return String(page.requirement_id);
  }
  if (row.work_order_id) {
    const wo = db.prepare(`SELECT COALESCE(w.requirement_id,p.requirement_id) AS req FROM work_orders w
      LEFT JOIN pages p ON w.page_id=p.id AND w.project_id=p.project_id WHERE w.project_id=? AND w.id=?`).get(projectId, row.work_order_id);
    if (wo?.req) return String(wo.req);
  }
  return null;
}

export function isAnnotationWithinActorScope(
  db: DatabaseSync,
  projectId: string,
  row: AnnotationTarget,
  scope: ReviewTargetScope
): boolean {
  const requirementId = row.target_type === 'requirement'
    ? annotationRequirementId(db, projectId, row) : null;
  if (row.target_type === 'requirement' && !requirementId && scope.allowedRequirementIds) return false;
  if (!canAccessReviewTarget(db, projectId, scope, requirementId, row.page_id)) return false;
  if (row.work_order_id) {
    const wo = db.prepare('SELECT requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ? AND project_id = ?')
      .get(row.work_order_id, projectId) as { requirement_id: string | null; page_id: string | null } | undefined;
    if (!wo || !workOrderInScope(db, scope, wo) || !canAccessReviewTarget(db, projectId, scope, wo.requirement_id, wo.page_id)) return false;
  }
  if (row.milestone_id) {
    const ms = db.prepare('SELECT entity_type, entity_id FROM milestones WHERE id = ? AND project_id = ?').get(row.milestone_id, projectId);
    if (!ms || !canAccessReviewTarget(db, projectId, scope,
      ms.entity_type === 'requirement_prd' ? String(ms.entity_id) : null,
      ms.entity_type === 'page_html' ? String(ms.entity_id) : null)) return false;
  }
  return true;
}
