import { retireAuthOffCredentials } from './modules/project-config/dev-token-routes.js';
import { workbenchVersion } from './version.js';
import { resolveTrustProxySetting } from './utils/request-origin.js';
import { registerObservability, resolveRequestId } from './modules/observability/index.js';
import { registerRateLimiting } from './utils/rate-limiter.js';
import { registerSessionManagementRoutes } from './modules/auth/sessions-routes.js';
import { registerPortableProjectRoutes } from './modules/projects/portable-bundle.js';
import { registerWebhooksAndUpdateRoutes } from './modules/system/webhooks-and-updates.js';
import { registerWorkbenchUserRoutes } from './modules/auth/users-routes.js';
import { registerWorkbenchStandardsRoutes } from './modules/workbench-standards/routes.js';
import { resolveRequireAuthDefault } from './utils/startup-checks.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyLoggerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import {
  getJournalMode,
  listTables,
  openDatabase
} from './db/connection.js';
import { verifyPersimDatabaseBeforeWrite } from './db/v1-extensions.js';
import { initSchema } from './db/schema.js';
import { seedDemoIfEmpty } from './db/seed.js';
import { registerAnnotationRoutes } from './modules/annotations/routes.js';
import { registerAnnotationClusterRoutes } from './modules/annotations/cluster-routes.js';
import { registerDocImportRoutes } from './modules/requirements/doc-import-routes.js';
import { registerDigestRoutes } from './modules/system/digest-routes.js';
import { registerAuditArchiveAndBudgetRoutes } from './modules/system/audit-and-budget-routes.js';
import { registerAiGovernanceRoutes } from './modules/ai-governance/routes.js';
import { registerBuiltinAiRoutes } from './modules/builtin-ai/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerDevGatewayRoutes } from './modules/dev-collab/dev-gateway.js';
import { registerDevCollabRoutes } from './modules/dev-collab/routes.js';
import {
  type DomainProvisioningDeps,
  registerDomainProvisioningRoutes
} from './modules/domain-provisioning/routes.js';
import { legacyContentPath, verifiedLegacyContent } from './utils/legacy-content.js';
import { recoverPageFileWrites } from './modules/drafts/page-files.js';
import { registerDraftRoutes } from './modules/drafts/routes.js';
import { registerFaviconRoutes } from './modules/favicon/routes.js';
import { registerPrototypeRuntime, tokenOnlyApi } from './modules/isolation/prototype-runtime.js';
import { routedPath } from './modules/isolation/route-policy.js';
import { registerHostIsolationGuard } from './modules/isolation/host-guard.js';
import { registerKnowledgeRoutes } from './modules/knowledge/routes.js';
import { registerMcpRoutes } from './modules/mcp/routes.js';
import { registerProductMcpServer } from './modules/mcp/server.js';
import { registerDevicePairingRoutes } from './modules/mcp/device-pairing.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { registerOpsRoutes } from './modules/ops/routes.js';
import { registerPageGraphRoutes } from './modules/page-graph/routes.js';
import { registerProjectConfigRoutes } from './modules/project-config/routes.js';
import { registerProjectRoutes } from './modules/projects/routes.js';
import { registerPromptRoutes } from './modules/prompts/routes.js';
import { registerPrototypeTemplateRoutes } from './modules/templates/routes.js';
import { registerUiLibraryRoutes } from './modules/ui-library/routes.js';
import { registerRequirementRoutes } from './modules/requirements/routes.js';
import { registerQaCasesRoutes } from './modules/requirements/qa-cases-routes.js';
import { registerCommandSearchRoutes } from './modules/search/command-search.js';
import {
  activeReviewSnapshot,
  snapshotFile,
  pinAssetUrls,
  snapshotRows
} from './modules/review/snapshot-content.js';
import { isPageFolderPath, mayReadLivePageFile, resolveReviewActor } from './modules/review/auth.js';
import { registerReviewRoutes } from './modules/review/routes.js';
import { registerVersionRoutes } from './modules/versions/routes.js';
import { registerAsyncJobRoutes } from './modules/jobs/service.js';
import { registerEndpointConsistencyRoutes } from './modules/endpoints/consistency-routes.js';
import { registerSkillsCatalogRoutes } from './modules/skills/routes.js';
import { registerAutopilotRoutes } from './modules/skills/autopilot.js';
import { registerManualRoutes } from './modules/manuals/routes.js';
import { registerLifecycleRoutes } from './modules/lifecycle/routes.js';
import { registerSearchRoutes } from './modules/search/routes.js';
import { registerSystemRoutes } from './modules/system/routes.js';
import { registerTodoRoutes } from './modules/todos/routes.js';
import { registerWorkOrderRoutes } from './modules/work-orders/routes.js';
import { isReviewAssetPath, resolveAssetsRootDir } from './utils/assets-root.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: DatabaseSync;
    /** v2.7.13: every route registered on this instance (method + url), for the route-policy coverage test. */
    registeredRoutes: Array<{ method: string; url: string }>;
    /** Whether workbench sign-in is enforced; credentials minted while it is off are marked. */
    authRequired: boolean;
  }
  interface FastifyRequest {
    reviewSiteProjectId?: string;
    /** v2.7.10: set for workbench users restricted to specific projects. */
    workbenchProjectScope?: Set<string>;
    /** v2.7.12: role of the signed-in workbench user (set only when auth is on). */
    workbenchRole?: string;
    /** v2.7.14: the signed-in workbench user (set only when auth is on); use `workbenchActor()` for audit fields. */
    workbenchUser?: { id: string; username: string; displayName: string; role: string };
  }
}

