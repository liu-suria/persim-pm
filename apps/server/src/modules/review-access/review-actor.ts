import type { DatabaseSync } from 'node:sqlite';
import { posix } from 'node:path';
import { activeMemberSession } from './review-credentials.js';
import { requestHost, requestProto } from '../../utils/request-origin.js';
import type { FastifyRequest } from 'fastify';
import { GUEST_COOKIE_NAME, verifyGuestCookie, type GuestSessionPayload } from './guest-session.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import {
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
import { loadPageEntries } from '../../utils/page-entries.js';


export interface EnrichedMemberPermissions extends RolePermissionSet {
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  scopeType: MemberScopeType;
  scopeIds: string[];
}

export interface ReviewSessions {
  memberSession: ReturnType<typeof verifyMemberCookie>;
  workbenchSession: ReturnType<typeof resolveSessionUser>;
}

/** Workbench session takes precedence over a member cookie (on review hosts workbenchSession is already null). */
export function tokenOwner({ memberSession, workbenchSession }: ReviewSessions): string | null {
  if (workbenchSession) return 'user:' + workbenchSession.user.id;
  return memberSession ? 'member:' + memberSession.memberId : null;
}

function notificationActor({ memberSession, workbenchSession }: ReviewSessions) {
  if (workbenchSession) {
    const { id, username, displayName } = workbenchSession.user;
    return { readerKey: 'user:' + id, name: username, displayName: displayName || username, memberId: null };
  }
  if (memberSession) {
    const { username, displayName, memberId } = memberSession;
    return { readerKey: 'member:' + memberId, name: username || displayName, displayName: displayName || username, memberId };
  }
  return { readerKey: null, name: 'guest', displayName: null, memberId: null };
}

