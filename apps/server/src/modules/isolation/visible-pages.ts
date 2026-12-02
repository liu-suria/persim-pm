import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { requestHost, requestOrigin } from '../../utils/request-origin.js';
import { isWorkbenchHost, resolveReviewSiteProject } from './host-guard.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { type Snapshot } from '../review/snapshot-content.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';

export function visibleReviewPages(db: DatabaseSync, projectId: string, snapshot: Snapshot | undefined, scope: Set<string> | null) {
  const rows = snapshot ? snapshotRows(snapshot, 'pages') : db.prepare(
    'SELECT * FROM pages WHERE project_id=? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC'
  ).all(projectId);
  return scope ? rows.filter(row => scope.has(String(row.requirement_id))) : rows;
}

export function reviewReadContext(db: DatabaseSync, request: FastifyRequest, projectId: string, requireAuth: boolean, workbenchOnly = false) {
  let snapshot = activeReviewSnapshot(db, projectId);
  let actorInfo = resolveReviewActor(db, request, projectId, snapshot?.manifest.catalog);
  const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
  const source = (request.query as { source?: string }).source;
  // The inline notifications panel on /preview/ issues a same-origin GET without a source parameter.
  const ref = request.headers.referer;
  const referringUrl = ref && URL.canParse(ref) ? new URL(ref) : null;
  const preview = source === 'live' || source === 'draft' || (source === undefined &&
    referringUrl?.origin === requestOrigin(request) && referringUrl.pathname.startsWith('/preview/'));
  if (snapshot && preview && !request.reviewSiteProjectId && !resolveReviewSiteProject(db, requestHost(request)) &&
      (workbenchOnly
        ? actorInfo.workbenchSession && !actorInfo.memberSession && !guestSession && isWorkbenchHost(db, requestHost(request))
        : actorInfo.workbenchSession || (!requireAuth && !actorInfo.memberSession && !guestSession))) {
    snapshot = undefined;
    actorInfo = resolveReviewActor(db, request, projectId);
  }
  // A project's own domain only ever serves the published snapshot: before the first release it
  // shows nothing, whoever is signed in there.
  if (!snapshot && (request.reviewSiteProjectId || resolveReviewSiteProject(db, requestHost(request)))) {
    actorInfo = { ...actorInfo, allowedRequirementIds: new Set<string>() };
  }
  return { snapshot, actorInfo, guestSession };
}
