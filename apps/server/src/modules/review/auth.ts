import type { DatabaseSync } from 'node:sqlite';
import { createId } from '../../utils/ids.js';
import { posix } from 'node:path';
import { activeMemberSession } from '../auth/review-credentials.js';
import { requestHost, requestProto } from '../../utils/request-origin.js';
import type { FastifyRequest } from 'fastify';
import { signToken, verifySignedToken } from '../../utils/crypto.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/routes.js';
import {
  ALL_REVIEW_STATUSES,
  MEMBER_SCOPE_TYPES,
  enrichRolePermissionsWithCustomStatuses,
  getRolePermissions,
  normalizeScopeType,
  parseScopeIdsJson,
  resolveMemberAllowedRequirementIds,
  resolveProjectRolePermissions,
  type FrozenReviewScope,
  type MemberScopeType,
  type RolePermissionSet
} from '../project-config/permissions.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import { loadPageEntries } from './helpers.js';

export const GUEST_COOKIE_NAME = 'suria_v2_guest';

export const VALID_REVIEW_STATUSES = ALL_REVIEW_STATUSES;

export type ReviewStatus = (typeof VALID_REVIEW_STATUSES)[number];

export interface GuestLinkRow {
  id: string;
  project_id: string;
  milestone_id: string | null;
  label: string;
  token_hash: string;
  share_token?: string | null;
  scope_type: string;
  scope_ids_json: string;
  watermark: string;
  passcode_hash: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  access_count: number;
  last_accessed_at: string | null;
  created_by: string;
  created_at: string;
}

export interface GuestSessionPayload {
  linkId: string;
  projectId: string;
  milestoneId: string | null;
  scopeType: string;
  scopeIds: string[];
  watermark: string;
  label: string;
  exp: number;
}

