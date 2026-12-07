import type { FastifyInstance } from 'fastify';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import { readHead } from './heads.js';
import { readPackage, readPackageFile } from './package-store.js';
import { renderAtomicDocument, renderDeviceFrameShellHtml } from './render.js';
import { resolveSharedAsset } from './shared-assets.js';

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  return trimmed === etag || trimmed === `W/${etag}` || trimmed === '*';
}

/**
 * Registers Prototype v2 HTTP routes (§6.2):
 * - `GET /api/projects/:id/shared/:version/*` (ETag + `@layer project.shared` wrapping for CSS)
 * - `GET /api/projects/:id/review-pages/:pageId/v2/render` (`?view=&frame=bare|device&pkg=`)
 * - `GET /api/projects/:id/review-pages/:pageId/v2/assets/*` (`?pkg=`)
 */
export function registerPrototypeV2Routes(app: FastifyInstance): void {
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
    if (etagMatches(request.headers['if-none-match'], etag)) {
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

  // 2. Atomic v2 page render (?view=&frame=bare|device&pkg=)
  app.get<{
    Params: { id: string; pageId: string };
    Querystring: { view?: string; frame?: string; pkg?: string; frameId?: string };
  }>('/api/projects/:id/review-pages/:pageId/v2/render', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).type('text/plain').send(PROJECT_NOT_FOUND);

    const page = app.db
      .prepare('SELECT id, name FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.pageId, project.id) as { id: string; name: string } | undefined;
    if (!page) return reply.code(404).type('text/plain').send('页面不存在');

    const head = readHead(app.db, page.id);
    const requestedPkg = request.query?.pkg?.trim();
    let packageId: string | null = null;
    if (requestedPkg) {
      const pkg = readPackage(app.db, requestedPkg);
      if (!pkg || pkg.page_id !== page.id || pkg.project_id !== project.id || pkg.format_version !== 2) {
        return reply.code(404).type('text/plain').send('页面包不存在');
      }
      packageId = pkg.id;
    } else if (head) {
      packageId = head.draft_package_id;
    }

    if (!packageId) {
      return reply.code(404).type('text/plain').send('该页面尚未启用原子原型 v2');
    }

    const rendered = renderAtomicDocument(app.db, {
      projectId: project.id,
      pageId: page.id,
      packageId,
      viewKey: request.query?.view,
      mode: 'draft',
      frameId: request.query?.frameId,
    });

    if (request.query?.frame === 'device') {
      const qs = new URLSearchParams();
      if (rendered.viewKey) qs.set('view', rendered.viewKey);
      qs.set('frame', 'bare');
      if (requestedPkg) qs.set('pkg', requestedPkg);
      const iframeSrc = `/api/projects/${encodeURIComponent(project.id)}/review-pages/${encodeURIComponent(page.id)}/v2/render?${qs.toString()}`;
      const shellHtml = renderDeviceFrameShellHtml({
        title: page.name || page.id,
        iframeSrc,
        shell: rendered.shellProfile,
      });
      return reply
        .header('Cache-Control', 'no-store')
        .header('X-Content-Type-Options', 'nosniff')
        .type('text/html; charset=utf-8')
        .send(shellHtml);
    }

    return reply
      .header('Content-Security-Policy', rendered.csp)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('ETag', `"${rendered.packageHash}"`)
      .type('text/html; charset=utf-8')
      .send(rendered.html);
  });

  // 3. Atomic v2 package-local assets (assets/*)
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

    const head = readHead(app.db, request.params.pageId);
    const requestedPkg = request.query?.pkg?.trim();
    let packageId: string | null = null;
    if (requestedPkg) {
      const pkg = readPackage(app.db, requestedPkg);
      if (pkg && pkg.page_id === request.params.pageId && pkg.project_id === project.id) {
        packageId = pkg.id;
      }
    } else if (head && head.project_id === project.id) {
      packageId = head.draft_package_id;
    }

    if (!packageId) {
      return reply.code(404).send({ error: '页面包不存在' });
    }

    const file = readPackageFile(app.db, packageId, `assets/${relAsset}`);
    if (!file) {
      return reply.code(404).send({ error: '页面资源不存在' });
    }

    const etag = `"${file.blobHash}"`;
    if (etagMatches(request.headers['if-none-match'], etag)) {
      return reply.code(304).header('ETag', etag).send();
    }

    return reply
      .header('ETag', etag)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .type(file.mime)
      .send(Buffer.from(file.bytes));
  });
}
