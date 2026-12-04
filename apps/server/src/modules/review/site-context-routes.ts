import type { FastifyInstance } from 'fastify';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import { normalizeScopeType, parseScopeIdsJson, resolveProjectRolePermissions } from '../project-config/permissions.js';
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
      const workbenchSession =
        !hostMatched
          ? resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])
          : null;
      const member = verifyMemberCookie(
        request.cookies?.[MEMBER_COOKIE_NAME],
        matchedProject.id
      );
      const memberRow = member
        ? (app.db
            .prepare(
              'SELECT role, enabled, can_view_prd, can_download_prd, scope_type, scope_ids_json FROM project_members WHERE id = ? AND project_id = ?'
            )
            .get(member.memberId, matchedProject.id) as
            | {
                role: string;
                enabled: number;
                can_view_prd: number;
                can_download_prd: number;
                scope_type?: string | null;
                scope_ids_json?: string | null;
              }
            | undefined)
        : undefined;
      const activeMember = !memberRow || !memberRow.enabled ? null : member;
      const activeRolePerms = workbenchSession
        ? resolveProjectRolePermissions(app.db, matchedProject.id, 'admin')
        : activeMember
          ? resolveProjectRolePermissions(
              app.db,
              matchedProject.id,
              memberRow?.role ?? activeMember.role
            )
          : null;
      const activeScopeType = activeMember
        ? normalizeScopeType(memberRow?.scope_type ?? activeMember.scopeType)
        : 'project';
      const activeScopeIds = activeMember
        ? memberRow?.scope_ids_json
          ? parseScopeIdsJson(memberRow.scope_ids_json)
          : activeMember.scopeIds
        : [];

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
        viewer: reviewViewerKeyFor(app.db, request, matchedProject.id),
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
        member: workbenchSession && activeRolePerms
          ? {
              id: workbenchSession.user.id,
              username: workbenchSession.user.username,
              displayName: workbenchSession.user.displayName || workbenchSession.user.username,
              role: 'admin',
              canViewPrd: true,
              canDownloadPrd: true,
              canViewStatus: activeRolePerms.canViewStatus,
              canViewStatusLogs: activeRolePerms.canViewStatusLogs,
              canChangeStatus: activeRolePerms.canChangeStatus,
              canEditSpec: true,
              allowedReviewStatuses: activeRolePerms.allowedReviewStatuses,
              allowedVersionStatuses: activeRolePerms.allowedVersionStatuses,
              canUseDevPrompt: activeRolePerms.canUseDevPrompt,
              promptMode: activeRolePerms.promptMode,
              canViewContracts: activeRolePerms.canViewContracts,
              canViewDevIssues: activeRolePerms.canViewDevIssues,
              scopeType: 'project' as const,
              scopeIds: []
            }
          : activeMember && activeRolePerms
            ? {
                id: activeMember.memberId,
                username: activeMember.username,
                displayName: activeMember.displayName,
                role: activeRolePerms.normalizedRole,
                canViewPrd: memberRow ? Boolean(memberRow.can_view_prd) : Boolean(activeMember.canViewPrd),
                canDownloadPrd: memberRow
                  ? Boolean(memberRow.can_download_prd)
                  : Boolean(activeMember.canDownloadPrd),
                canViewStatus: activeRolePerms.canViewStatus,
                canViewStatusLogs: activeRolePerms.canViewStatusLogs,
                canChangeStatus: activeRolePerms.canChangeStatus,
                canEditSpec: Boolean(activeRolePerms.canEditSpec),
                allowedReviewStatuses: activeRolePerms.allowedReviewStatuses,
                allowedVersionStatuses: activeRolePerms.allowedVersionStatuses,
                canUseDevPrompt: activeRolePerms.canUseDevPrompt,
                promptMode: activeRolePerms.promptMode,
                canViewContracts: activeRolePerms.canViewContracts,
                canViewDevIssues: activeRolePerms.canViewDevIssues,
                scopeType: activeScopeType,
                scopeIds: activeScopeIds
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
