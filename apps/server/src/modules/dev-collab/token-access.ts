import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { loadProjectDictionaries } from '../project-config/dictionaries.js';
import { normalizeMemberRole, normalizeScopeType, parseScopeIdsJson, resolveMemberAllowedRequirementIds, resolveProjectRolePermissions } from '../project-config/permissions.js';

export function mayIssueMemberToken(db: DatabaseSync, projectId: string, role: string, kind: string) {
  const key = normalizeMemberRole(role);
  const configured = loadProjectDictionaries(db, projectId).memberRoles.find(item => item.key === key);
  if (!configured || configured.enabled === false || key === 'customer') return false;
  return kind === 'personal' || (kind === 'requirement' && configured.canUseDevPrompt === true);
}

export function resolveDevToken(db: DatabaseSync, raw: string) {
  const row = db.prepare(`SELECT id, project_id, label, track, token_prefix, review_owner, review_token_kind, review_requirement_id, issued_by_user_id, issued_by_role
    FROM dev_tokens WHERE token_hash = ? AND revoked_at IS NULL`).get(sha256(raw)) as {
    id: string; project_id: string; label: string; track: 'product' | 'fullstack' | 'frontend' | 'backend';
    issued_by_user_id: string | null; issued_by_role: string | null;
    token_prefix: string; review_owner: string | null; review_token_kind: string | null; review_requirement_id: string | null;
  } | undefined;
  if (!row) return null;
  let allowedRequirementIds: Set<string> | null = null;
  let canViewContracts = true, canViewPrd = true, canViewDevIssues = true;
  let memberPermissions: ReturnType<typeof resolveProjectRolePermissions> | undefined;
  let userRole: string | undefined;
  const owner = row.review_owner;
  if (owner?.startsWith('member:')) {
    const member = db.prepare(`SELECT role, scope_type, scope_ids_json, can_view_prd FROM project_members
      WHERE project_id = ? AND id = ? AND enabled = 1`).get(row.project_id, owner.slice(7));
    if (!member || !mayIssueMemberToken(db, row.project_id, String(member.role), row.review_token_kind ?? '')) return null;
    memberPermissions = resolveProjectRolePermissions(db, row.project_id, String(member.role));
    canViewPrd = Boolean(member.can_view_prd);
    canViewContracts = memberPermissions.canViewContracts;
    canViewDevIssues = memberPermissions.canViewDevIssues;
    allowedRequirementIds = resolveMemberAllowedRequirementIds(db, row.project_id,
      normalizeScopeType(String(member.scope_type)), parseScopeIdsJson(String(member.scope_ids_json)));
  } else if (owner?.startsWith('user:')) {
    const user = db.prepare('SELECT id, role FROM users WHERE id = ? AND disabled_at IS NULL')
      .get(owner.slice(5)) as { id: string; role: string } | undefined;
    if (!user) return null;
    userRole = user.role;
    const scope = getWorkbenchProjectScope(db, user);
    if (scope && !scope.has(row.project_id)) return null;
    canViewContracts = ['admin', 'pm', 'dev'].includes(user.role);
    canViewDevIssues = ['admin', 'pm', 'dev'].includes(user.role);
  } else if (owner || row.review_token_kind) {
    return null;
  } else if (row.label.startsWith('review:') && !db.prepare(
    "SELECT 1 FROM audit_logs WHERE project_id=? AND entity_id=? AND entity_type='dev_token' AND action='dev_token.create'"
  ).get(row.project_id, row.id)) {
    return null;
  }
  if (row.review_token_kind === 'requirement') {
    const id = row.review_requirement_id;
    if (!id || (allowedRequirementIds && !allowedRequirementIds.has(id))) return null;
    allowedRequirementIds = new Set([id]);
  }
  return { id: row.id, projectId: row.project_id, label: row.label, track: row.track, tokenPrefix: row.token_prefix,
    issuerRole: row.issued_by_user_id ? row.issued_by_role : null,
    memberPermissions, userRole, allowedRequirementIds, canViewContracts, canViewDevIssues, canViewPrd };
}