export function resolveReviewActor(
  db: DatabaseSync,
  request: FastifyRequest,
  projectId: string,
  catalog?: FrozenReviewScope
): ReviewSessions & {
  memberPermissions: EnrichedMemberPermissions | null;
  notificationActor: ReturnType<typeof notificationActor>;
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
  if (workbenchSession) {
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
  // On the workbench host a signed-in workbench account takes precedence over a leftover member
  // cookie across attribution, permissions, scope, and personal ownership (on review hosts
  // workbenchSession is already null).
  const identity = notificationActor({ memberSession, workbenchSession });

  return {
    memberSession,
    memberPermissions,
    workbenchSession,
    isMemberOrWorkbench,
    canChangeStatus,
    rolePermissions,
    allowedRequirementIds,
    notificationActor: identity,
    actor: identity.name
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

/**
 * One spelling per page file: normalised, without leading/trailing slashes, lower-cased (asset
 * volumes may be case-insensitive, so `INDEX.HTML` opens the same file as `index.html`).
 */
function pageFileKey(file: string): string {
  // NFC + lower case: volumes may also treat canonically equivalent Unicode spellings as one file
  // (NFC, not NFKC: `①.html` and `1.html` are different files).
  return posix.normalize(String(file ?? '').trim().normalize('NFC')).replace(/^\/+|\/+$/g, '').toLowerCase();
}

/** Whether an asset path (relative to the project folder) lands in the per-page `pages/` folder. */
export function isPageFolderPath(path: string): boolean {
  return pageFileKey(String(path ?? '').split('/')[0] ?? '') === 'pages';
}

/** The page's main entry file (defaults to index.html). */
function pageEntryFile(db: DatabaseSync, projectId: string, pageId: string): string {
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

/** The bytes a finalized version froze at a page-folder path (milestone_asset_files), if any. */
function frozenPageFile(db: DatabaseSync, milestoneId: string, pageId: string, file: string): Buffer | undefined {
  const row = db
    .prepare(
      `SELECT b.bytes FROM milestone_asset_files f JOIN milestone_asset_blobs b ON b.hash = f.hash
       WHERE f.milestone_id = ? AND f.path = ?`
    )
    .get(milestoneId, 'pages/' + pageId + '/' + file) as { bytes: Uint8Array } | undefined;
  return row ? Buffer.from(row.bytes) : undefined;
}

/**
 * The entry file a finalized version froze: the one its frozen file list records (milestone_page_packages), else
 * its summary's entryFile. Only a version that recorded neither falls back to the page's current entry.
 */
function frozenEntryFile(db: DatabaseSync, milestoneId: string, pageId: string): string {
  const row = db
    .prepare(
      `SELECT k.entry_file AS frozen, CASE WHEN json_valid(m.summary_json) THEN json_extract(m.summary_json, '$.entryFile') END AS summary,
              p.entry_file AS current
       FROM milestones m LEFT JOIN milestone_page_packages k ON k.milestone_id = m.id LEFT JOIN pages p ON p.id = m.entity_id
       WHERE m.id = ? AND m.entity_id = ?`
    )
    .get(milestoneId, pageId) as { frozen?: string | null; summary?: unknown; current?: string | null } | undefined;
  const pick = [row?.frozen, typeof row?.summary === 'string' ? row.summary : null, row?.current]
    .map(v => String(v ?? '').trim().replace(/^\/+/, ''))
    .find(Boolean);
  return pick || 'index.html';
}

/**
 * Whether `file` is the main document of the finalized version `milestoneId`, decided only from what that
 * version froze (never the page's current entry or the disk, which may have moved on): its frozen entry file,
 * and, for index.html beside a custom entry, its frozen entries.json and frozen index.html. index.html is then
 * the old saver's mirror of the entry (the main document) unless the frozen manifest lists it as a screen of
 * its own or its frozen bytes are neither the version's main content nor the frozen entry file.
 */
export function isFrozenMainEntryFile(db: DatabaseSync, milestoneId: string, pageId: string, file: string): boolean {
  const key = pageFileKey(file);
  const entry = frozenEntryFile(db, milestoneId, pageId);
  if (key === pageFileKey(entry)) return true;
  if (key !== 'index.html') return false;
  const manifest = frozenPageFile(db, milestoneId, pageId, 'entries.json');
  if (manifest) {
    let items: unknown = [];
    try {
      items = JSON.parse(manifest.toString('utf8'));
    } catch {
      items = [];
    }
    const listed = Array.isArray(items) && items.some(item => {
      const listedFile = (item as { file?: unknown } | null)?.file;
      return typeof listedFile === 'string' && pageFileKey(listedFile) === 'index.html' && (item as { mirrorsMain?: unknown }).mirrorsMain !== true;
    });
    if (listed) return false;
  }
  const index = frozenPageFile(db, milestoneId, pageId, 'index.html');
  if (!index) return true;
  const content = db.prepare('SELECT content FROM milestones WHERE id = ?').get(milestoneId) as { content?: string | null } | undefined;
  if (index.equals(Buffer.from(String(content?.content ?? ''), 'utf8'))) return true;
  const entryBytes = frozenPageFile(db, milestoneId, pageId, entry);
  return Boolean(entryBytes && index.equals(entryBytes));
}

/** The latest finalized version of a page, if any. */
function latestPageMilestoneId(db: DatabaseSync, projectId: string, pageId: string): string | undefined {
  const row = db
    .prepare(
      `SELECT id FROM milestones WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
       ORDER BY version DESC LIMIT 1`
    )
    .get(projectId, pageId) as { id: string } | undefined;
  return row?.id;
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
  // The main document is refused by the disk's rule (the next draft lives there) and by the latest version's
  // frozen rule (what that version served as its main document is served from the milestone).
  const latest = latestPageMilestoneId(db, projectId, pageId);
  return (
    Boolean(latest) &&
    !isMainEntryFile(db, assetsRootDir, projectId, pageId, fileInPage) &&
    !isFrozenMainEntryFile(db, latest!, pageId, fileInPage)
  );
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
  if (actorInfo.memberSession && !actorInfo.workbenchSession) {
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
       WHERE project_id = ? AND review_owner = ? AND review_token_kind = 'requirement' AND revoked_at IS NULL
       ORDER BY created_at DESC, id DESC LIMIT 1`
    )
    .get(projectId, tokenOwner(actorInfo)) as { track?: string } | undefined;
  if (existing?.track === 'frontend' || existing?.track === 'backend') {
    return existing.track;
  }
  return 'fullstack';
}
