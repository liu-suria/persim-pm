import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { routedPath } from '../isolation/route-policy.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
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
  return createHash('sha256').update(identity).digest('hex').slice(0, 16);
}

/**
 * The viewer the comment routes authorize: an enabled, unrevoked member and a workbench session
 * (dropped on review hosts) as resolveReviewActor finds them, and a guest link only when neither is
 * there (resolveReviewTargetActor's isGuest). A guest link opened by a signed-in member therefore
 * does not change who that member is.
 */
export function reviewViewerKeyFor(db: DatabaseSync, request: FastifyRequest, projectId: string): string {
  const actor = resolveReviewActor(db, request, projectId);
  const guest = actor.isMemberOrWorkbench ? null : verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
  return reviewViewerKey({
    projectId,
    memberId: actor.memberSession?.memberId ?? null,
    workbenchUserId: actor.workbenchSession?.user.id ?? null,
    guestLinkId: guest?.linkId ?? null
  });
}

const REVIEW_SESSION_PATH = /^\/api\/projects\/([^/]+)\/(?:review-data|annotations(?:\/[^/]+(?:\/comments)?)?)$/;
const VIEWER_CHANGED = 'VIEWER_CHANGED';

/**
 * ADR-024. Every review-data and review-annotation answer names its viewer (`X-Review-Viewer`), and a
 * write the page made for one viewer (`X-Expected-Viewer`) is refused when the cookies now belong to
 * another, so text typed by one reviewer is never stored under the next one's name. A write without
 * the header (workbench callers, older pages) is judged by the route's own authorization alone.
 */
export function registerReviewViewerGuard(app: FastifyInstance) {
  app.addHook('preHandler', async (request, reply) => {
    const match = REVIEW_SESSION_PATH.exec(routedPath(request));
    if (!match) return;
    let ref: string;
    try { ref = decodeURIComponent(match[1]); } catch { return; }
    const project = resolveActiveProject(app.db, ref);
    if (!project) return;
    const viewer = reviewViewerKeyFor(app.db, request, String(project.id));
    reply.header('X-Review-Viewer', viewer);
    if (request.method === 'GET' || request.method === 'HEAD') return;
    const expected = request.headers['x-expected-viewer'];
    if (typeof expected === 'string' && expected && expected !== viewer) {
      return reply.code(409).send({ error: '登录身份已变化，内容未提交，请刷新页面后重试。', code: VIEWER_CHANGED });
    }
  });
}