export function safeJsonArray(input: string): string[] {
  try {
    const parsed = JSON.parse(input);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function mapGuestLinkRow(row: GuestLinkRow) {
  const now = Date.now();
  const isExpired = Boolean(row.expires_at && new Date(row.expires_at).getTime() < now);
  const isRevoked = Boolean(row.revoked_at);
  return {
    id: row.id,
    projectId: row.project_id,
    milestoneId: row.milestone_id,
    label: row.label,
    scopeType: row.scope_type,
    scopeIds: safeJsonArray(row.scope_ids_json),
    watermark: row.watermark,
    hasPasscode: Boolean(row.passcode_hash),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    isExpired,
    isRevoked,
    active: !isExpired && !isRevoked,
    accessCount: Number(row.access_count ?? 0),
    lastAccessedAt: row.last_accessed_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    token: row.share_token ?? null,
    sharePath: row.share_token ? `/guest/${row.share_token}` : null
  };
}

export function verifyGuestCookie(
  rawCookie: string | undefined,
  expectedProjectId?: string
): GuestSessionPayload | null {
  const parsed = verifySignedToken<GuestSessionPayload & Record<string, unknown>>(rawCookie);
  if (!parsed || typeof parsed.projectId !== 'string' || typeof parsed.linkId !== 'string') {
    return null;
  }
  if (expectedProjectId && parsed.projectId !== expectedProjectId) {
    return null;
  }
  if (parsed.scopeType != null && !MEMBER_SCOPE_TYPES.some(type => type === parsed.scopeType)) return null;
  return {
    linkId: parsed.linkId,
    projectId: parsed.projectId,
    milestoneId: parsed.milestoneId ?? null,
    scopeType: parsed.scopeType ?? 'project',
    scopeIds: Array.isArray(parsed.scopeIds) ? parsed.scopeIds : [],
    watermark: parsed.watermark ?? '',
    label: parsed.label ?? '',
    exp: parsed.exp
  };
}

export function isSecureGuestRequest(request: {
  protocol?: string;
  headers?: Record<string, unknown>;
}): boolean {
  // protocol already honours X-Forwarded-Proto from trusted proxies only.
  return request.protocol === 'https';
}

export function buildGuestCookieValue(link: GuestLinkRow): string {
  const defaultExp = Date.now() + 24 * 60 * 60 * 1000;
  const linkExp = link.expires_at ? new Date(link.expires_at).getTime() : defaultExp;
  const exp = Math.min(defaultExp, linkExp);
  return signToken({
    nonce: createId('guest'),
    linkId: link.id,
    projectId: link.project_id,
    milestoneId: link.milestone_id,
    scopeType: link.scope_type,
    scopeIds: safeJsonArray(link.scope_ids_json),
    watermark: link.watermark,
    label: link.label,
    exp
  });
}

export interface EnrichedMemberPermissions extends RolePermissionSet {
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  scopeType: MemberScopeType;
  scopeIds: string[];
}

export function resolveReviewActor(
  db: DatabaseSync,
  request: FastifyRequest,
  projectId: string,
  catalog?: FrozenReviewScope
): {
  memberSession: ReturnType<typeof verifyMemberCookie>;
  memberPermissions: EnrichedMemberPermissions | null;
  workbenchSession: ReturnType<typeof resolveSessionUser>;
  isMemberOrWorkbench: boolean;
  canChangeStatus: boolean;
  rolePermissions: RolePermissionSet;
  allowedRequirementIds: Set<string> | null;
  actor: string;
} {
  const rawMemberSession = activeMemberSession(db, request.cookies?.[MEMBER_COOKIE_NAME], projectId);
  let memberSession = rawMemberSession;
  let memberPermissions: EnrichedMemberPermissions | null = null;
  let rolePermissions: RolePermissionSet = getRolePermissions('customer');
  let allowedRequirementIds: Set<string> | null = null;

  if (rawMemberSession) {
    const memberRow = db
      .prepare(
        `SELECT role, enabled, can_view_prd, can_download_prd, scope_type, scope_ids_json
         FROM project_members
         WHERE id = ? AND project_id = ?`
      )
      .get(rawMemberSession.memberId, projectId) as
      | {
          role: string;
          enabled: number;
          can_view_prd: number;
          can_download_prd: number;
          scope_type?: string | null;
          scope_ids_json?: string | null;
        }
      | undefined;

    if (!memberRow || !memberRow.enabled) {
      memberSession = null;
    } else {
      const effectiveRole = memberRow?.role ?? rawMemberSession.role ?? 'customer';
      rolePermissions = resolveProjectRolePermissions(db, projectId, effectiveRole);
      const scopeType = normalizeScopeType(memberRow?.scope_type ?? rawMemberSession.scopeType);
      const scopeIds =
        scopeType === 'project'
          ? []
          : memberRow?.scope_ids_json
            ? parseScopeIdsJson(memberRow.scope_ids_json)
            : rawMemberSession.scopeIds ?? [];
      memberSession = {
        ...rawMemberSession, role: rolePermissions.normalizedRole, scopeType, scopeIds,
        canViewPrd: Boolean(memberRow.can_view_prd), canDownloadPrd: Boolean(memberRow.can_download_prd)
      };
      allowedRequirementIds = resolveMemberAllowedRequirementIds(db, projectId, scopeType, scopeIds, catalog);
      memberPermissions = {
        ...rolePermissions,
        canViewPrd: memberRow ? Boolean(memberRow.can_view_prd) : Boolean(rawMemberSession.canViewPrd),
        canDownloadPrd: memberRow
          ? Boolean(memberRow.can_download_prd)
          : Boolean(rawMemberSession.canDownloadPrd),
        scopeType,
        scopeIds
      };
    }
  }

  const workbenchSession = request.reviewSiteProjectId ? null : resolveSessionUser(db, request.cookies?.[SESSION_COOKIE_NAME]);
  if (workbenchSession && !memberSession) {
    rolePermissions = enrichRolePermissionsWithCustomStatuses(
      db,
      projectId,
      getRolePermissions('admin')
    );
    allowedRequirementIds = null;
    memberPermissions = {
      ...rolePermissions,
      canViewPrd: true,
      canDownloadPrd: true,
      scopeType: 'project',
      scopeIds: []
    };
  }

  if (!memberSession && !workbenchSession) {
    const guest = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
    if (guest && guest.scopeType !== 'project') {
      allowedRequirementIds = resolveMemberAllowedRequirementIds(db, projectId, normalizeScopeType(guest.scopeType), guest.scopeIds, catalog);
    }
  }

  const isMemberOrWorkbench = Boolean(memberSession || workbenchSession);
  const canChangeStatus = Boolean(workbenchSession || rolePermissions.canChangeStatus);
  const actor =
    memberSession?.username ||
    memberSession?.displayName ||
    workbenchSession?.user.username ||
    'guest';

  return {
    memberSession,
    memberPermissions,
    workbenchSession,
    isMemberOrWorkbench,
    canChangeStatus,
    rolePermissions,
    allowedRequirementIds,
    actor
  };
}

/** Built-in project roles that belong to the delivery team (not the customer side). */
const INTERNAL_REVIEW_ROLES: ReadonlySet<string> = new Set([
  'admin',
  'pm',
  'designer',
  'fullstack',
  'frontend',
  'backend',
  'qa'
]);

/**
 * v2.7.14: the Formal Review Site only shows confirmed milestones or the active snapshot.
 * Unconfirmed working drafts (and the page files staged with them) may only be shown to the
 * delivery team: workbench sessions and members with a built-in internal role. Customers,
 * custom dictionary roles and guest links never see them. With auth disabled (local dev),
 * an anonymous visitor without a guest cookie is treated as internal, like the workbench.
 */
export function canViewUnconfirmedDrafts(
  actorInfo: Pick<ReturnType<typeof resolveReviewActor>, 'memberSession' | 'workbenchSession' | 'rolePermissions'>,
  options: {
    requireAuth: boolean;
    guestSession: GuestSessionPayload | null;
    /**
     * Required, so no caller forgets it: on a project's formal review host a member or guest
     * identity decides (as /api/site-context does), even if a workbench cookie is also sent.
     */
    reviewHost: boolean;
  }
): boolean {
  const reviewIdentity = Boolean(actorInfo.memberSession || options.guestSession);
  if (actorInfo.workbenchSession && !(options.reviewHost && reviewIdentity)) return true;
  if (actorInfo.memberSession) return INTERNAL_REVIEW_ROLES.has(String(actorInfo.rolePermissions.normalizedRole));
  if (options.guestSession) return false;
  return !options.requireAuth;
}

/** A page has a confirmed version once it has a page milestone. */
export function pageHasConfirmedVersion(db: DatabaseSync, projectId: string, pageId: string): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM milestones WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? LIMIT 1`)
      .get(projectId, pageId)
  );
}

/**
 * One spelling per page file: normalised, without leading/trailing slashes, lower-cased (asset
 * volumes may be case-insensitive, so `INDEX.HTML` opens the same file as `index.html`).
 */
export function pageFileKey(file: string): string {
  // NFC + lower case: volumes may also treat canonically equivalent Unicode spellings as one file
  // (NFC, not NFKC: `①.html` and `1.html` are different files).
  return posix.normalize(String(file ?? '').trim().normalize('NFC')).replace(/^\/+|\/+$/g, '').toLowerCase();
}

/** Whether an asset path (relative to the project folder) lands in the per-page `pages/` folder. */
export function isPageFolderPath(path: string): boolean {
  return pageFileKey(String(path ?? '').split('/')[0] ?? '') === 'pages';
}

/** The page's main entry file (defaults to index.html). */
export function pageEntryFile(db: DatabaseSync, projectId: string, pageId: string): string {
  const row = db.prepare('SELECT entry_file FROM pages WHERE id = ? AND project_id = ?').get(pageId, projectId) as
    | { entry_file?: string | null }
    | undefined;
  return String(row?.entry_file ?? '').trim().replace(/^\/+/, '') || 'index.html';
}

/**
 * Files on disk that hold the page's main document: the entry file and, for a custom entry, the
 * `index.html` mirror the page saver writes unless entries.json lists exactly `index.html` as an
 * independent screen with its own content.
 */
function mainDocumentKeys(db: DatabaseSync, assetsRootDir: string, projectId: string, pageId: string): Set<string> {
  const entry = pageFileKey(pageEntryFile(db, projectId, pageId));
  const keys = new Set([entry]);
  if (entry !== 'index.html') {
    const slug = (db.prepare('SELECT slug FROM projects WHERE id = ?').get(projectId) as { slug?: string } | undefined)?.slug;
    const listed = slug ? loadPageEntries(assetsRootDir, slug, pageId).some(e => e?.file === 'index.html' && !e.mirrorsMain) : false;
    if (!listed) keys.add('index.html');
  }
  return keys;
}

/** Whether `file` (relative to the page folder) is the page's main entry document. */
export function isMainEntryFile(db: DatabaseSync, assetsRootDir: string, projectId: string, pageId: string, file: string): boolean {
  return mainDocumentKeys(db, assetsRootDir, projectId, pageId).has(pageFileKey(file));
}

/**
 * Same version rule as the formal render entry, for readers who may not see drafts: a live page
 * file on disk is served only once the page has a confirmed milestone, and never the page's main
 * document (the render entry serves that from the milestone; disk may already hold the next,
 * unconfirmed version).
 */
export function confirmedLivePageFile(
  db: DatabaseSync,
  assetsRootDir: string,
  projectId: string,
  pageId: string,
  fileInPage: string
): boolean {
  return pageHasConfirmedVersion(db, projectId, pageId) && !isMainEntryFile(db, assetsRootDir, projectId, pageId, fileInPage);
}

/** Whether a project member's current role belongs to the delivery team (may see drafts). */
export function memberRoleMayViewDrafts(db: DatabaseSync, projectId: string, role: string | null | undefined): boolean {
  return INTERNAL_REVIEW_ROLES.has(String(resolveProjectRolePermissions(db, projectId, role).normalizedRole));
}

/** Live page-file readers outside a snapshot: drafts-capable readers, or the confirmed rule above. */
export function mayReadLivePageFile(
  db: DatabaseSync,
  request: FastifyRequest,
  projectId: string,
  pageId: string,
  fileInPage: string,
  requireAuth: boolean,
  assetsRootDir: string
): boolean {
  const actorInfo = resolveReviewActor(db, request, projectId);
  const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
  return (
    canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) }) ||
    confirmedLivePageFile(db, assetsRootDir, projectId, pageId, fileInPage)
  );
}

export function resolveReviewPublicOrigin(
  request: FastifyRequest,
  publicDomain: string | null | undefined
): string {
  const proto = requestProto(request);
  const hostHeader = requestHost(request);
  const cleanedDomain = String(publicDomain ?? '').trim();
  if (cleanedDomain) {
    if (/^https?:\/\//i.test(cleanedDomain)) {
      return cleanedDomain.replace(/\/+$/, '');
    }
    return `https://${cleanedDomain.replace(/\/+$/, '')}`;
  }
  if (hostHeader) {
    return `${proto}://${hostHeader.replace(/\/+$/, '')}`;
  }
  return 'http://localhost:4200';
}

