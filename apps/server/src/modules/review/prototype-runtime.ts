import { nowIso, sha256 } from '../../utils/ids.js';
import { projectLive } from '../../utils/project-archive.js';
import { activeReviewProject, cookieRevoked, memberSessionCurrent } from '../review-access/review-credentials.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { requestOrigin } from '../../utils/request-origin.js';
import { extname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  isolatePrototypeDocument,
  prototypeAssetPath,
  prototypePolicy,
  prototypeSandbox,
  type PrototypeBootstrap
} from '@persim/shared';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { memberRoleMayViewDrafts, resolveReviewActor } from '../review-access/review-actor.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import {
  normalizeScopeType,
  parseScopeIdsJson,
  resolveMemberAllowedRequirementIds
} from '../project-config/permissions.js';
import { BoundedCache } from '../../utils/bounded-cache.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { resolvePagePackage } from '../prototype-v2/page-source.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { routedPath } from '../isolation/route-policy.js';
import { ifNoneMatchHits } from '../../utils/etag.js';

const ADMIN_PATH = /^(?:\/api(?:\/|$)|\/(?:mcp|dev-mcp)(?:\?|$))/;
// External developer clients use explicit bearer tokens, never an administrator cookie.
export function tokenOnlyApi(path: string): boolean {
  return /^(?:\/api\/dev(?:\/|\?|$)|\/(?:dev-mcp|mcp)(?:\?|$))/.test(path);
}

const MAX_GRANTS = 4096;
const GRANT_LIFETIME = 12 * 60 * 60 * 1000;
const ACTIVE_DOCUMENT = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)/i;

type Subject = { kind: 'member' | 'session' | 'guest' | 'local'; id: string; until: number };
interface Grant {
  id: string;
  key: string;
  projectId: string;
  pageId: string;
  requirementId: string;
  loginFingerprint?: string;
  memberVersion?: number;
  snapshotId?: string;
  draft: boolean;
  /** Issued to a reader who may not see drafts: live page files need a confirmed version. */
  confirmedOnly: boolean;
  subject: Subject;
  /**
   * A member grant issued while a workbench session was also present (off the review host): that
   * session is what allowed draft files, so it must still be valid on every read.
   */
  draftSessionId?: string;
  origin: string;
  expires: number;
}

const PAGE_ASSET_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8'
};



const RESOURCE_MIME: Record<string, string> = {
  ...PAGE_ASSET_MIME,
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4'
};

function publicOrigin(request: FastifyRequest) {
  return new URL(requestOrigin(request)).origin;
}

const registries = new WeakMap<FastifyInstance, { grants: Map<string, Grant>; keys: Map<string, string> }>();

function issuingSubject(app: FastifyInstance, request: FastifyRequest, project: string): Subject {
  const actor = resolveReviewActor(app.db, request, project);
  const until = Date.now() + GRANT_LIFETIME;
  if (actor.memberSession)
    return { kind: 'member', id: actor.memberSession.memberId, until: actor.memberSession.exp };
  const guest = verifyGuestCookie(request.cookies[GUEST_COOKIE_NAME], project);
  // On the formal review host the review identity decides (canViewUnconfirmedDrafts, site-context).
  if (guest && request.reviewSiteProjectId) return { kind: 'guest', id: guest.linkId, until: guest.exp };
  if (actor.workbenchSession) return { kind: 'session', id: actor.workbenchSession.sid, until };
  if (guest) return { kind: 'guest', id: guest.linkId, until: guest.exp };
  // The entry route has already passed authentication. Anonymous issuance is
  // therefore possible only in the existing explicitly unauthenticated local mode.
  return { kind: 'local', id: '', until };
}

function sessionMayRead(db: DatabaseSync, sessionId: string, projectId: string): boolean {
  const user = db.prepare(`SELECT u.id, u.role FROM sessions s JOIN users u ON s.user_id = u.id
    WHERE s.id = ? AND s.expires_at > ? AND u.disabled_at IS NULL`).get(sessionId, nowIso()) as { id: string; role: string } | undefined;
  if (!user) return false;
  const scope = getWorkbenchProjectScope(db, user);
  return !scope || scope.has(projectId);
}

