import { requirementInProject } from '../../utils/primitives.js';
import { workOrderInScope } from '../auth/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { resolveReviewActor } from './review-actor.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from './guest-session.js';
import { snapshotRows } from './snapshot-store.js';
import { activeReviewSnapshot } from './snapshot-store.js';

export interface IssueScopeTarget {
  requirement_id: string | null;
  page_id: string | null;
  contract_id: string | null;
  work_order_id: string | null;
}

export interface AnnotationScopeTarget {
  requirement_id?: string | null;
  page_id: string | null;
  work_order_id: string | null;
  milestone_id: string | null;
  target_type: string;
  anchor_text: string;
  review_source?: string | null;
  snapshot_id?: string | null;
}

export interface ReviewTargetScope {
  allowedRequirementIds: Set<string> | null;
  publishedPageIds: Set<string> | null;
  /** Requirements in the active snapshot, set for guests. */
  publishedRequirementIds?: Set<string> | null;
  /** A guest-link reader: always restricted, even on a project-wide link. */
  isGuest?: boolean;
  /** With an active snapshot: the newest version of each `page_html:<id>` / `requirement_prd:<id>` it publishes. */
  publishedVersions?: Map<string, number> | null;
}

/** A scope that limits what the reader sees; an unrestricted reader (workbench, project-wide member) has none. */
export function isRestrictedScope(scope: ReviewTargetScope): boolean {
  return Boolean(scope.isGuest || scope.allowedRequirementIds || scope.publishedPageIds || scope.publishedRequirementIds);
}

/**
 * Use the same frozen requirement/version bindings as the formal review site. A guest (no member or
 * workbench identity, a valid guest link) is limited to what that site lists: with an active
 * snapshot, its pages and requirements.
 */
export function resolveReviewTargetActor(db: DatabaseSync, request: FastifyRequest, projectId: string) {
  const snapshot = activeReviewSnapshot(db, projectId);
  const actor = resolveReviewActor(db, request, projectId, snapshot?.manifest.catalog);
  const allowed = actor.allowedRequirementIds;
  // Guest cookies only reach handlers on the project's own review host (host-guard drops them elsewhere).
  const isGuest = !actor.isMemberOrWorkbench && Boolean(verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId));
  return { ...actor, isGuest, ...snapshotScope(snapshot, allowed, isGuest) };
}

/**
 * What a restricted reader may reach in the active snapshot: its pages and requirements within the
 * reader's requirement scope, each up to the version the snapshot froze (the review site shows no
 * later version). Unrestricted readers, and projects without an active snapshot, get no limits.
 */
export function snapshotScope(
  snapshot: ReturnType<typeof activeReviewSnapshot>,
  allowed: Set<string> | null,
  isGuest: boolean
): Pick<ReviewTargetScope, 'publishedPageIds' | 'publishedRequirementIds' | 'publishedVersions'> {
  if (!snapshot || !(allowed || isGuest)) return { publishedPageIds: null, publishedRequirementIds: null, publishedVersions: null };
  const inScope = (requirementId: unknown) => !allowed || allowed.has(String(requirementId));
  const pages = snapshotRows(snapshot, 'pages').filter(p => inScope(p.requirement_id));
  const requirements = snapshotRows(snapshot, 'requirements').filter(r => inScope(r.id));
  return {
    publishedPageIds: new Set(pages.map(p => String(p.id))),
    publishedRequirementIds: isGuest ? new Set(requirements.map(r => String(r.id))) : null,
    publishedVersions: new Map<string, number>([
      ...requirements.map(r => [`requirement_prd:${r.id}`, Number(r.confirmed_version ?? 0)] as const),
      ...pages.map(p => [`page_html:${p.id}`, Number(p.confirmed_version ?? 0)] as const)
    ])
  };
}

/** Whether the reader may see (and so reply to or be notified about) this annotation. */
export function annotationVisibleTo(db: DatabaseSync, projectId: string, row: AnnotationScopeTarget, scope: ReviewTargetScope): boolean {
  return !isRestrictedScope(scope) || isAnnotationWithinActorScope(db, projectId, row, scope);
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
    if (scope.publishedRequirementIds && !scope.publishedRequirementIds.has(requirementId)) return false;
    if (!requirementInProject(db, projectId, requirementId)) return false;
  }
  if (pageId) {
    if (scope.publishedPageIds && !scope.publishedPageIds.has(pageId)) return false;
    const row = db.prepare('SELECT requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(pageId, projectId);
    if (!row || (allowed && !allowed.has(String(row.requirement_id)))) return false;
  }
  return true;
}

