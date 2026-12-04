import type { FastifyInstance } from 'fastify';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import { GUEST_COOKIE_NAME } from '../review-access/guest-session.js';
import { activeGuestSession, activeMemberSession, initReviewCredentials } from '../review-access/review-credentials.js';

/**
 * Review-site identities (project members and guest links): drops revoked or stale cookies
 * before any route runs and keeps member-only standards out of review responses. Registered
 * right after the workbench session lifecycle; the sign-in routes are in member-session-routes.
 */
export function registerReviewSessionLifecycle(app: FastifyInstance): void {
  initReviewCredentials(app.db);
  app.addHook('onRequest', async request => {
    const cookies = request.cookies;
    if (cookies[MEMBER_COOKIE_NAME] && !activeMemberSession(app.db, cookies[MEMBER_COOKIE_NAME])) delete cookies[MEMBER_COOKIE_NAME];
    if (cookies[GUEST_COOKIE_NAME] && !activeGuestSession(app.db, cookies[GUEST_COOKIE_NAME])) delete cookies[GUEST_COOKIE_NAME];
    // On a review host a signed-in member is who the browser is; a guest link it also holds does not
    // narrow or relabel what that member sees (owner decision 2026-12-04).
    if (request.reviewSiteProjectId && cookies[GUEST_COOKIE_NAME] &&
      activeMemberSession(app.db, cookies[MEMBER_COOKIE_NAME], request.reviewSiteProjectId)) delete cookies[GUEST_COOKIE_NAME];
  });
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (request.routeOptions.url !== '/api/projects/:id/effective-standards' ||
      (!request.reviewSiteProjectId && !request.cookies[MEMBER_COOKIE_NAME])) return payload;
    const data = payload as { standards?: Array<{ dimension: string }> } | null;
    return Array.isArray(data?.standards) ? { ...data, standards: data.standards.filter(s => s.dimension !== 'workflow_ai') } : payload;
  });

}
