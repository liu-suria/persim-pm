import type { DatabaseSync } from 'node:sqlite';

export interface AgentContentScope {
  allowedRequirementIds?: ReadonlySet<string> | null;
  canViewPrd?: boolean;
  canViewContracts?: boolean;
}

export function pageInScope(db: DatabaseSync, scope: AgentContentScope, pageId: string): boolean {
  if (!scope.allowedRequirementIds) return true;
  const page = db.prepare('SELECT requirement_id FROM pages WHERE id=? AND deleted_at IS NULL').get(pageId);
  return !!page && scope.allowedRequirementIds.has(String(page.requirement_id));
}

export function workOrderInScope(db: DatabaseSync, scope: AgentContentScope, wo: {
  requirement_id: string | null; page_id: string | null;
  linked_requirement_ids_json?: string; linked_page_ids_json?: string; pipeline_json?: string | null;
}) {
  const allowed = scope.allowedRequirementIds;
  if (!allowed) return true;
  if (wo.requirement_id && !allowed.has(wo.requirement_id)) return false;
  if (wo.page_id && !pageInScope(db, scope, wo.page_id)) return false;
  try {
    const reqs: unknown = JSON.parse(wo.linked_requirement_ids_json || '[]');
    const pages: unknown = JSON.parse(wo.linked_page_ids_json || '[]');
    if (!Array.isArray(reqs) || !Array.isArray(pages)) return false;
    if (!wo.requirement_id && !wo.page_id && reqs.length === 0 && pages.length === 0) return false;
    const pipeline = JSON.parse(wo.pipeline_json || '{}');
    if (!pipeline || typeof pipeline !== 'object' || Array.isArray(pipeline)) return false;
    const outputVisible = (kind: unknown, id: unknown) => typeof id === 'string' &&
      (kind === 'page' || kind === 'page_html' ? pageInScope(db, scope, id) :
        ['requirement', 'prd', 'requirement_prd'].includes(String(kind)) && allowed.has(id));
    const outputs = pipeline.outputs ?? [];
    const receipt = pipeline.acceptanceReceipt ?? [];
    return Array.isArray(outputs) && outputs.every(o => o && outputVisible(o.type, o.id)) &&
      Array.isArray(receipt) && receipt.every(r => r && outputVisible(r.entityType, r.entityId)) &&
      reqs.every(id => typeof id === 'string' && allowed.has(id)) &&
      pages.every(id => typeof id === 'string' && pageInScope(db, scope, id));
  } catch {
    return false;
  }
}

/**
 * Release prose is indivisible.
 * Explicit `visibilityScope` takes precedence:
 * - 'project_all' requires project-wide PRD reading permission (`canReadProjectWide`).
 * - 'version_scoped' requires explicit snapshotId + versionId AND non-empty readable references (or project-wide).
 * - Unknown explicit scope values are rejected (fail closed).
 */
export function releaseLogInScope(log: Record<string, unknown>, canReadProjectWide: boolean,
  seesRequirement: (id: string) => boolean, seesPage: (id: string) => boolean) {
  if (!log || typeof log !== 'object' || Array.isArray(log)) return false;
  const hasRefs =
    typeof log.requirementId === 'string' ||
    typeof log.pageId === 'string' ||
    (Array.isArray(log.requirementIds) && log.requirementIds.length > 0) ||
    (Array.isArray(log.pageIds) && log.pageIds.length > 0);
  const scopeMode = typeof log.visibilityScope === 'string' ? log.visibilityScope : null;
  if (scopeMode !== null) {
    if (scopeMode === 'project_all') {
      if (!canReadProjectWide) return false;
    } else if (scopeMode === 'version_scoped') {
      if (!log.snapshotId || !log.versionId) return false;
      if (!canReadProjectWide && !hasRefs) return false;
    } else {
      return false;
    }
  } else if (!canReadProjectWide && !hasRefs) {
    // P0-2 fail-closed: legacy release logs with no explicit scope and no requirement/page refs are project-wide.
    return false;
  }
  if (log.projectWide === true && !canReadProjectWide) return false;
  function includesAll(single: unknown, list: unknown, sees: (id: string) => boolean) {
    if (single != null && (typeof single !== 'string' || !sees(single))) return false;
    return list == null || (Array.isArray(list) && list.every(id => typeof id === 'string' && sees(id)));
  }
  return includesAll(log.requirementId, log.requirementIds, seesRequirement) &&
    includesAll(log.pageId, log.pageIds, seesPage);
}

export function specInScope(db: DatabaseSync, scope: AgentContentScope, row: { kind: string; value_json: string }) {
  if (row.kind === 'api_doc') return scope.canViewContracts !== false;
  const allowed = scope.allowedRequirementIds;
  if (row.kind !== 'release_log' || (!allowed && scope.canViewPrd !== false)) return true;
  try {
    return releaseLogInScope(JSON.parse(row.value_json), false,
      id => !allowed || allowed.has(id), id => pageInScope(db, scope, id));
  } catch {
    return false;
  }
}