function mayRead(db: DatabaseSync, g: Grant): boolean {
  const now = nowIso();
  // A grant issued before the project went to the trash, or was purged, stops working with it (ADR-020).
  if (!projectLive(db, g.projectId)) return false;
  if ((g.subject.kind === 'member' || g.subject.kind === 'guest') && !activeReviewProject(db, g.projectId)) return false;
  if (g.loginFingerprint && cookieRevoked(db, g.loginFingerprint)) return false;
  if (g.subject.kind === 'member' && !memberSessionCurrent(db, g.projectId, g.subject.id, g.memberVersion)) return false;
  if (g.subject.kind === 'local') return true;
  if (g.subject.kind === 'session') return sessionMayRead(db, g.subject.id, g.projectId);
  if (g.draftSessionId && !sessionMayRead(db, g.draftSessionId, g.projectId)) return false;
  const row =
    g.subject.kind === 'member'
      ? db
          .prepare(
            'SELECT scope_type, scope_ids_json FROM project_members WHERE id=? AND project_id=? AND enabled=1'
          )
          .get(g.subject.id, g.projectId)
      : db
          .prepare(
            'SELECT scope_type, scope_ids_json FROM guest_links WHERE id=? AND project_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)'
          )
          .get(g.subject.id, g.projectId, now);
  if (!row) return false;
  const ids = resolveMemberAllowedRequirementIds(
    db,
    g.projectId,
    normalizeScopeType(String(row.scope_type)),
    parseScopeIdsJson(String(row.scope_ids_json)),
    g.draft ? undefined : activeReviewSnapshot(db, g.projectId)?.manifest.catalog
  );
  return !ids || ids.has(g.requirementId);
}

/**
 * Whether the grant's reader is held to confirmed page files right now. Fixed at issuance from the
 * render entry's decision, and re-read for subjects whose rights can shrink: a guest link never
 * sees drafts, and a member demoted to a customer-side role loses them on the next request.
 */
function confirmedOnlyNow(db: DatabaseSync, g: Grant): boolean {
  if (g.confirmedOnly || g.subject.kind === 'guest') return true;
  if (g.subject.kind !== 'member') return false;
  if (g.draftSessionId) return false; // re-validated by mayRead on every read
  const row = db.prepare('SELECT role FROM project_members WHERE id=? AND project_id=?').get(g.subject.id, g.projectId) as
    | { role?: string | null }
    | undefined;
  return !row || !memberRoleMayViewDrafts(db, g.projectId, row.role);
}

// Keep only a scoped read capability and the existing session/member/link ID.
// The browser and the registry never receive a new management credential.
export function previewBootstrap(
  app: FastifyInstance,
  request: FastifyRequest,
  project: { id: string; slug: string },
  pageId: string,
  requirementId: string,
  draft: boolean,
  snapshotId?: string,
  confirmedOnly = true
): PrototypeBootstrap {
  const registry = registries.get(app)!;
  const subject = issuingSubject(app, request, project.id);
  // Off the review host a workbench session grants draft rights (canViewUnconfirmedDrafts); on the
  // review host the member identity is what counts (site-context ignores the workbench there).
  const actor = resolveReviewActor(app.db, request, project.id);
  const workbenchSid = actor.workbenchSession?.sid;
  const draftSessionId =
    subject.kind === 'member' && !confirmedOnly && workbenchSid && !request.reviewSiteProjectId ? workbenchSid : undefined;
  const origin = publicOrigin(request);
  const loginCookie = subject.kind === 'member' ? request.cookies[MEMBER_COOKIE_NAME] :
    subject.kind === 'guest' ? request.cookies[GUEST_COOKIE_NAME] : undefined;
  const loginFingerprint = loginCookie ? sha256(loginCookie) : undefined;
  const key = sha256(JSON.stringify([
        subject.kind,
        subject.id,
        draftSessionId,
        loginFingerprint,
        origin,
        project.id,
        pageId,
        requirementId,
        draft,
        snapshotId,
        confirmedOnly
      ]));
  let grant = registry.grants.get(registry.keys.get(key) ?? '');
  if (!grant || grant.expires <= Date.now()) {
    for (const old of registry.grants.values()) {
      if (old.expires <= Date.now() || registry.grants.size >= MAX_GRANTS) {
        registry.keys.delete(old.key);
        registry.grants.delete(old.id);
      }
    }
    const id = randomBytes(24).toString('base64url');
    grant = {
      id,
      key,
      projectId: project.id,
      pageId,
      requirementId,
      draft,
      snapshotId,
      confirmedOnly,
      subject,
      draftSessionId,
      loginFingerprint,
      memberVersion: actor.memberSession?.version,
      origin,
      expires: Math.min(subject.until, Date.now() + GRANT_LIFETIME)
    };
    registry.grants.set(id, grant);
    registry.keys.set(key, id);
  }
  return { assetRoot: origin + prototypeAssetPath + grant.id + '/', snapshotId };
}

