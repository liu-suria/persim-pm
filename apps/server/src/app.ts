import { registerCoreDomainModules, registerIntegrationDomainModules } from './modules/registry.js';
import { workbenchVersion } from './version.js';
import { resolveTrustProxySetting } from './utils/request-origin.js';
import { registerObservability, resolveRequestId } from './modules/observability/index.js';
import { registerRateLimiting } from './utils/rate-limiter.js';
import { resolveRequireAuthDefault } from './config/startup-checks.js';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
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
import { verifyPersimDatabaseBeforeWrite } from './db/database-identity.js';
import { initSchema } from './db/schema.js';
import { seedDemoIfEmpty } from './db/seed.js';
import type { DomainProvisioningDeps } from './modules/domain-provisioning/routes.js';
import { registerPrototypeRuntime, tokenOnlyApi } from './modules/review/prototype-runtime.js';
import { drainMaterialAnalyses } from './modules/materials/analysis.js';
import { drainSnapshotWorkers } from './modules/review/snapshot-worker-runner.js';
import { drainPendingWebhookFlushes } from './modules/system/webhooks-and-updates.js';
import { routedPath } from './modules/isolation/route-policy.js';
import { registerHostIsolationGuard } from './modules/isolation/host-guard.js';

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
  registerPrototypeRuntime(app);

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

  const domainDeps = { dbPath, requireAuth, domainProvisioningDeps };
  await registerCoreDomainModules(app, domainDeps);

  await registerIntegrationDomainModules(app, domainDeps);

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
        !/^\/(?:api|assets|mcp|dev-mcp)(?:\/|$)/.test(path) &&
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
    await drainMaterialAnalyses();
    await drainSnapshotWorkers();
    await drainPendingWebhookFlushes();
    db.close();
  });

  return app;
}
