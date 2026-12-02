import type { DatabaseSync } from 'node:sqlite';
import { BUILTIN_REVIEW_STATUS_KEYS, BUILTIN_VERSION_STATUS_KEYS } from '@persim/shared';
import { loadProjectDictionaries } from './dictionaries.js';
import { peekProjectStatusConfigs } from './status-config.js';

export const PROJECT_MEMBER_ROLES = [
  'admin',
  'pm',
  'designer',
  'fullstack',
  'frontend',
  'backend',
  'qa',
  'customer'
] as const;

export type BuiltinProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];
export type ProjectMemberRole = BuiltinProjectMemberRole | (string & {});
export type LegacyProjectMemberRole = ProjectMemberRole | 'dev';

export const MEMBER_SCOPE_TYPES = ['project', 'version', 'requirement'] as const;
export type MemberScopeType = (typeof MEMBER_SCOPE_TYPES)[number];

export const ALL_REVIEW_STATUSES = BUILTIN_REVIEW_STATUS_KEYS;

export type ReviewStatusCode = (typeof ALL_REVIEW_STATUSES)[number];

export const ALL_VERSION_STATUSES = BUILTIN_VERSION_STATUS_KEYS;

export type VersionStatusCode = (typeof ALL_VERSION_STATUSES)[number];

export interface RolePermissionSet {
  normalizedRole: ProjectMemberRole;
  canViewStatus: boolean;
  canViewStatusLogs: boolean;
  canChangeStatus: boolean;
  canEditSpec?: boolean;
  allowedReviewStatuses: string[];
  allowedVersionStatuses: string[];
  canUseDevPrompt: boolean;
  promptMode: 'dev' | 'qa' | null;
  defaultTrack: 'frontend' | 'backend' | 'fullstack' | 'product';
  canViewContracts: boolean;
  canViewDevIssues: boolean;
}

export function normalizeMemberRole(raw: string | null | undefined): ProjectMemberRole {
  const val = String(raw ?? 'customer').trim();
  const lower = val.toLowerCase();
  if (lower === 'dev') return 'fullstack';
  if ((PROJECT_MEMBER_ROLES as readonly string[]).includes(lower)) {
    return lower as BuiltinProjectMemberRole;
  }
  return val || 'customer';
}

export function isValidMemberRoleInput(
  raw: string | null | undefined,
  db?: DatabaseSync,
  projectId?: string
): boolean {
  const val = String(raw ?? '').trim();
  if (!val) return false;
  if (db && projectId) return memberRoleEnabled(db, projectId, val);
  const lower = val.toLowerCase();
  if (lower === 'dev' || (PROJECT_MEMBER_ROLES as readonly string[]).includes(lower)) {
    return true;
  }
  return /^[a-zA-Z0-9_-]{2,40}$/.test(val);
}

export function memberRoleEnabled(db: DatabaseSync, projectId: string, role: string) {
  const key = normalizeMemberRole(role);
  const configured = loadProjectDictionaries(db, projectId).memberRoles.find(item => item.key === key);
  return configured ? configured.enabled !== false : (PROJECT_MEMBER_ROLES as readonly string[]).includes(key);
}

export function validateReviewScope(db: DatabaseSync, projectId: string, type: unknown, ids: unknown): boolean {
  if (type === 'project') return ids === undefined || (Array.isArray(ids) && ids.length === 0);
  if (type !== 'version' && type !== 'requirement') return false;
  if (!Array.isArray(ids) || !ids.length) return false;
  const table = type === 'version' ? 'project_versions' : 'requirements';
  const exists = db.prepare(`SELECT 1 FROM ${table} WHERE project_id=? AND (id=? OR code=?)`);
  return ids.every(id => typeof id === 'string' && id.trim() && exists.get(projectId, id.trim(), id.trim()));
}

export function normalizeScopeType(raw: string | null | undefined): MemberScopeType {
  const val = String(raw ?? 'project').trim().toLowerCase();
  if (val === 'version' || val === 'requirement') return val;
  if (val === 'project') return val;
  throw Object.assign(new Error('无效的评审范围'), { statusCode: 403 });
}

export function parseScopeIdsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map(x => String(x ?? '').trim()).filter(Boolean);
    }
  } catch {
    // ignore
  }
  return [];
}