function protect(reply: FastifyReply, assetRoot = '', html = '', nested = false) {
  reply.header(
    'Content-Security-Policy',
    'sandbox ' +
      prototypeSandbox +
      (nested ? '; ' : "; frame-ancestors 'self'; ") +
      prototypePolicy(assetRoot, html)
  );
  reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
}

const renderedHtmlCache = new BoundedCache<string, { isolated: string; etag: string }>({
  maxEntries: 256,
  maxWeight: 24 * 1024 * 1024,
  maxItemWeight: 512 * 1024,
  weigh: entry => Buffer.byteLength(entry.isolated, 'utf8')
});

/** The isolated prototype document, reused while the page HTML, the grant roots and the snapshot are unchanged. */
function renderPrototypeHtml(html: string, bootstrap: PrototypeBootstrap): { isolated: string; etag: string } {
  const cacheKey = createHash('sha256')
    .update(html)
    .update('\0')
    .update(bootstrap.assetRoot)
    .update('\0')
    .update(bootstrap.snapshotId ?? '')
    .digest('hex');
  const hit = renderedHtmlCache.get(cacheKey);
  if (hit) return hit;
  const isolated = isolatePrototypeDocument(html, bootstrap);
  return renderedHtmlCache.set(cacheKey, { isolated, etag: '"r3-' + sha256(isolated).slice(0, 22) + '"' });
}

export function sendPrototypeHtml(reply: FastifyReply, html: string, bootstrap: PrototypeBootstrap) {
  protect(reply, bootstrap.assetRoot, html, false);
  const { isolated, etag } = renderPrototypeHtml(html, bootstrap);
  // HTML embeds an in-memory grant token that resets on server restart; use ETag revalidation
  // so unchanged live sessions get instant 304 while restarts never serve stale grant URLs.
  reply
    .header('ETag', etag)
    .header('Cache-Control', 'private, no-cache')
    .header('Vary', 'Cookie');
  if (ifNoneMatchHits(reply.request.headers['if-none-match'], etag)) {
    return reply.code(304).send();
  }
  return reply.type('text/html; charset=utf-8').send(isolated);
}

