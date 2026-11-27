import { releaseLogInScope, workOrderInScope } from '../dev-collab/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import { normalizeScopeType, parseScopeIdsJson, resolveMemberAllowedRequirementIds, resolveProjectRolePermissions } from '../project-config/permissions.js';
import { snapshotRows } from '../review/snapshot-rows.js';
import { activeReviewSnapshot } from '../review/snapshot-content.js';
import type { DevIssueRow } from '../dev-collab/routes.js';
import { canAccessIssue, canAccessReviewTarget, isAnnotationWithinActorScope } from '../review/target-scope.js';
import type { AnnotationAnchorRow } from '../work-orders/work-order-pipeline.js';

export interface NotificationAudience {
  type: string;
  title?: string;
  body?: string;
  targetId?: string | null;
  entityType?: string;
  entityId?: string | null;
  annotationId?: string | null;
  targetMemberIds: string[];
}

export function memberNotificationFilter(db: DatabaseSync, projectId: string, memberId: string) {
  const member = db.prepare('SELECT role, scope_type, scope_ids_json, can_view_prd FROM project_members WHERE project_id=? AND id=? AND enabled=1')
    .get(projectId, memberId);
  if (!member) return () => false;
  const permissions = resolveProjectRolePermissions(db, projectId, String(member.role));
  const snapshot = activeReviewSnapshot(db, projectId);
  const scopeType = normalizeScopeType(String(member.scope_type));
  const scopeIds = parseScopeIdsJson(String(member.scope_ids_json));
  const allowed = resolveMemberAllowedRequirementIds(db, projectId, scopeType, scopeIds, snapshot?.manifest.catalog);
  function seesVersion(id: string | null | undefined) {
    if (!id) return false;
    const catalog = snapshot?.manifest.catalog;
    const version = catalog ? catalog.versions.find(v => v.id === id || v.code === id) :
      db.prepare('SELECT id,code FROM project_versions WHERE project_id=? AND (id=? OR code=?)').get(projectId, id, id);
    if (!version) return false;
    if (scopeType === 'version') return scopeIds.includes(String(version.id)) || scopeIds.includes(String(version.code));
    const reqs = catalog ? catalog.versions.find(v => v.id === version.id)!.requirementIds :
      db.prepare('SELECT requirement_id FROM project_version_requirements WHERE version_id=?').all(version.id).map(r => String(r.requirement_id));
    return reqs.some(r => allowed?.has(r));
  }
  const publishedPageIds = allowed && snapshot ? new Set(snapshotRows(snapshot, 'pages')
    .filter(p => allowed.has(String(p.requirement_id))).map(p => String(p.id))) : null;
  let snapshotRequirements: Set<string> | undefined;
  let snapshotPages: Set<string> | undefined;
  function seesReleaseRequirement(id: string) {
    if (allowed && !allowed.has(id)) return false;
    if (snapshot) {
      snapshotRequirements ??= new Set(snapshot.manifest.requirements.map(r => r.id));
      return snapshotRequirements.has(id);
    }
    return !!db.prepare('SELECT 1 FROM requirements WHERE project_id=? AND id=? AND deleted_at IS NULL').get(projectId, id);
  }
  function seesReleasePage(id: string) {
    if (publishedPageIds) return publishedPageIds.has(id);
    if (snapshot) {
      snapshotPages ??= new Set(snapshot.manifest.pages.map(p => p.id));
      return snapshotPages.has(id);
    }
    const page = db.prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=? AND deleted_at IS NULL').get(projectId, id);
    return !!page && (!allowed || allowed.has(String(page.requirement_id)));
  }
  return (event: NotificationAudience) => {
    if (event.targetMemberIds.length && !event.targetMemberIds.includes(memberId)) return false;
    if (['status_changed', 'version_status_changed'].includes(event.type) && !permissions.canViewStatusLogs) return false;
    const isIssue = ['dev_issue.created', 'dev_issue.replied', 'dev_issue_created'].includes(event.type);
    const isOrder = ['work_order.created', 'work_order.rework', 'work_order.accepted', 'work_order.reopened'].includes(event.type);
    if (isIssue && !permissions.canViewDevIssues) return false;
    if (event.entityType === 'release_log') {
      const log = db.prepare('SELECT label,value_json FROM project_release_logs WHERE project_id=? AND id=?').get(projectId, event.entityId ?? '');
      if (!log) return false;
      try {
        const value = JSON.parse(String(log.value_json));
        // A scope edit must not expose an older notification containing different prose.
        if (event.title !== '发版更新：' + String(value.title ?? log.label) ||
            event.body !== String(value.content ?? value.summary ?? '').trim()) return false;
        return releaseLogInScope(value, !allowed && Boolean(member.can_view_prd), seesReleaseRequirement, seesReleasePage);
      } catch { return false; }
    }
    // Historical log notifications lack a stable log ID. Their first target cannot
    // authorize the remaining prose for a restricted reader.
    if (event.type === 'release_published' && (event.entityType === 'requirement' || event.title?.startsWith('发版更新：'))) {
      return !allowed && Boolean(member.can_view_prd);
    }
    // R6 carries the editor's unstructured, whole-snapshot notes. Never forward that
    // copy after either kind of grant was narrowed, even for an old addressed event.
    if (event.type === 'release_published' && event.entityType === 'release' && event.entityId) {
      return member.scope_type === 'project' && Boolean(member.can_view_prd);
    }
    if (!allowed) return true;
    const scope = { allowedRequirementIds: allowed, publishedPageIds };
    if (isIssue) {
      const issue = db.prepare('SELECT * FROM dev_issues WHERE project_id=? AND id=?')
        .get(projectId, event.targetId ?? '') as unknown as DevIssueRow | undefined;
      if (!issue || !canAccessIssue(db, projectId, scope, issue)) return false;
    }
    if (isOrder) {
      const wo = db.prepare('SELECT requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE project_id=? AND id=?')
        .get(projectId, event.targetId ?? '') as { requirement_id: string | null; page_id: string | null } | undefined;
      if (!wo || !workOrderInScope(db, scope, wo) || !canAccessReviewTarget(db, projectId, scope, wo.requirement_id, wo.page_id)) return false;
    }
    const annotationId = event.annotationId || (event.entityType === 'annotation' ? event.entityId : null);
    if (annotationId) {
      const row = db.prepare('SELECT * FROM annotations WHERE id=? AND project_id=?').get(annotationId, projectId) as unknown as AnnotationAnchorRow | undefined;
      if (!row || !isAnnotationWithinActorScope(db, projectId, row, { allowedRequirementIds: allowed, publishedPageIds })) return false;
    }
    if (event.entityType === 'version') return seesVersion(event.entityId || event.targetId);
    if (event.type === 'version_status_changed') return !event.entityType && seesVersion(event.targetId);
    if (event.entityType === 'requirement') return !!event.entityId && allowed.has(event.entityId);
    if (event.entityType === 'page') {
      if (!event.entityId) return false;
      if (publishedPageIds) return publishedPageIds.has(event.entityId);
      const page = db.prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=?').get(event.entityId, projectId);
      return !!page && allowed.has(String(page.requirement_id));
    }
    if (event.entityType === 'annotation') return !!annotationId;
    if (event.entityType === 'release') return event.type === 'release_published' && !event.entityId;
    if (!event.entityType) return isIssue || isOrder || !!annotationId;
    return false;
  };
}
