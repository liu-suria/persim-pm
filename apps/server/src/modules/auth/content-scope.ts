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

type WorkOrderScopeFields = {
  requirement_id: string | null; page_id: string | null;
  linked_requirement_ids_json?: string; linked_page_ids_json?: string; pipeline_json?: string | null;
};

// Resolve every referenced page to its requirement while the evidence is captured.
// Null indicates that only a project-wide reader may see the indivisible text.
export function workOrderRequirementIds(db: DatabaseSync, wo: WorkOrderScopeFields): string[] | null {
  try {
    const requirements: unknown = JSON.parse(wo.linked_requirement_ids_json || '[]');
    const pages: unknown = JSON.parse(wo.linked_page_ids_json || '[]');
    if (!Array.isArray(requirements) || !Array.isArray(pages)) return null;
    const ids = new Set<unknown>(requirements);
    const pageIds = new Set<unknown>(pages);
    if (wo.requirement_id) ids.add(wo.requirement_id);
    if (wo.page_id) pageIds.add(wo.page_id);
    if (!ids.size && !pageIds.size) return null;
    const pipeline = JSON.parse(wo.pipeline_json || '{}');
    if (!pipeline || typeof pipeline !== 'object' || Array.isArray(pipeline)) return null;
    const outputs = pipeline.outputs ?? [];
    const receipt = pipeline.acceptanceReceipt ?? [];
    if (!Array.isArray(outputs) || !Array.isArray(receipt)) return null;
    function collect(kind: unknown, id: unknown) {
      if (kind === 'page' || kind === 'page_html') pageIds.add(id);
      else if (kind === 'requirement_flow' && typeof id === 'string') {
        const flow = db.prepare('SELECT requirement_id FROM requirement_flows WHERE id=?').get(id);
        if (!flow) return false;
        ids.add(flow.requirement_id);
        for (const n of db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE flow_id=? AND page_id IS NOT NULL').all(id)) {
          if (n.page_id) pageIds.add(n.page_id);
        }
      }
      else if (kind === 'requirement' || kind === 'prd' || kind === 'requirement_prd') ids.add(id);
      else return false;
      return true;
    }
    if (outputs.some(o => !o || !collect(o.type, o.id)) ||
      receipt.some(r => !r || !collect(r.entityType, r.entityId))) return null;
    for (const page of pageIds) {
      if (typeof page !== 'string') return null;
      const parent = db.prepare('SELECT requirement_id FROM pages WHERE id=? AND deleted_at IS NULL').get(page);
      if (!parent?.requirement_id) return null;
      ids.add(parent.requirement_id);
    }
    const resolved: string[] = [];
    for (const id of ids) {
      if (typeof id !== 'string' || !id) return null;
      resolved.push(id);
    }
    return resolved;
  } catch {
    return null;
  }
}

export function workOrderInScope(db: DatabaseSync, scope: AgentContentScope, wo: WorkOrderScopeFields) {
  const allowed = scope.allowedRequirementIds;
  if (!allowed) return true;
  const ids = workOrderRequirementIds(db, wo);
  return ids !== null && ids.every(id => allowed.has(id));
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
