import type { FastifyInstance } from 'fastify';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import { readHead } from './heads.js';
import { recordedFrozenPackage } from './frozen-identity.js';
import { readPackage, readPackageFile } from './package-store.js';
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
    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
      return reply.code(304).header('ETag', etag).send();
    }

    const cacheControl =
      version === 'latest'
        ? 'no-cache'
        : 'public, max-age=31536000, immutable';

    reply
      .header('ETag', etag)
      .header('Cache-Control', cacheControl)
      .header('X-Content-Type-Options', 'nosniff')
      .type(resolved.mime);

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

    const page = app.db
      .prepare('SELECT id, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.pageId, project.id) as { id: string; requirement_id: string } | undefined;
    if (!page) return reply.code(404).send({ error: '页面不存在' });

    const snapshot = activeReviewSnapshot(app.db, project.id);
    const actorInfo = resolveReviewActor(app.db, request, project.id, snapshot?.manifest.catalog);
    if (actorInfo.allowedRequirementIds && !actorInfo.allowedRequirementIds.has(String(page.requirement_id))) {
      return reply.code(403).send({ error: '无权查看该页面' });
    }
    const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
    const draftsAllowed = canViewUnconfirmedDrafts(actorInfo, {
      requireAuth: options.requireAuth,
      guestSession,
      reviewHost: Boolean(request.reviewSiteProjectId),
    });
    // A formal review shows only the pages its active snapshot publishes (as the page render does).
    if (!draftsAllowed && snapshot && !snapshotRows(snapshot, 'pages').some(row => row.id === page.id)) {
      return reply.code(404).send({ error: '页面不在当前评审版本中' });
    }
    // Only packages versions recorded when they were finalized (recordedFrozenPackage), never one written onto a
    // version afterwards.
    const confirmed = (app.db
      .prepare(
        `SELECT package_id, content_hash, confirmed_at FROM milestones
         WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND package_id IS NOT NULL
         ORDER BY version DESC`
      )
      .all(project.id, page.id) as Array<{ package_id: string; content_hash: string; confirmed_at: string | null }>)
      .map(r => recordedFrozenPackage(app.db, r))
      .filter((id): id is string => Boolean(id));

    const requestedPkg = request.query?.pkg?.trim();
    let packageId: string | null = null;
    if (requestedPkg) {
      const pkg = readPackage(app.db, requestedPkg);
      if (pkg && pkg.page_id === page.id && pkg.project_id === project.id && (draftsAllowed || confirmed.includes(pkg.id))) {
        packageId = pkg.id;
      }
    } else if (draftsAllowed) {
      const head = readHead(app.db, page.id);
      packageId = head && head.project_id === project.id ? head.draft_package_id : null;
    } else {
      packageId = confirmed[0] ?? null;
    }

    if (!packageId) {
      return reply.code(404).send({ error: '页面包不存在' });
    }

    const file = readPackageFile(app.db, packageId, `assets/${relAsset}`);
    if (!file) {
      return reply.code(404).send({ error: '页面资源不存在' });
    }

    const etag = `"${file.blobHash}"`;
    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
      return reply.code(304).header('ETag', etag).send();
    }

    return reply
      .header('ETag', etag)
      // Access depends on the reader (scope, guest link), so no shared cache may keep it; only a URL
      // naming its package is immutable, the bare URL follows the latest draft or confirmed package.
      .header('Cache-Control', requestedPkg ? 'private, max-age=31536000, immutable' : 'private, no-cache')
      .header('Vary', 'Cookie, Authorization')
      .header('X-Content-Type-Options', 'nosniff')
      .type(file.mime)
      .send(Buffer.from(file.bytes));
  });
}
