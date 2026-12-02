import type { DatabaseSync } from 'node:sqlite';
import { matchRequirement, type Row } from '../review-access/snapshot-store.js';
import { pageInScope, specInScope } from '../auth/content-scope.js';
import { canAccessIssue } from '../review-access/target-scope.js';
import type { DevIssueRow } from './contract-service.js';
import type { AuthenticatedDevToken } from '../review-access/dev-auth.js';

/** A requirement selector narrows the token grant; it never widens it. Old releases can contain standalone pages. */
export function resolveHandoffScope(db: DatabaseSync, projectId: string, token: AuthenticatedDevToken | undefined,
  requirementFilter: string, frozenReqs: Row[] | undefined, frozenPages: Row[] | undefined) {
  let allowed = token?.allowedRequirementIds;
  if (requirementFilter) {
    const selected = frozenReqs ? matchRequirement(frozenReqs, requirementFilter) :
      db.prepare(`SELECT id FROM requirements WHERE project_id=? AND deleted_at IS NULL
      AND (id=? COLLATE NOCASE OR code=? COLLATE NOCASE)`).get(projectId, requirementFilter, requirementFilter);
    const standaloneOwner = frozenPages?.find(p => p.requirement_id === requirementFilter)?.requirement_id;
    const id = String(selected?.id ?? standaloneOwner ?? '');
    allowed = new Set(id && (!allowed || allowed.has(id)) ? [id] : []);
  }
  // Project reference material follows the token grant. The optional selector only narrows
  // requirements, their released pages, contracts and issues in the returned handoff.
  return {
    allowed,
    scopeJson: allowed ? JSON.stringify([...allowed]) : null,
    canReadPrd: token?.canViewPrd !== false,
    canReadContracts: token?.canViewContracts !== false,
    canReadIssues: token?.canViewDevIssues !== false,
    seesSpec: (spec: {kind: string; value_json: string}) => !token || specInScope(db, token, spec),
    seesSourcePage: (id: string) => !token || pageInScope(db, token, id),
    seesIssue: (issue: DevIssueRow) => !allowed || canAccessIssue(db, projectId, {allowedRequirementIds: allowed, publishedPageIds: null}, issue),
  };
}