export function getRolePermissions(rawRole: string | null | undefined): RolePermissionSet {
  const role = normalizeMemberRole(rawRole);

  switch (role) {
    case 'admin':
      return {
        normalizedRole: 'admin',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        canEditSpec: true,
        allowedReviewStatuses: [...ALL_REVIEW_STATUSES],
        allowedVersionStatuses: [...ALL_VERSION_STATUSES],
        canUseDevPrompt: true,
        promptMode: 'dev',
        defaultTrack: 'fullstack',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'pm':
      return {
        normalizedRole: 'pm',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        canEditSpec: true,
        allowedReviewStatuses: [
          'draft',
          'organizing',
          'designing',
          'ready',
          'accepting',
          'done',
          'deprecated'
        ],
        allowedVersionStatuses: ['planning', 'dev_ready', 'ready', 'published', 'deprecated'],
        canUseDevPrompt: true,
        promptMode: 'dev',
        defaultTrack: 'product',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'designer':
      return {
        normalizedRole: 'designer',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        allowedReviewStatuses: ['designing', 'ready'],
        allowedVersionStatuses: [],
        canUseDevPrompt: false,
        promptMode: null,
        defaultTrack: 'frontend',
        canViewContracts: false,
        canViewDevIssues: true
      };
    case 'fullstack':
      return {
        normalizedRole: 'fullstack',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        allowedReviewStatuses: ['in_progress', 'queued', 'retest'],
        allowedVersionStatuses: ['in_progress'],
        canUseDevPrompt: true,
        promptMode: 'dev',
        defaultTrack: 'fullstack',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'frontend':
      return {
        normalizedRole: 'frontend',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        allowedReviewStatuses: ['in_progress', 'queued', 'retest'],
        allowedVersionStatuses: [],
        canUseDevPrompt: true,
        promptMode: 'dev',
        defaultTrack: 'frontend',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'backend':
      return {
        normalizedRole: 'backend',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        allowedReviewStatuses: ['in_progress', 'queued', 'retest'],
        allowedVersionStatuses: [],
        canUseDevPrompt: true,
        promptMode: 'dev',
        defaultTrack: 'backend',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'qa':
      return {
        normalizedRole: 'qa',
        canViewStatus: true,
        canViewStatusLogs: true,
        canChangeStatus: true,
        allowedReviewStatuses: ['testing', 'defect', 'regression', 'accepting'],
        allowedVersionStatuses: [],
        canUseDevPrompt: true,
        promptMode: 'qa',
        defaultTrack: 'fullstack',
        canViewContracts: true,
        canViewDevIssues: true
      };
    case 'customer':
    default:
      return {
        normalizedRole: 'customer',
        canViewStatus: false,
        canViewStatusLogs: false,
        canChangeStatus: false,
        allowedReviewStatuses: [],
        allowedVersionStatuses: [],
        canUseDevPrompt: false,
        promptMode: null,
        defaultTrack: 'product',
        canViewContracts: false,
        canViewDevIssues: false
      };
  }
}

export function enrichRolePermissionsWithCustomStatuses(
  db: DatabaseSync,
  projectId: string,
  perms: RolePermissionSet
): RolePermissionSet {
  if (!perms.canChangeStatus) return perms;

  const configs = peekProjectStatusConfigs(db, projectId);
  const role = perms.normalizedRole;
  const roleMayUse = (item: { allowedRoles?: string[] }) =>
    role === 'admin' || !item.allowedRoles || item.allowedRoles.length === 0 || item.allowedRoles.includes(role);

  const builtinReview = new Set<string>(ALL_REVIEW_STATUSES);
  const builtinVersion = new Set<string>(ALL_VERSION_STATUSES);
  const canEditCustomVersion =
    role === 'admin' || role === 'pm' || perms.allowedVersionStatuses.length > 0;

  // Review statuses: requirement + page scopes share one list. A key stays usable when at
  // least one scope enables it for this role (the status route re-checks per scope).
  const reviewUsable = new Map<string, boolean>();
  for (const item of [...configs.requirement, ...configs.page]) {
    if (item.enabled === false) continue;
    reviewUsable.set(item.key, (reviewUsable.get(item.key) ?? false) || roleMayUse(item));
  }
  const nextReview = perms.allowedReviewStatuses.filter(k => reviewUsable.get(k) !== false);
  for (const [key, usable] of reviewUsable) {
    if (usable && !builtinReview.has(key) && !nextReview.includes(key)) nextReview.push(key);
  }

  const versionUsable = new Map<string, boolean>();
  for (const item of configs.version) {
    if (item.enabled === false) continue;
    versionUsable.set(item.key, roleMayUse(item));
  }
  const nextVersion = perms.allowedVersionStatuses.filter(k => versionUsable.get(k) !== false);
  if (canEditCustomVersion) {
    for (const [key, usable] of versionUsable) {
      if (usable && !builtinVersion.has(key) && !nextVersion.includes(key)) nextVersion.push(key);
    }
  }

  return {
    ...perms,
    allowedReviewStatuses: nextReview,
    allowedVersionStatuses: nextVersion
  };
}

export function resolveProjectRolePermissions(
  db: DatabaseSync,
  projectId: string,
  rawRole: string | null | undefined
): RolePermissionSet {
  const base = getRolePermissions(rawRole);
  const roleKey = normalizeMemberRole(rawRole);
  const dicts = loadProjectDictionaries(db, projectId);
  const matched = dicts.memberRoles.find(item => item.key === roleKey);
  if (matched?.enabled === false) return getRolePermissions('customer');

  const isBuiltinRole = (PROJECT_MEMBER_ROLES as readonly string[]).includes(roleKey);
  const merged: RolePermissionSet = matched
    ? {
        ...base,
        normalizedRole: matched.key,
        canViewStatus:
          matched.key === 'customer'
            ? Boolean(matched.canChangeStatus || matched.canViewStatusLogs)
            : Boolean(matched.canChangeStatus || matched.canViewStatusLogs || matched.canViewPrd),
        canViewStatusLogs: Boolean(matched.canViewStatusLogs),
        canChangeStatus: Boolean(matched.canChangeStatus),
        canEditSpec: Boolean(matched.canEditSpec),
        allowedReviewStatuses: matched.canChangeStatus
          ? isBuiltinRole && base.allowedReviewStatuses.length > 0
            ? [...base.allowedReviewStatuses]
            : [...ALL_REVIEW_STATUSES]
          : [],
        allowedVersionStatuses: matched.canChangeStatus
          ? isBuiltinRole
            ? [...base.allowedVersionStatuses]
            : [...ALL_VERSION_STATUSES]
          : [],
        canUseDevPrompt: Boolean(matched.canUseDevPrompt),
        promptMode: matched.promptMode ?? (matched.canUseDevPrompt ? 'dev' : null),
        defaultTrack: matched.defaultTrack ?? base.defaultTrack,
        canViewContracts: Boolean(matched.canViewContracts),
        canViewDevIssues: Boolean(matched.canViewContracts || matched.canChangeStatus)
      }
    : base;

  return enrichRolePermissionsWithCustomStatuses(db, projectId, merged);
}

/**
 * Returns null if unrestricted (full project access), or a Set of allowed requirement IDs.
 */
export interface FrozenReviewScope {
  requirements: ReadonlyArray<Record<string, unknown>>;
  versions: ReadonlyArray<{ id: string; code: string; requirementIds: string[] }>;
  /** Published pages; a confirmed page can belong to a requirement whose PRD is not in the release. */
  pages?: ReadonlyArray<Record<string, unknown>>;
}

export function resolveMemberAllowedRequirementIds(
  db: DatabaseSync,
  projectId: string,
  scopeType: MemberScopeType,
  scopeIds: string[],
  catalog?: FrozenReviewScope
): Set<string> | null {
  if (scopeType === 'project') {
    return null;
  }
  const cleanIds = scopeIds.map(s => String(s ?? '').trim()).filter(Boolean);
  if (cleanIds.length === 0) {
    return new Set<string>();
  }

  if (catalog) {
    const allowed = new Set(cleanIds);
    if (scopeType === 'version') {
      return new Set(catalog.versions.filter(v => allowed.has(v.id) || allowed.has(v.code)).flatMap(v => v.requirementIds));
    }
    const ids = new Set(catalog.requirements.filter(r => allowed.has(String(r.id)) || allowed.has(String(r.code))).map(r => String(r.id)));
    // Links may name a requirement by id or business code, including one whose PRD is not released.
    const byCode = new Set((db.prepare(`SELECT id FROM requirements WHERE project_id = ? AND code IN (SELECT value FROM json_each(?))`)
      .all(projectId, JSON.stringify(cleanIds)) as Array<{ id: string }>).map(r => String(r.id)));
    for (const page of catalog.pages ?? []) {
      const req = String(page.requirement_id ?? '');
      if (allowed.has(req) || byCode.has(req)) ids.add(req);
    }
    return ids;
  }

  if (scopeType === 'requirement') {
    const placeholders = cleanIds.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT id FROM requirements
         WHERE project_id = ? AND (id IN (${placeholders}) OR code IN (${placeholders}))`
      )
      .all(projectId, ...cleanIds, ...cleanIds) as Array<{ id: string }>;
    return new Set(rows.map(r => r.id));
  }

  if (scopeType === 'version') {
    const placeholders = cleanIds.map(() => '?').join(',');
    const versionRows = db
      .prepare(
        `SELECT id FROM project_versions
         WHERE project_id = ? AND (id IN (${placeholders}) OR code IN (${placeholders}))`
      )
      .all(projectId, ...cleanIds, ...cleanIds) as Array<{ id: string }>;
    const versionIds = versionRows.map(v => v.id);
    if (versionIds.length === 0) {
      return new Set<string>();
    }
    const vPlaceholders = versionIds.map(() => '?').join(',');
    const reqRows = db
      .prepare(
        `SELECT DISTINCT requirement_id FROM project_version_requirements
         WHERE version_id IN (${vPlaceholders})`
      )
      .all(...versionIds) as Array<{ requirement_id: string }>;
    return new Set(reqRows.map(r => r.requirement_id));
  }

  return new Set<string>();
}

/** Whether a member's role may hold a personal or per-requirement dev token. */
export function mayIssueMemberToken(db: DatabaseSync, projectId: string, role: string, kind: string) {
  const key = normalizeMemberRole(role);
  const configured = loadProjectDictionaries(db, projectId).memberRoles.find(item => item.key === key);
  if (!configured || configured.enabled === false || key === 'customer') return false;
  return kind === 'personal' || (kind === 'requirement' && configured.canUseDevPrompt === true);
}
