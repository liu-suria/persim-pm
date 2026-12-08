import type { FastifyInstance } from 'fastify';
import { PRODUCT_EDITORS, type WorkbenchUserRole } from '@persim/shared';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { resolveReviewActor, type EnrichedMemberPermissions } from '../review-access/review-actor.js';
import { resolveSystemSettings } from '../system/site-settings.js';
import { requestHost } from '../../utils/request-origin.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { reviewViewerKeyFor } from './review-viewer.js';

interface SiteContextProjectRow {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brand_color: string;
  logo_url: string | null;
  public_domain: string | null;
}

/** The permissions the review page shows, exactly as resolveReviewActor enforces them. */
function displayedPermissions(perms: EnrichedMemberPermissions) {
  return {
    role: perms.normalizedRole,
    canViewPrd: perms.canViewPrd,
    canDownloadPrd: perms.canDownloadPrd,
    canViewStatus: perms.canViewStatus,
    canViewStatusLogs: perms.canViewStatusLogs,
    canChangeStatus: perms.canChangeStatus,
    allowedReviewStatuses: perms.allowedReviewStatuses,
    allowedVersionStatuses: perms.allowedVersionStatuses,
    canUseDevPrompt: perms.canUseDevPrompt,
    promptMode: perms.promptMode,
    canViewContracts: perms.canViewContracts,
    canViewDevIssues: perms.canViewDevIssues,
    scopeType: perms.scopeType,
    scopeIds: perms.scopeIds
  };
}

/**
 * Which site this request is on (workbench or a project's formal review site) and who is
 * looking: the review site's entry point, exempt from workbench auth.
 */
export function registerSiteContextRoutes(app: FastifyInstance): void {
  app.get<{
    Querystring: { mode?: string; projectId?: string; project?: string; guest?: string };
  }>('/api/site-context', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    // v2.7.14: accept the workbench-style ?project=<id or slug> next to the legacy ?projectId=.
    const requestedProject = (request.query.projectId || request.query.project || '').trim();
    const hostHeader = requestHost(request);
    const hostMatched = resolveReviewSiteProject(app.db, hostHeader);

    let matchedProject: SiteContextProjectRow | undefined;

    if (hostMatched) {
      matchedProject = app.db
        .prepare(
          `SELECT id, slug, name, company, summary, brand_color, logo_url, public_domain
           FROM projects WHERE id = ? AND deleted_at IS NULL`
        )
        .get(hostMatched.id) as unknown as SiteContextProjectRow | undefined;
    } else if (request.query.mode === 'formal-review' && requestedProject) {
      const pid = requestedProject;
      matchedProject = resolveActiveProject(app.db, pid) ?? undefined;
    }

    if (!matchedProject && requestedProject && request.query.mode === 'formal-review') return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    if (matchedProject) {
      const isGuestQuery = request.query.guest === '1' || request.query.guest === 'true';
      // Workbench session is ONLY honoured on the workbench host (e.g. pm.example.com/preview/:slug),
      // NEVER on project-dedicated public domains (e.g. demo.example.com) which strictly use member/guest auth.
      // There it wins even with ?guest=1, as it does for every route the page calls (resolveReviewActor,
      // ADR-024), so the page shows the identity its actions are signed and read with.
      // Who is looking and what they may do come from resolveReviewActor, the same resolution every
      // review route enforces, so the page never shows an identity or a permission the server would not
      // apply. (The workbench session only counts off a project's own domain; a disabled member is none.)
      const actor = resolveReviewActor(app.db, request, matchedProject.id);
      const workbenchSession = actor.workbenchSession;
      const activeMember = actor.memberSession;
      const perms = actor.memberPermissions;

      // Only activate guest session when URL explicitly carries ?guest=1 and neither workbench nor member session is active.
      // If a user visits the root formal review site (e.g. https://demo.example.com/) without ?guest=1,
      // clear any leftover suria_v2_guest cookie so they can log in with a member role!
      const guest =
        isGuestQuery && !workbenchSession && !activeMember
          ? verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], matchedProject.id)
          : null;
      if (!isGuestQuery && request.cookies?.[GUEST_COOKIE_NAME]) {
        reply.clearCookie(GUEST_COOKIE_NAME, { path: '/' });
      }

      const resolvedAuthType = workbenchSession
        ? ('workbench' as const)
        : activeMember
          ? ('member' as const)
          : guest
            ? ('guest' as const)
            : null;

      if (app.authRequired && !hostMatched) {
        if (!workbenchSession && !activeMember && !guest) {
          return reply.code(401).send(isGuestQuery
            ? { error: '访客链接已失效，请重新打开分享链接' }
            : { error: '请先登录', code: 'WORKBENCH_LOGIN_REQUIRED' });
        }
        const scope = workbenchSession && getWorkbenchProjectScope(app.db, workbenchSession.user);
        if (scope && !scope.has(matchedProject.id)) return reply.code(403).send({ error: '未授权的项目' });
      }
      return {
        mode: 'formal-review' as const,
        // ADR-024: whom the comment routes would authorize now; the page binds its session to it.
        viewer: reviewViewerKeyFor(app.db, request, matchedProject.id, actor),
        project: {
          id: matchedProject.id,
          slug: matchedProject.slug,
          name: matchedProject.name,
          company: resolvedAuthType || !app.authRequired ? matchedProject.company : '',
          description: resolvedAuthType || !app.authRequired ? matchedProject.summary : '',
          brandColor: matchedProject.brand_color,
          brandLogoUrl: matchedProject.logo_url,
          publicDomain: resolvedAuthType || !app.authRequired ? matchedProject.public_domain : null
        },
        authenticated: Boolean(workbenchSession || activeMember || guest),
        // True on a project's own domain, where only member and guest sign-in exist.
        hostPinned: Boolean(hostMatched),
        authType: resolvedAuthType,
        // The flow board is saved through workbench routes open to product editors only; the review site
        // shows its edit controls to exactly those people (and on a local workbench without sign-in).
        canEditBoard: workbenchSession
          ? PRODUCT_EDITORS.includes(workbenchSession.user.role as WorkbenchUserRole)
          : !app.authRequired && !activeMember && !guest,
        member: workbenchSession && perms
          ? {
              id: workbenchSession.user.id,
              username: workbenchSession.user.username,
              displayName: workbenchSession.user.displayName || workbenchSession.user.username,
              ...displayedPermissions(perms),
              canEditSpec: true
            }
          : activeMember && perms
            ? {
                id: activeMember.memberId,
                username: activeMember.username,
                displayName: activeMember.displayName,
                ...displayedPermissions(perms),
                canEditSpec: Boolean(perms.canEditSpec)
              }
            : null,
        guest: guest
          ? {
              linkId: guest.linkId,
              watermark: guest.watermark,
              allowPrdDownload: false,
              scopeType: guest.scopeType,
              scopeId: guest.scopeIds[0] ?? null
            }
          : null
      };
    }

    const settings = resolveSystemSettings(app.db, request);
    return {
      mode: 'workbench' as const,
      ...settings
    };
  });
}
