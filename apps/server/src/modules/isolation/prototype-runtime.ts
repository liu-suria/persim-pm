import { activeReviewProject, cookieRevoked, memberSessionCurrent } from '../auth/review-credentials.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { requestOrigin } from '../../utils/request-origin.js';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  isolatePrototypeDocument,
  prototypeAssetPath,
  prototypePolicy,
  prototypeSandbox,
  rewritePrototypeAssetUrls,
  type PrototypeBootstrap
} from '@persim/shared';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review/guest-session.js';
import { confirmedLivePageFile, isPageFolderPath, memberRoleMayViewDrafts, resolveReviewActor } from '../review/auth.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import {
  normalizeScopeType,
  parseScopeIdsJson,
  resolveMemberAllowedRequirementIds
} from '../project-config/permissions.js';
import { legacyContentPath, projectAssetCacheControl, verifiedLegacyContent } from '../../utils/legacy-content.js';
import { PAGE_ASSET_MIME } from '../review/helpers.js';
import { activeReviewSnapshot, snapshotFile } from '../review/snapshot-content.js';
import { isReviewAssetPath, resolveAssetsRootDir } from '../../utils/assets-root.js';
import { routedPath } from './route-policy.js';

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
  slug: string;
  pageId: string;
  requirementId: string;
  sharedOnly?: boolean;
  sharedGrantId?: string;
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

const RESOURCE_MIME: Record<string, string> = {
  ...PAGE_ASSET_MIME,
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4'
};

const MAX_LOCAL_CACHE_ENTRIES = 1024;
const MAX_LOCAL_CACHE_BYTES = 64 * 1024 * 1024;
const localFileCache = new Map<string, { mtimeMs: number; size: number; bytes: Buffer; hash: string }>();
let localFileCacheBytes = 0;

function readLocalCached(projectRoot: string, relative: string): { bytes: Buffer; hash: string } | undefined {
  const path = resolve(projectRoot, relative);
  if (!path.startsWith(projectRoot + sep) || !existsSync(path)) return undefined;
  const st = statSync(path);
  if (!st.isFile()) return undefined;
  const hit = localFileCache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    // Refresh LRU order
    localFileCache.delete(path);
    localFileCache.set(path, hit);
    return { bytes: hit.bytes, hash: hit.hash };
  }
  // Permit an explicitly mounted project directory but not links from the
  // requested bundle into another page or anywhere outside the project.
  if (realpathSync(path) !== resolve(realpathSync(projectRoot), relative)) return undefined;
  const bytes = readFileSync(path);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length <= 2 * 1024 * 1024) {
    if (hit) localFileCacheBytes -= hit.size;
    while (
      (localFileCache.size >= MAX_LOCAL_CACHE_ENTRIES || localFileCacheBytes + bytes.length > MAX_LOCAL_CACHE_BYTES) &&
      localFileCache.size > 0
    ) {
      const oldestKey = localFileCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = localFileCache.get(oldestKey);
      localFileCache.delete(oldestKey);
      if (oldest) localFileCacheBytes -= oldest.size;
    }
    localFileCache.set(path, { mtimeMs: st.mtimeMs, size: st.size, bytes, hash });
    localFileCacheBytes += bytes.length;
  }
  return { bytes, hash };
}

function publicOrigin(request: FastifyRequest) {
  return new URL(requestOrigin(request)).origin;
}