export function resolveActorDevTrack(
  db: DatabaseSync,
  projectId: string,
  actorInfo: ReturnType<typeof resolveReviewActor>
): 'frontend' | 'backend' | 'fullstack' {
  if (actorInfo.memberSession) {
    // 1. Role-configured track (built-in role or v2.7.3 dictionary role) is authoritative.
    const roleTrack = actorInfo.rolePermissions.defaultTrack;
    if (roleTrack === 'frontend' || roleTrack === 'backend') {
      return roleTrack;
    }
    // 2. Legacy naming heuristic, matched on whole tokens only ("jeff"/"robert" are not fe/be).
    const uname = actorInfo.memberSession.username.toLowerCase();
    const dname = actorInfo.memberSession.displayName.toLowerCase();
    if (/(?:^|[^a-z])(?:fe|front|frontend)(?:[^a-z]|$)/.test(uname) || dname.includes('前端')) {
      return 'frontend';
    }
    if (/(?:^|[^a-z])(?:be|back|backend)(?:[^a-z]|$)/.test(uname) || dname.includes('后端')) {
      return 'backend';
    }
  }
  const existing = db
    .prepare(
      `SELECT track FROM dev_tokens
       WHERE project_id = ? AND label LIKE ? AND revoked_at IS NULL
       ORDER BY created_at DESC, id DESC LIMIT 1`
    )
    .get(projectId, `review:${actorInfo.actor}%`) as { track?: string } | undefined;
  if (existing?.track === 'frontend' || existing?.track === 'backend') {
    return existing.track;
  }
  return 'fullstack';
}
