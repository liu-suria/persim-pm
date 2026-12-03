import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { extractBearerToken } from '../review-access/dev-auth.js';
import { resolveDevToken } from '../review-access/token-access.js';
import { checkDevCredentialProject, activeReviewProject, activeGuestSession, activeMemberSession } from '../review-access/review-credentials.js';
import { SESSION_COOKIE_NAME, resolveSessionUser } from '../auth/workbench-session.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import { GUEST_COOKIE_NAME } from '../review-access/guest-session.js';
import {
  assertWorkbenchProjectAccess,
  filterPayloadByScope,
  getWorkbenchProjectScope,
  isGlobalGuardMutation,
  PROJECT_COLLECTION_ROUTES,
  projectIdForPath,
  projectIdsForRequestRefs,
  SCOPED_LIST_ROUTES
} from '../auth/project-scope.js';
import { isGuardedPath, matchRoutePolicy, routedPath, type RoutePolicyMatch } from './route-policy.js';
import { resolveAnyProject } from '../../utils/primitives.js';
import { isConfigAdmin } from '@persim/shared';

function readDevToken(request: FastifyRequest): string {
  const authHeader = String(request.headers.authorization ?? '').trim();
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() ?? '';
  if (bearer) return bearer;
  const qIdx = request.url.indexOf('?');
  if (qIdx < 0) return '';
  return (new URLSearchParams(request.url.slice(qIdx + 1)).get('token') ?? '').trim();
}

/** Resolves the project a policy match refers to (id/slug param or page id). */
function resolvePolicyProjectId(db: DatabaseSync, hit: RoutePolicyMatch): string | null {
  if (!hit.ref) return null;
  if (hit.policy.projectFrom === 'page') {
    const row = db.prepare('SELECT project_id FROM pages WHERE id = ?').get(hit.ref) as
      | { project_id: string }
      | undefined;
    return row?.project_id ?? null;
  }
  const row = (
    hit.policy.id === 'project-assets'
      ? db.prepare('SELECT id FROM projects WHERE slug = ?').get(hit.ref)
      : resolveAnyProject(db, hit.ref)
  ) as { id: string } | undefined;
  return row?.id ?? null;
}

function hasValidGuest(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  return Boolean(activeGuestSession(db, request.cookies?.[GUEST_COOKIE_NAME], projectId));
}

function hasValidMember(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  return Boolean(activeMemberSession(db, request.cookies?.[MEMBER_COOKIE_NAME], projectId));
}

function hasValidDevToken(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  const raw = readDevToken(request);
  if (!raw) return false;
  return activeReviewProject(db, projectId) && resolveDevToken(db, raw)?.projectId === projectId;
}