function redactQueryTokens(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return url;
  const query = new URLSearchParams(url.slice(start + 1));
  const tokenKeys = [...new Set(query.keys())].filter(key => key.toLowerCase() === 'token');
  if (!tokenKeys.length) return url;
  for (const key of tokenKeys) query.set(key, '[REDACTED]');
  return url.slice(0, start + 1) + query.toString();
}

/**
 * Log-safe URL. Guest share links carry their credential in the path (/guest/<token>[/verify]):
 * the path is decoded and slash-normalised before matching, so an encoded spelling that the router
 * still resolves to the guest route (e.g. /%67uest/<token>) is redacted too.
 */
function logRequestUrl(rawUrl: string, routeTemplate?: string): string {
  const q = rawUrl.indexOf('?');
  const path = q < 0 ? rawUrl : rawUrl.slice(0, q);
  const query = q < 0 ? '' : rawUrl.slice(q);
  if (routeTemplate && /:token\b/.test(routeTemplate)) {
    return redactQueryTokens(routeTemplate.replace(/:token\b/g, '[REDACTED]') + query);
  }
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // keep the raw path
  }
  const normalised = decoded.replace(/\/{2,}/g, '/');
  const guest = /^\/guest\/[^/]+(\/.*)?$/i.exec(normalised);
  if (guest) return redactQueryTokens('/guest/[REDACTED]' + (guest[1] ?? '') + query);
  return redactQueryTokens(rawUrl);
}

function serializeLogRequest(req: FastifyRequest) {
  return {
    method: req.method,
    url: logRequestUrl(req.raw.url ?? '', req.routeOptions?.url),
    version: req.headers['accept-version']?.toString(),
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort
  };
}

export interface CreateAppOptions {
  dbPath?: string;
  staticDir?: string;
  seedDemo?: boolean;
  logger?: boolean | FastifyLoggerOptions;
  requireAuth?: boolean;
  domainProvisioningDeps?: Partial<DomainProvisioningDeps>;
}