export function registerPrototypeRuntime(app: FastifyInstance) {
  const grants = new Map<string, Grant>();
  registries.set(app, { grants, keys: new Map() });
  app.addHook('onRequest', async (request, reply) => {
    const src = request.headers.origin;
    const path = routedPath(request);
    // Browsers attach an Origin to credentialed fetches and cross-origin forms.
    // Link navigation, ordinary local tooling and bearer-only API clients still work.
    if (
      ADMIN_PATH.test(path) &&
      src &&
      src !== publicOrigin(request) &&
      !(
        src !== 'null' &&
        tokenOnlyApi(path) &&
        !request.headers.cookie &&
        /^Bearer\s+\S+$/i.test(request.headers.authorization ?? '')
      )
    )
      return reply.code(403).send({ error: '此来源无权访问工作台接口' });
  });
  app.addHook('onSend', async (request, reply, payload) => {
    const type = String(reply.getHeader('content-type') ?? '');
    const path = routedPath(request);
    if (/^\/api\/projects\/[^/]+\/review-pages\//.test(path)) {
      reply.header('X-Content-Type-Options', 'nosniff');
      if (ACTIVE_DOCUMENT.test(type) && !reply.hasHeader('Content-Security-Policy')) protect(reply);
    } else if (/^\/api\/projects\/[^/]+\/shared\//.test(path)) {
      reply.header('X-Content-Type-Options', 'nosniff');
      if (ACTIVE_DOCUMENT.test(type) && !reply.hasHeader('Content-Security-Policy')) {
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
      }
    }
    if (
      /^\/(?:api(?:\/|\?|$)|mcp(?:\/|\?|$)|dev-mcp(?:\/|\?|$))/.test(path) &&
      !reply.getHeader('cache-control')
    ) {
      reply.header('Cache-Control', 'private, no-store');
    }
    return payload;
  });
  app.get<{ Params: { grant: string; bucket: string; '*': string } }>(
    prototypeAssetPath + ':grant/:bucket/*',
    { logLevel: 'silent' },
    async (request, reply) => {
      const g = grants.get(request.params.grant);
      if (
        !g ||
        g.expires <= Date.now() ||
        g.origin !== publicOrigin(request) ||
        (request.reviewSiteProjectId && request.reviewSiteProjectId !== g.projectId)
      )
        return reply.code(404).send({ error: '原型资源已过期或不存在' });
      const path = request.params['*'];
      if (
        !path ||
        path.split('/').some((s) => !s || s === '.' || s === '..') ||
        /[\\\x00-\x1f?#%]/.test(path)
      )
        return reply.code(400).send({ error: '无效的原型资源路径' });
      if (request.params.bucket !== 'page') return reply.code(404).send({ error: '未知资源类型' });
      const snap = g.draft ? undefined : activeReviewSnapshot(app.db, g.projectId);
      if (g.snapshotId !== snap?.id) return reply.code(409).send({ error: '快照已切换，请重新加载此原型' });
      if (!mayRead(app.db, g)) return reply.code(403).send({ error: '原型会话已失效或范围已变更' });
      if (!snap) {
        const current = app.db
          .prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL')
          .get(g.pageId, g.projectId);
        if (current?.requirement_id !== g.requirementId) return reply.code(404).send({ error: '页面已变更' });
      }
      // A page-relative file is a file of the package this reader sees (resolvePagePackage), nothing else.
      const source = resolvePagePackage(app.db, {
        projectId: g.projectId,
        pageId: g.pageId,
        snapshot: snap,
        draftsAllowed: !confirmedOnlyNow(app.db, g)
      });
      if (!source.ok) return reply.code(source.status).header('Cache-Control', 'no-store').send({ error: source.error });
      const file = readPackageFile(app.db, source.packageId, path);
      if (!file) return reply.code(404).send({ error: '原型资源不存在' });
      const bytes = Buffer.from(file.bytes);
      const hash = file.blobHash;
      const mime = RESOURCE_MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
      const bootstrap: PrototypeBootstrap = {
        assetRoot: g.origin + prototypeAssetPath + g.id + '/',
        snapshotId: g.snapshotId
      };
      // The grant URL follows the reader's current package: only a release grant (its key names the snapshot)
      // always serves the same package; the latest finalized version and drafts move, so they revalidate.
      const cacheControl = source.mode === 'snapshot' ? 'private, max-age=86400' : 'private, no-cache';
      reply
        .type(mime)
        .header('Referrer-Policy', 'no-referrer')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', cacheControl)
        .header('Access-Control-Allow-Origin', '*')
        .removeHeader('Access-Control-Allow-Credentials');
      if (ACTIVE_DOCUMENT.test(mime)) protect(reply, bootstrap.assetRoot, bytes.toString(), true);
      const etag = '"' + g.id + '-' + hash + '"';
      reply.header('ETag', etag);
      if (ifNoneMatchHits(request.headers['if-none-match'], etag)) return reply.code(304).send();
      if (/^text\/html/i.test(mime)) {
        const dir = path.substring(0, path.lastIndexOf('/') + 1).split('/').map(encodeURIComponent).join('/');
        return reply.send(isolatePrototypeDocument(bytes.toString(), bootstrap, bootstrap.assetRoot + 'page/' + dir));
      }
      return reply.send(bytes);
    }
  );
}