export function registerRequestAuthorization(app: FastifyInstance): void {
  const authorize = async (request: FastifyRequest, reply: FastifyReply) => {
    request.workbenchUser = undefined;
    request.workbenchRole = undefined;
    request.workbenchProjectScope = undefined;
    const pathOnly = routedPath(request);
    if (!isGuardedPath(pathOnly)) {
      // Non-API routes (/guest/*, /favicon.svg, static SPA) are exempt
      return;
    }
    const hit = matchRoutePolicy(request.method, pathOnly);
    const principal = hit?.policy.auth ?? 'workbench';
    if (['dev-api', 'dev-mcp', 'product-mcp', 'proto-sync'].includes(hit?.policy.id ?? '')) {
      const bearer = extractBearerToken(request);
      if (bearer && !checkDevCredentialProject(app.db, bearer)) {
        return reply.code(401).send({ error: '项目或凭据授权已变更' });
      }
    }
    if (principal === 'public') {
      return;
    }

    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
    if (resolved) {
      const roles = hit?.policy.workbenchRoles;
      if (roles && !roles.includes(resolved.user.role)) {
        return reply.code(403).send({
          error: roles.length === 2 && roles.includes('pm')
            ? '仅管理员或产品经理可以执行此操作' : '当前工作台账号角色无权执行此操作'
        });
      }
      request.workbenchRole = resolved.user.role;
      request.workbenchUser = {
        id: resolved.user.id,
        username: resolved.user.username,
        displayName: resolved.user.displayName,
        role: resolved.user.role
      };
      // v2.7.10 per-project workbench access (null = unrestricted).
      const scope = getWorkbenchProjectScope(app.db, resolved.user);
      request.workbenchProjectScope = scope ?? undefined;
      if (scope) {
        if (pathOnly === '/api/projects' && request.method === 'POST') {
          return reply.code(403).send({ error: '当前账号仅能访问指定项目，无法新建项目' });
        }
        const pid = hit?.policy.projectFrom === 'page' && request.reviewSiteProjectId
          ? request.reviewSiteProjectId : projectIdForPath(app.db, pathOnly);
        if (pid && !PROJECT_COLLECTION_ROUTES.has(request.routeOptions.url ?? '')) assertWorkbenchProjectAccess(scope, pid);
      }
      return;
    }

    if (hit && principal !== 'workbench') {
      const projectId = hit.policy.projectFrom === 'page' && request.reviewSiteProjectId
        ? request.reviewSiteProjectId : resolvePolicyProjectId(app.db, hit);
      if (projectId) {
        if (principal === 'guestOrMember' && hasValidGuest(app.db, request, projectId)) return;
        if (hasValidMember(app.db, request, projectId)) return;
        if (principal === 'memberOrDevToken' && hasValidDevToken(app.db, request, projectId)) return;
      }
    }

    return reply.code(401).send({ error: '请先登录' });
  };
  app.addHook('onRequest', authorize);

  // Validate all parsed project references before dispatch, including requests without a project in their URL.
  app.addHook('preHandler', async (request, reply) => {
    const pathOnly = routedPath(request);
    if (!['GET', 'HEAD'].includes(request.method)) {
      await authorize(request, reply);
      if (reply.sent) return;
    }
    const policyId = matchRoutePolicy(request.method, pathOnly)?.policy.id;
    const globalStandards = policyId === 'workbench-standards-write' || policyId === 'global-template-write';
    // v2.7.12: global guards apply to every project → workbench admins / PMs only
    // (same bar as status configs and dictionaries), and never project-scoped accounts.
    const scope = request.workbenchProjectScope;
    const role = request.workbenchRole;
    if (
      (scope || (role && !isConfigAdmin(role))) &&
      (globalStandards || isGlobalGuardMutation(app.db, request.method, pathOnly, request.body))
    ) {
      return reply.code(403).send({ error: globalStandards ? '工作台通用规范需要全局管理员或产品经理权限' : '全局守卫仅管理员或产品经理可以修改，请改为项目级守卫或联系管理员' });
    }
    if (!scope) return;
    const pids = projectIdsForRequestRefs(app.db, request.query, request.body);
    for (const pid of pids) assertWorkbenchProjectAccess(scope, pid);
    if (policyId === 'global-knowledge-write') {
      return reply.code(403).send({ error: '此操作需要全局项目权限' });
    }
    if (policyId === 'knowledge-rule-write') {
      const body = (request.body ?? {}) as { projectId?: string; scope?: string };
      const pid = request.routeOptions.url === '/api/knowledge/rules'
        ? (typeof body.projectId === 'string' ? body.projectId.trim() : null)
        : projectIdForPath(app.db, pathOnly);
      const ruleId = (request.params as { id?: string }).id;
      const global = ruleId && app.db.prepare("SELECT 1 FROM knowledge_rules WHERE id=? AND scope='global'").get(ruleId);
      if (!pid || !scope.has(pid) || body.scope === 'global' || global) return reply.code(403).send({ error: '仅能修改授权项目的知识规则' });
    }
  });

  // Cross-project lists: drop items from projects outside a scoped user's assignments.
  app.addHook('onSend', async (request, reply, payload) => {
    const scope = request.workbenchProjectScope;
    if (!scope || request.method !== 'GET' || typeof payload !== 'string') return payload;
    const pathOnly = routedPath(request);
    if (!SCOPED_LIST_ROUTES.has(pathOnly) || !String(reply.getHeader('content-type') ?? '').includes('json')) {
      return payload;
    }
    try {
      return JSON.stringify(filterPayloadByScope(JSON.parse(payload), scope));
    } catch {
      return payload;
    }
  });
}
