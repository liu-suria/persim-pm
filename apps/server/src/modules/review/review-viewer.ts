import { sha256 } from '../../utils/ids.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { routedPath } from '../isolation/route-policy.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import { memberForOwnRevocation } from '../review-access/review-credentials.js';
import { resolveActiveProject } from '../../utils/primitives.js';

/**
 * Names, opaquely, whom a review answer was made for: every identity behind the request (a member,
 * a workbench user and a guest link can all be present), so a change to any of them changes the key.
 * Review cookies are shared by every tab; the page compares the key with the one it is bound to, to
 * notice a sign-in made elsewhere. Derived per project, so the same person cannot be linked across
 * projects by it.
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
  return sha256(identity).slice(0, 16);
}

/**
 * The viewer the comment routes authorize: an enabled, unrevoked member and a workbench session
 * (dropped on review hosts) as resolveReviewActor finds them, and a guest link only when neither is
 * there (resolveReviewTargetActor's isGuest). A guest link opened by a signed-in member therefore
 * does not change who that member is.
 */
export function reviewViewerKeyFor(db: DatabaseSync, request: FastifyRequest, projectId: string, forOwnRevocation = false): string {
  const actor = resolveReviewActor(db, request, projectId);
  const cookies = forOwnRevocation ? request.server.parseCookie(request.headers.cookie ?? '') : request.cookies;
  const member = actor.memberSession ?? (forOwnRevocation ? memberForOwnRevocation(db, cookies?.[MEMBER_COOKIE_NAME], projectId) : null);
  const guest = (member || actor.workbenchSession) ? null : verifyGuestCookie(cookies?.[GUEST_COOKIE_NAME], projectId);
  return reviewViewerKey({
    projectId,
    memberId: member?.memberId ?? null,
    workbenchUserId: actor.workbenchSession?.user.id ?? null,
    guestLinkId: guest?.linkId ?? null
  });
}

const REVIEW_SESSION_PATH = /^\/api\/projects\/([^/]+)\/(?:review-data|annotations(?:\/[^/]+(?:\/comments)?)?)$/;
const VIEWER_CHANGED = 'VIEWER_CHANGED';

export function acceptsReviewViewer(request: FastifyRequest, reply: FastifyReply, viewer: string | null): boolean {
  if (viewer) reply.header('X-Review-Viewer', viewer);
  const expected = request.headers['x-expected-viewer'];
  if (!['GET', 'HEAD'].includes(request.method) && typeof expected === 'string' && expected && expected !== viewer) {
    reply.code(409).send({ error: '登录身份已变化，内容未提交，请刷新页面后重试。', code: VIEWER_CHANGED });
    return false;
  }
  return true;
}

/** Review reads name their viewer. Every project write carrying the page's viewer must still match it. */
export function registerReviewViewerGuard(app: FastifyInstance) {
  app.addHook('preHandler', async (request, reply) => {
    const path = routedPath(request);
    const checkWrite = !!request.headers['x-expected-viewer'] && !['GET', 'HEAD'].includes(request.method);
    // These two handlers validate the original credentials even in the trash. They check the viewer there.
    if (checkWrite && /^\/api\/projects\/[^/]+\/(?:review-dev-token\/revoke|review-logout)$/.test(path)) return;
    const match = (checkWrite ? /^\/api\/projects\/([^/]+)(?:\/|$)/ : REVIEW_SESSION_PATH).exec(path);
    const logout = checkWrite && path === '/api/auth/logout';
    if (!match && !logout) return;
    const ref = match ? decodeURIComponent(match[1]) : request.headers['x-review-project'];
    const project = typeof ref === 'string' ? resolveActiveProject(app.db, ref) : null;
    if (!acceptsReviewViewer(request, reply, project && reviewViewerKeyFor(app.db, request, project.id))) return reply;
  });
}