export function canAccessIssue(db: DatabaseSync, projectId: string, scope: ReviewTargetScope, issue: IssueScopeTarget) {
  if (!canAccessReviewTarget(db, projectId, scope, issue.requirement_id, issue.page_id)) return false;
  if (issue.contract_id) {
    const contract = db.prepare('SELECT requirement_id FROM api_contracts WHERE id = ? AND project_id = ?')
      .get(issue.contract_id, projectId) as { requirement_id: string | null } | undefined;
    if (!contract || !canAccessReviewTarget(db, projectId, scope, contract.requirement_id)) return false;
  }
  if (issue.work_order_id) {
    const order = db.prepare('SELECT requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ? AND project_id = ?')
      .get(issue.work_order_id, projectId) as Parameters<typeof workOrderInScope>[2] | undefined;
    if (!order || !workOrderInScope(db, scope, order) || !canAccessReviewTarget(db, projectId, scope, order.requirement_id, order.page_id)) return false;
  }
  return true;
}


type AnnotationTarget = AnnotationScopeTarget;

// The alias a can represent a stored annotation or the in-memory target of a new one.
export const annotationRequirementSql = `COALESCE(
  NULLIF(a.requirement_id,''),
  (SELECT req.id FROM requirements req WHERE req.project_id=a.project_id AND
    (req.id = CASE WHEN substr(a.anchor_text,1,12)='requirement:' THEN substr(a.anchor_text,13) ELSE a.anchor_text END OR
     req.code = CASE WHEN substr(a.anchor_text,1,12)='requirement:' THEN substr(a.anchor_text,13) ELSE a.anchor_text END)
    LIMIT 1),
  (SELECT pg.requirement_id FROM pages pg WHERE pg.project_id=a.project_id AND pg.id=a.page_id),
  (SELECT COALESCE(wo.requirement_id,pg.requirement_id) FROM work_orders wo
    LEFT JOIN pages pg ON pg.id=wo.page_id AND pg.project_id=wo.project_id
    WHERE wo.project_id=a.project_id AND wo.id=a.work_order_id),
  (SELECT CASE ms.entity_type WHEN 'requirement_prd' THEN ms.entity_id WHEN 'page_html' THEN pg.requirement_id END
    FROM milestones ms LEFT JOIN pages pg ON pg.id=ms.entity_id AND pg.project_id=ms.project_id
    WHERE ms.project_id=a.project_id AND ms.id=a.milestone_id)
)`;

export function annotationRequirementId(db: DatabaseSync, projectId: string, row: AnnotationTarget): string | null {
  if (row.requirement_id) return row.requirement_id;
  const result = db.prepare(`WITH a(project_id,requirement_id,anchor_text,page_id,work_order_id,milestone_id)
    AS (VALUES(?,?,?,?,?,?)) SELECT ${annotationRequirementSql} AS id FROM a`)
    .get(projectId, null, row.anchor_text, row.page_id, row.work_order_id, row.milestone_id);
  return result?.id ? String(result.id) : null;
}

export function isAnnotationWithinActorScope(
  db: DatabaseSync,
  projectId: string,
  row: AnnotationTarget,
  scope: ReviewTargetScope
): boolean {
  // Restricted readers (scoped members and guests) only see annotations on formal published
  // versions, never annotations created on workbench live drafts (owner decision 2026-12-04).
  if (isRestrictedScope(scope) && row.review_source === 'live') return false;
  const requirementId = row.target_type === 'requirement'
    ? annotationRequirementId(db, projectId, row) : null;
  if (row.target_type === 'requirement' && !requirementId && isRestrictedScope(scope)) return false;
  // A restricted reader needs a target it can verify: a project-wide comment, or one whose page was
  // purged (page_id cleared) with nothing else to place it, belongs to no requirement it may see.
  if (isRestrictedScope(scope) && !requirementId && !row.page_id && !row.work_order_id && !row.milestone_id) return false;
  // Guests see review discussion on pages and PRDs; work-order threads are internal, whatever they link to.
  if (scope.isGuest && (row.work_order_id || (!requirementId && !row.page_id))) return false;
  if (!canAccessReviewTarget(db, projectId, scope, requirementId, row.page_id)) return false;
  if (row.work_order_id) {
    const wo = db.prepare('SELECT requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ? AND project_id = ?')
      .get(row.work_order_id, projectId) as { requirement_id: string | null; page_id: string | null } | undefined;
    if (!wo || !workOrderInScope(db, scope, wo) || !canAccessReviewTarget(db, projectId, scope, wo.requirement_id, wo.page_id)) return false;
  }
  if (row.milestone_id) {
    const ms = db.prepare('SELECT entity_type, entity_id, version FROM milestones WHERE id = ? AND project_id = ?').get(row.milestone_id, projectId);
    if (!ms || !canAccessReviewTarget(db, projectId, scope,
      ms.entity_type === 'requirement_prd' ? String(ms.entity_id) : null,
      ms.entity_type === 'page_html' ? String(ms.entity_id) : null)) return false;
    if (scope.publishedVersions) {
      const limit = scope.publishedVersions.get(`${ms.entity_type}:${ms.entity_id}`);
      if (limit === undefined || Number(ms.version) > limit) return false;
    }
  }
  return true;
}
