import { createHash } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { FrozenCatalog } from './snapshot-content.js';
import type { GuestSessionPayload } from '../review-access/guest-session.js';
import type { EnrichedMemberPermissions } from '../review-access/review-actor.js';

export interface ReviewDataEtagOptions {
  lite?: boolean;
  hidePrd?: boolean;
  snapshotId?: string | null;
  catalog?: Pick<FrozenCatalog, 'pageLinks' | 'flowRules' | 'pageNotifications'>;
  scopeKey?: string;
  canEditSpec?: boolean;
  /** v2.7.14: viewer cannot see unconfirmed drafts, so draft edits must not change the ETag. */
  hideDrafts?: boolean;
}

const FINGERPRINT_SQL = `SELECT review_rev, review_drafts_rev, review_links_rev, review_flows_rev, review_notices_rev,
  (SELECT rev FROM runtime_revisions WHERE key='review_storyboard:' || projects.id) AS storyboard_rev
  FROM projects WHERE id=?`;

const cachedStmtByDb = new WeakMap<DatabaseSync, StatementSync>();

function getFingerprintStmt(db: DatabaseSync): StatementSync {
  let stmt = cachedStmtByDb.get(db);
  if (!stmt) {
    stmt = db.prepare(FINGERPRINT_SQL);
    cachedStmtByDb.set(db, stmt);
  }
  return stmt;
}

export function computeReviewDataEtag(
  db: DatabaseSync,
  projectId: string,
  options: ReviewDataEtagOptions = {}
): string {
  const snapshotId = options.snapshotId ? String(options.snapshotId) : '';
  const catalog = snapshotId ? options.catalog : undefined;
  const row = getFingerprintStmt(db).get(projectId);
  let revision = Number(row?.review_rev ?? 0);
  if (snapshotId || options.hideDrafts) revision -= Number(row?.review_drafts_rev ?? 0);
  if (snapshotId) revision -= Number(row?.storyboard_rev ?? 0);
  if (catalog?.pageLinks) revision -= Number(row?.review_links_rev ?? 0);
  if (catalog?.flowRules) revision -= Number(row?.review_flows_rev ?? 0);
  if (catalog?.pageNotifications) revision -= Number(row?.review_notices_rev ?? 0);

  const flowStamp = !snapshotId
    ? (db
        .prepare(
          `SELECT
             (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM project_flows WHERE project_id = ?) || '|' ||
             (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM requirement_flows WHERE project_id = ?) AS s`
        )
        .get(projectId, projectId) as { s?: string } | undefined)?.s ?? ''
    : '';

  const rawParts = [
    'review_rev_frozen_storyboard_v1',
    projectId,
    options.lite ? 'lite:1' : 'lite:0',
    options.hidePrd ? 'hidePrd:1' : 'hidePrd:0',
    `snap:${snapshotId}`,
    `scope:${options.scopeKey ?? ''}`,
    options.canEditSpec ? 'editSpec:1' : 'editSpec:0',
    options.hideDrafts ? 'drafts:0' : 'drafts:1',
    revision,
    `flows:${flowStamp}`
  ];

  const digest = createHash('sha1').update(rawParts.join('||')).digest('base64url');
  return `W/"${digest}"`;
}

export function matchesIfNoneMatch(
  headerValue: string | string[] | undefined,
  etag: string
): boolean {
  if (!headerValue) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  if (raw === etag) return true;
  return raw
    .split(',')
    .map(part => part.trim())
    .some(part => part === etag || part === '*');
}

export function buildReviewActorScopeKey(params: {
  actor: string;
  isWorkbench: boolean;
  memberId?: string | null;
  memberPermissions: EnrichedMemberPermissions | null;
  guestSession: GuestSessionPayload | null;
  canChangeStatus: boolean;
  canViewStatusLogs: boolean;
  canViewContracts: boolean;
  allowedRequirementIds: Set<string> | null;
}): string {
  const {
    actor,
    isWorkbench,
    memberId,
    memberPermissions,
    guestSession,
    canChangeStatus,
    canViewStatusLogs,
    canViewContracts,
    allowedRequirementIds
  } = params;

  const allowedSorted = allowedRequirementIds
    ? Array.from(allowedRequirementIds).sort().join(',')
    : '*';
  const memberPart = memberPermissions
    ? [
        memberId ?? '',
        memberPermissions.normalizedRole,
        memberPermissions.canViewPrd ? '1' : '0',
        memberPermissions.canDownloadPrd ? '1' : '0',
        memberPermissions.scopeType,
        [...memberPermissions.scopeIds].sort().join(',')
      ].join(':')
    : 'none';
  const guestPart = guestSession
    ? [
        guestSession.linkId, guestSession.label, guestSession.exp, guestSession.milestoneId,
        guestSession.watermark,
        guestSession.scopeType,
        [...guestSession.scopeIds].sort().join(',')
      ].join(':')
    : 'none';

  return [
    actor,
    isWorkbench ? 'wb:1' : 'wb:0',
    `m:${memberPart}`,
    `g:${guestPart}`,
    canChangeStatus ? 'cs:1' : 'cs:0',
    canViewStatusLogs ? 'sl:1' : 'sl:0',
    canViewContracts ? 'ct:1' : 'ct:0',
    `reqs:${allowedSorted}`
  ].join('|');
}

/**
 * Names, opaquely, whom a review-data answer was made for: every identity behind the request (a
 * member, a workbench user and a guest link can all be present), so a change to any of them changes
 * the key. Review cookies are shared by every tab; the page compares the key with the last answer to
 * notice a sign-in made elsewhere and drop the previous viewer's unsent text. Derived per project, so
 * the same person cannot be linked across projects by it.
 */
export function reviewViewerKey(params: {
  projectId: string;
  memberId?: string | null;
  workbenchUserId?: string | null;
  guestLinkId?: string | null;
}): string {
  const identity = [
    params.projectId,
    `m:${params.memberId ?? ''}`,
    `w:${params.workbenchUserId ?? ''}`,
    `g:${params.guestLinkId ?? ''}`
  ].join('\u0000');
  return createHash('sha256').update(identity).digest('hex').slice(0, 16);
}
