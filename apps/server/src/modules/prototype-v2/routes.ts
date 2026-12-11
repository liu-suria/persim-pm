import type { FastifyInstance } from 'fastify';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import { readPackageFile } from './package-store.js';
import { isPagePackage, resolvePagePackage } from './page-source.js';
import { activeReviewSnapshot, snapshotRows } from '../review-access/snapshot-store.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { canViewUnconfirmedDrafts, resolveReviewActor } from '../review-access/review-actor.js';
import { resolveSharedAsset } from './shared-assets.js';
import { ifNoneMatchHits } from '../../utils/etag.js';

/**
 * Registers Prototype v2 HTTP routes (§6.2):
 * - `GET /api/projects/:id/shared/:version/*` (ETag + `@layer project.shared` wrapping for CSS)
 * - `GET /api/projects/:id/review-pages/:pageId/v2/assets/*` (`?pkg=`)
 * Pages themselves render through the review render route, whose v2 branch applies the same visibility.
 */
export function registerPrototypeV2Routes(app: FastifyInstance, options: { requireAuth: boolean }): void {
  // 1. Shared asset serving (versioned immutable or 'latest')
  app.get<{
    Params: { id: string; version: string; '*': string };
  }>('/api/projects/:id/shared/:version/*', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const rawVer = (request.params.version ?? '').trim().toLowerCase();
    let version: number | 'latest';
    if (rawVer === 'latest') {
      version = 'latest';
    } else if (/^\d+$/.test(rawVer) && Number(rawVer) >= 1) {
      version = Number(rawVer);
    } else {
      return reply.code(400).send({ error: '无效的共享资源版本号' });
    }

    const logicalPath = (request.params['*'] ?? '').trim().toLowerCase();
    if (!logicalPath || logicalPath.includes('..') || logicalPath.includes('\\')) {
      return reply.code(400).send({ error: '无效的共享资源路径' });
    }

    const resolved = resolveSharedAsset(app.db, project.id, logicalPath, version);
    if (!resolved) {
      return reply.code(404).send({ error: '共享资源不存在' });
    }

    const etag = `"${resolved.blobHash}"`;
    const cacheControl =
      version === 'latest'
        ? 'private, no-cache'
        : 'private, max-age=31536000, immutable';

    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
      return reply
        .code(304)
        .header('ETag', etag)
        .header('Cache-Control', cacheControl)
        .header('Vary', 'Cookie, Authorization')
        .send();
    }

    reply
      .header('ETag', etag)
      .header('Cache-Control', cacheControl)
      .header('Vary', 'Cookie, Authorization')
      .header('X-Content-Type-Options', 'nosniff')
      .type(resolved.mime);

    if (/^(?:text\/html|image\/svg\+xml|application\/xhtml\+xml)/i.test(resolved.mime)) {
      reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
    }

    // Server-side @layer project.shared wrapping for shared CSS (§2.5)
    if (resolved.asset.kind === 'css') {
      const css = new TextDecoder().decode(resolved.bytes);
      return reply.send(`@layer project.shared {\n${css}\n}`);
    }

    return reply.send(Buffer.from(resolved.bytes));
  });

  // 2. Atomic v2 package-local assets (assets/*). Same visibility as the page render route:
  // requirement scope from the review identity, and customers/guests only see confirmed packages.
  app.get<{
    Params: { id: string; pageId: string; '*': string };
    Querystring: { pkg?: string };
  }>('/api/projects/:id/review-pages/:pageId/v2/assets/*', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const relAsset = (request.params['*'] ?? '').trim();
    if (!relAsset || relAsset.includes('..') || relAsset.includes('\\')) {
      return reply.code(400).send({ error: '无效的资源路径' });
    }

    const snapshot = activeReviewSnapshot(app.db, project.id);
    const livePage = app.db
      .prepare('SELECT id, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.pageId, project.id) as { id: string; requirement_id: string } | undefined;
    const snapshotPage = snapshot
      ? snapshotRows(snapshot, 'pages').find((p) => p.id === request.params.pageId)
      : undefined;

    const actorInfo = resolveReviewActor(app.db, request, project.id, snapshot?.manifest.catalog);
    const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
    const draftsAllowed = canViewUnconfirmedDrafts(actorInfo, {
      requireAuth: options.requireAuth,
      guestSession,
      reviewHost: Boolean(request.reviewSiteProjectId),
    });
    const useSnapshot = Boolean(snapshot && (!draftsAllowed || !livePage));
    const page = useSnapshot ? snapshotPage : livePage;
    if (!page) return reply.code(404).send({ error: '页面不存在' });
    if (actorInfo.allowedRequirementIds && !actorInfo.allowedRequirementIds.has(String(page.requirement_id))) {
      return reply.code(403).send({ error: '无权查看该页面' });
    }
    // Exactly the package the page render shows this reader (resolvePagePackage); `?pkg=` may only name it.
    const source = resolvePagePackage(app.db, {
      projectId: project.id,
      pageId: String(page.id),
      snapshot: useSnapshot ? snapshot : undefined,
      draftsAllowed,
    });
    if (!source.ok) return reply.code(source.status).send({ error: source.error });
    const requestedPkg = request.query?.pkg?.trim();
    if (requestedPkg && requestedPkg !== source.packageId && !(draftsAllowed && isPagePackage(app.db, requestedPkg, project.id, String(page.id)))) {
      return reply.code(404).send({ error: '页面包不存在' });
    }
    const packageId = requestedPkg || source.packageId;

    const file = readPackageFile(app.db, packageId, `assets/${relAsset}`);
    if (!file) {
      return reply.code(404).send({ error: '页面资源不存在' });
    }

    const cacheControl = requestedPkg ? 'private, max-age=31536000, immutable' : 'private, no-cache';
    const etag = `"${file.blobHash}"`;
    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
      return reply
        .code(304)
        .header('ETag', etag)
        .header('Cache-Control', cacheControl)
        .header('Vary', 'Cookie, Authorization')
        .send();
    }

    return reply
      .header('ETag', etag)
      // Access depends on the reader (scope, guest link), so no shared cache may keep it; only a URL
      // naming its package is immutable, the bare URL follows the latest draft or confirmed package.
      .header('Cache-Control', cacheControl)
      .header('Vary', 'Cookie, Authorization')
      .header('X-Content-Type-Options', 'nosniff')
      .type(file.mime)
      .send(Buffer.from(file.bytes));
  });
}