export async function createApp(options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const {
    dbPath = resolve(process.cwd(), 'data', 'suria-v2.db'),
    staticDir,
    seedDemo = false,
    logger = false,
    requireAuth = resolveRequireAuthDefault(),
    domainProvisioningDeps
  } = options;

  verifyPersimDatabaseBeforeWrite(dbPath);
  const db = openDatabase(dbPath);
  initSchema(db);
  const assetsRootDir = resolveAssetsRootDir(dbPath);
  recoverPageFileWrites(db, assetsRootDir);
  if (seedDemo) {
    seedDemoIfEmpty(db);
  }

  const app = Fastify({
    logger: logger && {
      ...(typeof logger === 'object' ? logger : {}),
      serializers: { req: serializeLogRequest }
    },
    trustProxy: resolveTrustProxySetting(),
    genReqId: request => resolveRequestId(request as unknown as { headers: Record<string, unknown> })
  });
  // Allow empty JSON bodies (e.g. DELETE / bodyless POST with Content-Type: application/json)
  // instead of rejecting with 400 FST_ERR_CTP_EMPTY_JSON_BODY.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const raw = typeof body === 'string' ? body.trim() : '';
    if (!raw) {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      const parseErr = err instanceof Error ? err : new Error('Invalid JSON payload');
      (parseErr as Error & { statusCode?: number }).statusCode = 400;
      done(parseErr);
    }
  });
  app.decorate('db', db);
  const registeredRoutes: Array<{ method: string; url: string }> = [];
  app.decorate('registeredRoutes', registeredRoutes);
  app.decorate('authRequired', requireAuth);
  app.addHook('onRoute', route => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) registeredRoutes.push({ method: String(method).toUpperCase(), url: route.url });
  });
  registerObservability(app, { dbPath });
  registerRateLimiting(app);

  await app.register(cors, {
    // The bundled clients (including Vite) use same-origin URLs. Sandbox assets
    // carry a separate read capability and opt into credential-free CORS below.
    delegator(request, callback) {
      const explicitTokenApi = tokenOnlyApi(routedPath(request)) && request.headers.origin !== 'null';
      callback(null, {
        origin: explicitTokenApi ? '*' : false,
        credentials: false,
        methods: ['GET', 'HEAD', 'POST', 'PATCH'],
        allowedHeaders: ['Authorization', 'Content-Type']
      });
    }
  });
  await app.register(cookie);

  // Host-pinned Formal Review Site stealth isolation (runs before auth & routes)
  registerHostIsolationGuard(app);
  registerPrototypeRuntime(app, dbPath);

  app.get('/api/health', async () => {
    const journalMode = getJournalMode(app.db);
    const tables = listTables(app.db);
    return {
      ok: true,
      version: workbenchVersion,
      mode: 'single-process-multi-tenant',
      wal: journalMode === 'wal',
      tables: tables.length
    };
  });

  await registerAuthRoutes(app, { requireAuth });
  if (requireAuth) retireAuthOffCredentials(app.db);
  await registerWorkbenchUserRoutes(app);
  await registerWorkbenchStandardsRoutes(app);
  await registerSystemRoutes(app, { dbPath });
  await registerSessionManagementRoutes(app);
  await registerPortableProjectRoutes(app);
  await registerWebhooksAndUpdateRoutes(app);
  await registerDigestRoutes(app);
  await registerAuditArchiveAndBudgetRoutes(app);
  await registerNotificationRoutes(app);
  await registerOpsRoutes(app, { dbPath });
  await registerFaviconRoutes(app);
  await registerProjectRoutes(app);
  await registerDomainProvisioningRoutes(app, { provisionDeps: domainProvisioningDeps });
  await registerProjectConfigRoutes(app);
  await registerKnowledgeRoutes(app);
  await registerPromptRoutes(app);
  await registerPrototypeTemplateRoutes(app);
  await registerUiLibraryRoutes(app);
  await registerRequirementRoutes(app, { dbPath });
  await registerDocImportRoutes(app);
  await registerPageGraphRoutes(app, requireAuth, assetsRootDir);
  await registerDraftRoutes(app, { dbPath });
  await registerSearchRoutes(app);
  await registerTodoRoutes(app);
  await registerWorkOrderRoutes(app, { dbPath });
  await registerAiGovernanceRoutes(app, { dbPath });
  await registerAnnotationRoutes(app);
  await registerAnnotationClusterRoutes(app);
  await registerReviewRoutes(app, { dbPath, requireAuth });
  await registerVersionRoutes(app);
  registerAsyncJobRoutes(app);
  await registerEndpointConsistencyRoutes(app);
  await registerSkillsCatalogRoutes(app);
  await registerAutopilotRoutes(app);
  await registerManualRoutes(app);
  await registerLifecycleRoutes(app);

  // Serve deduplicated static project assets (CSS/JS/images referenced by prototypes)
  const ASSET_MIME: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.html': 'text/html; charset=utf-8'
  };
  app.get<{ Params: { projectSlug: string; '*': string } }>(
    '/project-assets/:projectSlug/*',
    async (request, reply) => {
      const slug = request.params.projectSlug.replace(/[^a-zA-Z0-9_-]/g, '');
      const raw = (request.params['*'] ?? '').replace(/^\/+/, '');
      // Reject non-canonical spellings (`./pages/…`, `pages//…`): the page-scope check below keys on
      // the `pages/` prefix while resolve() would still reach the same file (also `Pages/` on a
      // case-insensitive volume).
      const head = raw.split('/')[0]!;
      if (!slug || !raw || raw.includes('..') || raw.includes('\\') || raw.split('/').some(seg => seg === '' || seg === '.') ||
        (/^(?:pages|__review)$/i.test(head) && !/^(?:pages|__review)$/.test(head))) {
        return reply.code(400).send({ error: 'Invalid asset path' });
      }
      // Authorise and read the same normalised path: `./pages/x` or `pages//x` must not skip the
      // page checks below and still resolve to that page's file on disk.
      const rel = posix.normalize(raw);
      if (rel === '.' || rel.startsWith('/')) return reply.code(400).send({ error: 'Invalid asset path' });
      const pin = /^__review\/([^/]+)\/(.+)$/.exec(rel);
      const projectRow = app.db.prepare('SELECT id FROM projects WHERE slug=?').get(slug);
      if (!projectRow || (request.reviewSiteProjectId && request.reviewSiteProjectId !== projectRow.id))
        return reply.code(404).send({error:'Project not found'});
      const projectId = String(projectRow.id);
      const filePath = pin ? pin[2] : rel;
      if (!isReviewAssetPath(filePath)) return reply.code(404).send({ error: 'Asset not found' });
      if (request.workbenchProjectScope && !request.workbenchProjectScope.has(projectId))
        return reply.code(403).send({ error: '当前账号无权访问该项目' });
      const snap = activeReviewSnapshot(app.db, projectId);
      // Same version selection as the page-local asset route: with an active snapshot, everyone
      // except a workbench session on the workbench host reads the published snapshot.
      const fromSnapshot = Boolean(
        pin || (snap && (request.reviewSiteProjectId || !resolveReviewActor(app.db, request, projectId).workbenchSession))
      );
      // Case-insensitive: the asset volume may open `Pages/<id>/…` as the same page folder.
      const pageFile = isPageFolderPath(filePath);
      if (pageFile && !fromSnapshot) {
        const [, id = '', ...inPage] = filePath.split('/');
        const page = app.db.prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=? AND deleted_at IS NULL').get(projectId,id);
        const scope = resolveReviewActor(app.db,request,projectId).allowedRequirementIds;
        if (!page || (scope && !scope.has(String(page.requirement_id)))) return reply.code(404).send({error:'Page asset not found'});
        // Live page files are unconfirmed: same version rule as the formal render entry.
        if (!mayReadLivePageFile(app.db, request, projectId, String(id), inPage.join('/'), requireAuth, assetsRootDir))
          return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
      }
      if (fromSnapshot) {
        if (!snap || (pin && pin[1] !== snap.id)) return reply.code(409).send({ error: '评审快照已切换，请刷新' });
        const file = filePath;
        if (pageFile) {
          const pg = snapshotRows(snap, 'pages').find((p) => p.id === file.split('/')[1]);
          const scope = resolveReviewActor(app.db, request, projectId, snap.manifest.catalog).allowedRequirementIds;
          if (!pg || (scope && !scope.has(String(pg.requirement_id))))
            return reply.code(404).send({ error: 'Page asset not found' });
        }
        let bytes = snapshotFile(app.db, snap.id, 'assets/' + file);
        if (!bytes) {
          const canonical = legacyContentPath(file);
          if (canonical) bytes = verifiedLegacyContent(canonical,snapshotFile(app.db,snap.id,'assets/'+canonical));
        }
        if (!bytes) return reply.code(404).send({ error: '快照未包含此资源' });
        const mime = ASSET_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
        return reply
          .type(mime)
          .header('Cache-Control', 'no-store')
          .send(/javascript|css|html/.test(mime) ? pinAssetUrls(bytes.toString(), slug, snap.id) : bytes);
      }
      const projectRoot = resolve(assetsRootDir, slug);
      const target = resolve(projectRoot, rel);
      let bytes: Buffer | undefined;
      let mtimeMs = 0;
      if (target.startsWith(projectRoot + '/') && existsSync(target) && realpathSync(target) === resolve(realpathSync(projectRoot), rel)) {
        const st = statSync(target);
        if (st.isFile()) { bytes = readFileSync(target); mtimeMs = st.mtimeMs; }
      }
      if (!bytes) {
        const canonical = legacyContentPath(rel);
        if (canonical) {
          const shared = resolve(projectRoot,canonical);
          if (existsSync(shared) && realpathSync(shared) === resolve(realpathSync(projectRoot), canonical)) {
            const st = statSync(shared);
            if (st.isFile()) { bytes = verifiedLegacyContent(canonical,readFileSync(shared)); mtimeMs = st.mtimeMs; }
          }
        }
      }
      if (!bytes) return reply.code(404).send({error:'Asset not found'});
      const mime = ASSET_MIME[extname(target).toLowerCase()] ?? 'application/octet-stream';
      const isHashedAsset = /(?:^|[/-])[a-f0-9]{16,64}\.(?:js|css|svg|png|jpe?g|webp|woff2?)$/i.test(rel);
      // Size + mtime + path: an in-place rewrite with identical length must not yield a stale 304.
      const etag = `W/"${bytes.length.toString(16)}-${Math.floor(mtimeMs).toString(16)}-${createHash('sha1').update(rel).digest('base64url').slice(0, 12)}"`;
      if (request.headers['if-none-match'] === etag) {
        return reply
          .code(304)
          .header('ETag', etag)
          .header('Cache-Control', isHashedAsset ? 'private, max-age=31536000, immutable' : 'private, max-age=60, must-revalidate')
          .send();
      }
      return reply
        .header('Content-Type', mime)
        .header('ETag', etag)
        .header('Cache-Control', isHashedAsset ? 'private, max-age=31536000, immutable' : 'private, max-age=60, must-revalidate')
        .send(bytes);
    }
  );
  await registerDevCollabRoutes(app);
  await registerDevGatewayRoutes(app);
  await registerBuiltinAiRoutes(app, { assetsRootDir });
  await registerQaCasesRoutes(app);
  await registerCommandSearchRoutes(app);
  await registerMcpRoutes(app);
  await registerProductMcpServer(app, { dbPath });
  await registerDevicePairingRoutes(app);

  if (staticDir && existsSync(staticDir)) {
    const resolvedStatic = resolve(staticDir);
    await app.register(fastifyStatic, {
      root: resolvedStatic,
      prefix: '/',
      // Resolve assets when requested so a running instance can serve a staged build.
      wildcard: true,
      dotfiles: 'deny',
      cacheControl: false,
      etag: false,
      lastModified: false,
      // @fastify/static 10 passes the Fastify reply (not the raw response) to setHeaders.
      setHeaders(reply, file) {
        if (file.endsWith('.html')) {
          reply.header('Content-Security-Policy', "frame-ancestors 'self'").header('X-Frame-Options', 'SAMEORIGIN');
        }
        const fingerprinted = /[-.][A-Za-z0-9_-]{8,}\.[^.]+$/.test(file) && !file.endsWith('.html');
        reply.header('Cache-Control', fingerprinted ? 'public, max-age=31536000, immutable' : 'no-store');
        reply.header('X-Content-Type-Options', 'nosniff');
      }
    });

    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split('?')[0];
      const isNavigation =
        (request.method === 'GET' || request.method === 'HEAD') &&
        (!request.headers.accept || /text\/html|\*\/\*/.test(request.headers.accept)) &&
        !/^\/(?:api|assets|project-assets|mcp|dev-mcp)(?:\/|$)/.test(path) &&
        !path.split('/').some(segment => segment.startsWith('.')) &&
        !extname(path);
      reply.header('Cache-Control', 'no-store');
      if (isNavigation && existsSync(join(resolvedStatic, 'index.html'))) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  } else {
    // Fastify's default API-only 404 logs the raw URL directly, outside the req serializer.
    app.setNotFoundHandler((request, reply) => {
      const message = `Route ${request.method}:${logRequestUrl(request.url)} not found`;
      request.log.info(message);
      return reply.code(404).send({ message, error: 'Not Found', statusCode: 404 });
    });
  }

  app.addHook('onClose', async () => {
    db.close();
  });

  return app;
}