const registries = new WeakMap<FastifyInstance, { grants: Map<string, Grant>; keys: Map<string, string>; assets: string }>();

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
    WHERE s.id = ? AND s.expires_at > ? AND u.disabled_at IS NULL`).get(sessionId, new Date().toISOString()) as { id: string; role: string } | undefined;
  if (!user) return false;
  const scope = getWorkbenchProjectScope(db, user);
  return !scope || scope.has(projectId);
}

function mayRead(db: DatabaseSync, g: Grant): boolean {
  const now = new Date().toISOString();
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
  if (g.sharedOnly) return true;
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
  const loginFingerprint = loginCookie ? createHash('sha256').update(loginCookie).digest('hex') : undefined;
  const key = createHash('sha256')
    .update(
      JSON.stringify([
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
      ])
    )
    .digest('hex');
  const sharedKey = createHash('sha256')
    .update(
      JSON.stringify([
        'shared',
        subject.kind,
        subject.id,
        draftSessionId,
        loginFingerprint,
        origin,
        project.id,
        draft,
        snapshotId,
        confirmedOnly
      ])
    )
    .digest('hex');
  let sharedGrant = registry.grants.get(registry.keys.get(sharedKey) ?? '');
  if (!sharedGrant || sharedGrant.expires <= Date.now()) {
    for (const old of registry.grants.values()) {
      if (old.expires <= Date.now() || registry.grants.size >= MAX_GRANTS) {
        registry.keys.delete(old.key);
        registry.grants.delete(old.id);
      }
    }
    const sid = randomBytes(24).toString('base64url');
    sharedGrant = {
      id: sid,
      key: sharedKey,
      projectId: project.id,
      slug: project.slug,
      pageId: '',
      requirementId: '',
      sharedOnly: true,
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
    registry.grants.set(sid, sharedGrant);
    registry.keys.set(sharedKey, sid);
  }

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
      slug: project.slug,
      pageId,
      requirementId,
      sharedGrantId: sharedGrant.id,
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
  } else if (grant.sharedGrantId !== sharedGrant.id) {
    grant.sharedGrantId = sharedGrant.id;
  }
  return {
    assetRoot: origin + prototypeAssetPath + grant.id + '/',
    sharedAssetRoot: origin + prototypeAssetPath + sharedGrant.id + '/',
    projectSlug: project.slug,
    snapshotId
  };
}

function protect(reply: FastifyReply, assetRoot = '', html = '', nested = false, sharedAssetRoot = '') {
  reply.header(
    'Content-Security-Policy',
    'sandbox ' +
      prototypeSandbox +
      (nested ? '; ' : "; frame-ancestors 'self'; ") +
      prototypePolicy(assetRoot, html, sharedAssetRoot)
  );
  reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
}

const MAX_INLINED_CSS_BYTES = 180 * 1024;
const MAX_INLINED_JS_PER_FILE = 25 * 1024;
const MAX_INLINED_JS_TOTAL = 80 * 1024;

function inlineSmallSharedScripts(html: string, assetsDir: string | undefined, bootstrap: PrototypeBootstrap): string {
  if (!assetsDir || bootstrap.snapshotId || !bootstrap.sharedAssetRoot) return html;
  const prefix = bootstrap.sharedAssetRoot + 'shared/';
  const projectRoot = resolve(assetsDir, bootstrap.projectSlug.replace(/[^a-zA-Z0-9_-]/g, ''));
  let totalBytes = 0;

  return html.replace(/<script\b([^>]*)>\s*<\/script>/gi, (full, attrs: string) => {
    if (/\b(?:async|defer|nomodule)\b/i.test(attrs)) return full;
    const typeMatch = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (typeMatch && !/^(?:text|application)\/javascript$/i.test(typeMatch[1].trim())) return full;
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!srcMatch) return full;
    const src = srcMatch[1];
    if (!src.startsWith(prefix)) return full;
    const rel = src.slice(prefix.length).split(/[?#]/)[0]?.replace(/^\/+/, '') ?? '';
    if (!rel || !isReviewAssetPath(rel) || isPageFolderPath(rel) || !rel.toLowerCase().endsWith('.js')) return full;
    const loaded = readLocalCached(projectRoot, rel);
    if (!loaded || loaded.bytes.length > MAX_INLINED_JS_PER_FILE || totalBytes + loaded.bytes.length > MAX_INLINED_JS_TOTAL) {
      return full;
    }
    const rawJs = loaded.bytes.toString('utf8');
    // Scripts using document.currentScript.src to resolve sibling URLs must stay external.
    if (rawJs.includes('currentScript')) return full;
    totalBytes += loaded.bytes.length;
    const js = rewritePrototypeAssetUrls(rawJs, bootstrap).replace(/<\/script/gi, '<\\/script');
    const safeSrc = src.replace(/"/g, '&quot;');
    return `<script data-inlined-src="${safeSrc}">${js}</script>`;
  });
}

function inlineSharedStylesheets(html: string, assetsDir: string | undefined, bootstrap: PrototypeBootstrap): string {
  if (!assetsDir || bootstrap.snapshotId || !bootstrap.sharedAssetRoot) return html;
  const prefix = bootstrap.sharedAssetRoot + 'shared/';
  const projectRoot = resolve(assetsDir, bootstrap.projectSlug.replace(/[^a-zA-Z0-9_-]/g, ''));
  let totalBytes = 0;

  const loadCss = (relRaw: string, depth: number, seen: Set<string>): string | undefined => {
    if (depth > 3) return undefined;
    const rel = relRaw.split(/[?#]/)[0]?.replace(/^\/+/, '') ?? '';
    if (!rel || seen.has(rel) || !isReviewAssetPath(rel) || isPageFolderPath(rel) || !rel.toLowerCase().endsWith('.css')) {
      return undefined;
    }
    const loaded = readLocalCached(projectRoot, rel);
    if (!loaded || totalBytes + loaded.bytes.length > MAX_INLINED_CSS_BYTES) return undefined;
    seen.add(rel);
    totalBytes += loaded.bytes.length;
    let css = rewritePrototypeAssetUrls(loaded.bytes.toString('utf8'), bootstrap);
    css = css.replace(/@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*;/gi, (full, target: string) => {
      const clean = target.trim();
      let subRel = '';
      if (clean.startsWith(prefix)) subRel = clean.slice(prefix.length);
      else if (clean.startsWith(`/project-assets/${bootstrap.projectSlug}/`)) {
        subRel = clean.slice(`/project-assets/${bootstrap.projectSlug}/`.length);
      }
      if (!subRel) return full;
      const inlined = loadCss(subRel, depth + 1, seen);
      return inlined !== undefined ? inlined : full;
    });
    return css.replace(/<\/style>/gi, '<\\/style>');
  };

  return html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel\s*=\s*["']stylesheet["']/i.test(tag)) return tag;
    const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!hrefMatch) return tag;
    const href = hrefMatch[1];
    if (!href.startsWith(prefix)) return tag;
    const rel = href.slice(prefix.length);
    const css = loadCss(rel, 0, new Set());
    if (css === undefined) return tag;
    const safeHref = href.replace(/"/g, '&quot;');
    return `<style data-inlined-src="${safeHref}">${css}</style>`;
  });
}

const MAX_RENDERED_HTML_CACHE = 256;
const MAX_RENDERED_HTML_BYTES = 24 * 1024 * 1024;
const renderedHtmlCache = new Map<string, { isolated: string; etag: string; bytes: number }>();
let renderedHtmlCacheBytes = 0;

export function sendPrototypeHtml(reply: FastifyReply, html: string, bootstrap: PrototypeBootstrap) {
  protect(reply, bootstrap.assetRoot, html, false, bootstrap.sharedAssetRoot);
  const assetsDir = registries.get(reply.server)?.assets;
  const cacheKey = createHash('sha256')
    .update(html)
    .update('\0')
    .update(bootstrap.assetRoot)
    .update('\0')
    .update(bootstrap.sharedAssetRoot ?? '')
    .update('\0')
    .update(bootstrap.snapshotId ?? '')
    .digest('hex');

  let entry = renderedHtmlCache.get(cacheKey);
  if (entry) {
    renderedHtmlCache.delete(cacheKey);
    renderedHtmlCache.set(cacheKey, entry);
  } else {
    const isolated = inlineSmallSharedScripts(
      inlineSharedStylesheets(
        isolatePrototypeDocument(html, bootstrap),
        assetsDir,
        bootstrap
      ),
      assetsDir,
      bootstrap
    );
    const etag = '"' + createHash('sha256').update(isolated).digest('hex').slice(0, 24) + '"';
    const bytes = Buffer.byteLength(isolated, 'utf8');
    entry = { isolated, etag, bytes };
    if (bytes <= 512 * 1024) {
      while (
        (renderedHtmlCache.size >= MAX_RENDERED_HTML_CACHE || renderedHtmlCacheBytes + bytes > MAX_RENDERED_HTML_BYTES) &&
        renderedHtmlCache.size > 0
      ) {
        const oldestKey = renderedHtmlCache.keys().next().value;
        if (!oldestKey) break;
        const oldest = renderedHtmlCache.get(oldestKey);
        renderedHtmlCache.delete(oldestKey);
        if (oldest) renderedHtmlCacheBytes -= oldest.bytes;
      }
      renderedHtmlCache.set(cacheKey, entry);
      renderedHtmlCacheBytes += bytes;
    }
  }
  const { isolated, etag } = entry;
  // HTML embeds an in-memory grant token that resets on server restart; use ETag revalidation
  // so unchanged live sessions get instant 304 while restarts never serve stale grant URLs.
  reply
    .header('ETag', etag)
    .header('Cache-Control', 'private, no-cache')
    .header('Vary', 'Cookie');
  if (reply.request.headers['if-none-match'] === etag) {
    return reply.code(304).send();
  }
  return reply.type('text/html; charset=utf-8').send(isolated);
}

export function registerPrototypeRuntime(app: FastifyInstance, dbPath: string) {
  const assets = resolveAssetsRootDir(dbPath);
  const grants = new Map<string, Grant>();
  registries.set(app, { grants, keys: new Map(), assets });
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
    if (
      path.startsWith('/project-assets/') ||
      /^\/api\/projects\/[^/]+\/review-pages\//.test(path)
    ) {
      reply.header('X-Content-Type-Options', 'nosniff');
      if (ACTIVE_DOCUMENT.test(type) && !reply.hasHeader('Content-Security-Policy')) protect(reply);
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
      if (request.params.bucket !== 'page' && request.params.bucket !== 'shared')
        return reply.code(404).send({ error: '未知资源类型' });
      if (
        !isReviewAssetPath(path) ||
        path.startsWith('__review/') ||
        (g.sharedOnly && (request.params.bucket !== 'shared' || isPageFolderPath(path))) ||
        (request.params.bucket === 'page' && /^(?:render|content)$/.test(path)) ||
        (request.params.bucket === 'shared' &&
          isPageFolderPath(path) &&
          !path.startsWith('pages/' + g.pageId + '/'))
      )
        return reply.code(403).send({ error: '超出页面资源范围' });
      const snap = g.draft ? undefined : activeReviewSnapshot(app.db, g.projectId);
      if (g.snapshotId !== snap?.id) return reply.code(409).send({ error: '快照已切换，请重新加载此原型' });
      if (!mayRead(app.db, g)) return reply.code(403).send({ error: '原型会话已失效或范围已变更' });
      const relative = path.split('/').map(encodeURIComponent).join('/');
      const bundlePath = request.params.bucket === 'page' ? 'pages/' + g.pageId + '/' + path : path;
      if (!snap && !g.sharedOnly) {
        const current = app.db
          .prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL')
          .get(g.pageId, g.projectId);
        if (current?.requirement_id !== g.requirementId) return reply.code(404).send({ error: '页面已变更' });
        // Same version rule as the render entry: live page files are unconfirmed work.
        const fileInPage = request.params.bucket === 'page'
          ? path
          : path.startsWith('pages/' + g.pageId + '/') ? path.slice(('pages/' + g.pageId + '/').length) : undefined;
        if (fileInPage !== undefined && confirmedOnlyNow(app.db, g) && !confirmedLivePageFile(app.db, assets, g.projectId, g.pageId, fileInPage))
          return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
      }
      const projectRoot = resolve(assets, g.slug.replace(/[^a-zA-Z0-9_-]/g, ''));
      const read = (relative: string): { bytes: Buffer; hash?: string } | undefined => {
        if (snap) {
          const b = snapshotFile(app.db, snap.id, 'assets/' + relative);
          return b ? { bytes: b } : undefined;
        }
        return readLocalCached(projectRoot, relative);
      };
      let loaded = read(bundlePath);
      if (!loaded) {
        const alias = legacyContentPath(path);
        if (alias) {
          const aliased = read(alias);
          const verified = aliased ? verifiedLegacyContent(alias, aliased.bytes) : undefined;
          if (verified) loaded = { bytes: verified, hash: aliased?.hash };
        }
      }
      if (!loaded) return reply.code(404).send({ error: '原型资源不存在' });
      const bytes = loaded.bytes;
      const mime = RESOURCE_MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
      const bootstrap: PrototypeBootstrap = {
        assetRoot: g.origin + prototypeAssetPath + g.id + '/',
        sharedAssetRoot: g.origin + prototypeAssetPath + (g.sharedGrantId || g.id) + '/',
        projectSlug: g.slug,
        snapshotId: g.snapshotId
      };
      const hash = loaded.hash ?? createHash('sha256').update(bytes).digest('hex');
      let cacheControl = projectAssetCacheControl(bundlePath, hash);
      if (!cacheControl) return reply.code(404).send({error:'资源内容与地址不符'});
      // Snapshot assets are immutable; live images, fonts, shared assets & page bundles use long private caching inside the grant URL.
      if (snap) {
        cacheControl = 'private, max-age=86400, immutable';
      } else if (cacheControl === 'private, no-cache') {
        const fileName = path.split('/').pop() ?? '';
        const isStaticMedia = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|mp4)$/i.test(fileName);
        if (g.sharedOnly || isStaticMedia || /^review-shared-[a-f0-9]{64}\.(?:js|css)$/i.test(fileName)) {
          cacheControl = 'private, max-age=3600, stale-while-revalidate=86400';
        } else if (/\.(?:css|js|mjs|json)$/i.test(fileName)) {
          cacheControl = g.draft
            ? 'private, max-age=300, stale-while-revalidate=3600'
            : 'private, max-age=3600, stale-while-revalidate=86400';
        }
      }
      reply
        .type(mime)
        .header('Referrer-Policy', 'no-referrer')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', cacheControl)
        .header('Access-Control-Allow-Origin', '*')
        .removeHeader('Access-Control-Allow-Credentials');
      if (ACTIVE_DOCUMENT.test(mime)) protect(reply, bootstrap.assetRoot, bytes.toString(), true, bootstrap.sharedAssetRoot);
      const etag = '"' + g.id + '-' + hash + '"';
      reply.header('ETag', etag);
      if (request.headers['if-none-match'] === etag) return reply.code(304).send();
      if (/^text\/html/i.test(mime)) {
        const dir = relative.substring(0, relative.lastIndexOf('/') + 1);
        return reply.send(
          isolatePrototypeDocument(
            bytes.toString(),
            bootstrap,
            bootstrap.assetRoot + request.params.bucket + '/' + dir
          )
        );
      }
      if (/javascript|css|json|svg/i.test(mime))
        return reply.send(rewritePrototypeAssetUrls(bytes.toString(), bootstrap));
      return reply.send(bytes);
    }
  );
}
