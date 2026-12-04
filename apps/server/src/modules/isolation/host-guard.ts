import { getRawSystemSetting } from '../../utils/system-settings.js';
import { DEFAULT_SITE_SETTINGS } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRevisionCache } from '../../db/revisions.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { requestHost, requestOrigin } from '../../utils/request-origin.js';
import { isGuardedPath, matchRoutePolicy, routedPath } from './route-policy.js';
import { envSetting } from '../../config/env.js';
import { GUEST_COOKIE_NAME } from '../review-access/guest-session.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';

export interface ReviewSiteProject {
  id: string;
  slug: string;
  name: string;
  public_domain: string;
  status: 'active' | 'archived';
}

export function normalizeHostname(raw: string | string[] | undefined | null): string | null {
  if (!raw) return null;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(first ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  if (!trimmed) return null;

  try {
    const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`http://${trimmed}`);
    return parsed.hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    const bare = trimmed.replace(/^https?:\/\//i, '').split('/')[0]?.split(':')[0]?.trim();
    return bare?.replace(/\.$/, '') || null;
  }
}


function configuredWorkbenchUrl(db: DatabaseSync) {
  return getRawSystemSetting(db, 'workbenchUrl')?.trim() ||
    getRawSystemSetting(db, 'workbench_url')?.trim() || envSetting('publicUrl');
}

export function workbenchOrigin(db: DatabaseSync, request: FastifyRequest): string {
  return new URL(String(configuredWorkbenchUrl(db) || requestOrigin(request))).origin;
}

export function isWorkbenchHost(db: DatabaseSync, host: string) {
  const configured = configuredWorkbenchUrl(db);
  const hostname = normalizeHostname(host);
  if (configured) return hostname !== null && hostname === normalizeHostname(String(configured));
  return hostname === normalizeHostname(DEFAULT_SITE_SETTINGS.workbenchUrl) || hostname === 'localhost' ||
    hostname === '127.0.0.1' || hostname === '[::1]';
}

export function rejectNonWorkbenchHost(db: DatabaseSync, request: FastifyRequest, reply: FastifyReply): boolean {
  if (request.reviewSiteProjectId) {
    reply.code(404).header('Cache-Control', 'no-store').send({ error: 'Not Found' });
    return true;
  }
  if (!isWorkbenchHost(db, requestHost(request))) {
    reply.code(403).header('Cache-Control', 'no-store').send({ error: 'origin_denied' });
    return true;
  }
  return false;
}

// A provisioner may probe only health, site-context and its challenge until the proxy has passed
// verification. The challenge is a one-time secret held in this process only, so a domain that
// echoes it back is served by this very instance, not a copy restored from the same backup.
const pendingDomains = new WeakMap<DatabaseSync, { host: string; projectId: string; challenge?: string }>();
export function setPendingReviewDomain(db: DatabaseSync, binding?: { host: string; projectId: string; challenge?: string }) {
  if (binding) pendingDomains.set(db, binding);
  else pendingDomains.delete(db);
}
/** The challenge of the binding pending for `host`, if any. */
export function pendingDomainChallenge(db: DatabaseSync, host: string): string | null {
  const binding = pendingDomains.get(db);
  return binding && binding.host === normalizeHostname(host) ? binding.challenge ?? null : null;
}
function pendingProject(db: DatabaseSync, host: string) {
  const binding = pendingDomains.get(db);
  if (binding?.host !== host) return null;
  return db.prepare("SELECT id,slug,name,public_domain,status FROM projects WHERE id=? AND deleted_at IS NULL AND status='active'")
    .get(binding.projectId) as unknown as ReviewSiteProject | undefined;
}

const hostMapCache = createRevisionCache<Map<string, ReviewSiteProject>>('projects_host');

function loadHostMap(db: DatabaseSync): Map<string, ReviewSiteProject> {
  return hostMapCache.get(db, 'all', () => {
    const rows = db
      .prepare(
        `SELECT id, slug, name, public_domain, status
         FROM projects
         WHERE deleted_at IS NULL AND public_domain IS NOT NULL AND TRIM(public_domain) != ''
         -- rowid keeps the pre-2.18 winner when legacy rows share a domain; active rows still come first.
         ORDER BY (status = 'active') DESC, rowid`
      )
      .all() as unknown as ReviewSiteProject[];
    const map = new Map<string, ReviewSiteProject>();
    for (const row of rows) {
      const domainHost = normalizeHostname(row.public_domain);
      if (domainHost && !map.has(domainHost)) map.set(domainHost, row);
    }
    return map;
  });
}

/**
 * O(1) host → review-site project lookup. The map is rebuilt only when a trigger bumps the
 * `projects_host` revision (insert/delete or a slug/name/domain/status/deleted_at change).
 */
export function resolveReviewSiteProject(
  db: DatabaseSync,
  hostHeader: string | string[] | undefined | null
): ReviewSiteProject | null {
  const reqHost = normalizeHostname(hostHeader);
  if (!reqHost) return null;
  // The workbench's own host is never a review site, whatever a (possibly archived, legacy) project
  // row says: otherwise one stale public_domain would lock everyone out of the workbench.
  if (isWorkbenchHost(db, reqHost)) return null;
  return loadHostMap(db).get(reqHost) ?? pendingProject(db, reqHost) ?? null;
}

/**
 * Whether a request may reach the server on a Formal Review Site host. API, MCP and asset
 * paths must match a review-enabled entry of ROUTE_POLICIES (and target the host's own
 * project); everything else is the static SPA.
 */
function isAllowedOnReviewSite(
  pathOnly: string,
  matched: ReviewSiteProject,
  method = 'GET',
  resolvePageProjectId?: (pageId: string) => string | null
): boolean {
  if (matched.status === 'archived' && pathOnly.startsWith('/guest/')) return false;
  if (!isGuardedPath(pathOnly)) {
    // Static frontend assets & SPA routes
    return true;
  }
  const hit = matchRoutePolicy(method, pathOnly);
  if (!hit || !hit.policy.review) return false;
  if (hit.policy.review === 'any' || !hit.policy.projectFrom) return true;
  if (!hit.ref) return false;
  if (hit.policy.projectFrom === 'page') {
    return resolvePageProjectId ? resolvePageProjectId(hit.ref) === matched.id : false;
  }
  return hit.ref === matched.id || hit.ref === matched.slug;
}

/** Review-page writes that act on the signed-in person's own tokens, push channel or read marks. */
const PERSONAL_REVIEW_WRITE = /^\/api\/projects\/[^/]+\/(review-dev-token\/revoke|review-agent-token\/rotate|review-dev-prompt|review-push-channel(\/test)?|review-notifications\/(read-all|[^/]+\/read))$/;
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Whether a request writes the signed-in person's own review state (see the route-coverage test). */
export function isPersonalReviewWrite(method: string, path: string): boolean {
  return WRITE_METHODS.has(method) && PERSONAL_REVIEW_WRITE.test(path);
}

export function registerHostIsolationGuard(app: FastifyInstance): void {
  const pageProjectStmt = () => app.db.prepare('SELECT project_id FROM pages WHERE id = ?');
  app.addHook('onRequest', async (request, reply) => {
    const matched = resolveReviewSiteProject(app.db, requestHost(request));
    const healthProbe = routedPath(request) === '/api/health' && ['GET', 'HEAD'].includes(request.method);
    // Signing out and revoking one's own review dev tokens only act on the caller's own signed
    // credentials, so they reach their handlers even on the domain of a project that is archived or in
    // the trash, or whose domain moved to another project (ADR-020).
    // Sign-out, and self-revocation from a page that names its viewer (the handler checks it), pass the
    // host checks. A pre-1.2.31 page sends no viewer, so its revocation gets 1.2.30's host checks.
    const signOut = request.method === 'POST' && (/^\/api\/projects\/[^/]+\/review-logout$/.test(routedPath(request))
      || (/^\/api\/projects\/[^/]+\/review-dev-token\/revoke$/.test(routedPath(request)) && Boolean(request.headers['x-expected-viewer'])));
    if (!matched) {
      // With sign-in on, a guest link is a review-site identity: it only counts on its project's own
      // review host, where the workbench session is dropped below. Elsewhere the browser's workbench
      // session (or nothing) decides, so one request can never be part guest, part workbench.
      // (Without sign-in every visitor is already the local admin; there is no boundary to keep.)
      if (app.authRequired) delete request.cookies[GUEST_COOKIE_NAME];
      const workbenchHost = isWorkbenchHost(app.db, requestHost(request));
      if (app.authRequired && workbenchHost) {
        // The workbench host is for workbench accounts only (owner decision 2026-12-04): project members,
        // like guest links, sign in on their project's review host. A member cookie sent here is ignored,
        // so no request on this host is ever partly member.
        delete request.cookies[MEMBER_COOKIE_NAME];
        // A page opened before 1.2.31 may have shown a member's tokens, push settings or inbox, and its
        // member cookie may since have expired. Every 1.2.31 review page names its viewer on writes, so a
        // personal write without one is refused rather than applied to the workbench account it sends.
        if (request.cookies.suria_v2_session && isPersonalReviewWrite(request.method, routedPath(request)) && !request.headers['x-expected-viewer']) {
          return reply.code(409).header('Cache-Control', 'no-store').send({ error: '页面登录身份已变更，请刷新后重试', code: 'VIEWER_CHANGED' });
        }
      }
      if (app.authRequired && !workbenchHost) {
        // A former review host (its project trashed or its domain moved) only serves a member's sign-out
        // and self-revocation, as in 1.2.30; a workbench session never counts there.
        delete request.cookies.suria_v2_session;
        // Local health checks (deploy scripts, systemd, monitoring) reach the service by IP, not by domain.
        if (!healthProbe && !signOut) return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'Not Found' });
      }
      return;
    }

    // Every downstream handler (including self-authenticating routes) sees the same principal.
    delete request.cookies.suria_v2_session;
    request.reviewSiteProjectId = matched.id;
    const probe = healthProbe || (['/api/site-context', '/api/domain-challenge'].includes(routedPath(request)) && ['GET', 'HEAD'].includes(request.method));
    if (!probe && !signOut && (matched.status !== 'active' || pendingDomains.get(app.db)?.host === normalizeHostname(requestHost(request)))) {
      return reply.code(404).send({ error: 'Not Found' });
    }

    const pathOnly = routedPath(request);
    const allowed = isAllowedOnReviewSite(pathOnly, matched, request.method, pageId => {
      // A released page can outlive its live row. Resolve it within this host's pinned project only.
      const snapshot = activeReviewSnapshot(app.db, matched.id);
      if (snapshot) return snapshotRows(snapshot, 'pages').some(page => page.id === pageId) ? matched.id : null;
      const row = pageProjectStmt().get(pageId) as { project_id?: string } | undefined;
      return row?.project_id ?? null;
    });
    // Sign-out revokes only the credential it is sent, checked against the project it names, so an old
    // page still signs out after its domain moved to another project.
    if (!allowed && !signOut) {
      return reply.code(404).send({ error: 'Not Found' });
    }
  });
}
