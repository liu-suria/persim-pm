import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MetricsResponse } from '@persim/shared';
import { inspectSqliteHealth, listRollingBackups } from '../../db/maintenance.js';
import { workbenchVersion } from '../../version.js';
import { dirname, join, resolve } from 'node:path';

/**
 * v2.7.10 observability.
 *
 * - Every request gets an id (honours a sane incoming `X-Request-Id`, e.g. from nginx) that is
 *   echoed in the response header and attached to every log line by Fastify's logger.
 * - 5xx responses never leak stack traces / SQL; they return the request id so users can
 *   report it and operators can grep the logs.
 * - `/api/metrics` (workbench admin only) exposes process, request, database and backup health
 *   as JSON or Prometheus text.
 */

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export function resolveRequestId(request: { headers: Record<string, unknown> }): string {
  const incoming = String(request.headers['x-request-id'] ?? '').trim();
  return REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
}

interface RouteStats {
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
}

const MAX_SAMPLES = 200;

export function createMetricsStore() {
  const startedAt = Date.now();
  const byStatus: Record<string, number> = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  const routes = new Map<string, RouteStats>();
  let total = 0;
  return {
    record(route: string, statusCode: number, ms: number) {
      total += 1;
      const cls = `${Math.floor(statusCode / 100)}xx`;
      byStatus[cls] = (byStatus[cls] ?? 0) + 1;
      let r = routes.get(route);
      if (!r) {
        if (routes.size > 500) return;
        r = { count: 0, errors: 0, totalMs: 0, maxMs: 0, samples: [] };
        routes.set(route, r);
      }
      r.count += 1;
      if (statusCode >= 500) r.errors += 1;
      r.totalMs += ms;
      r.maxMs = Math.max(r.maxMs, ms);
      r.samples.push(ms);
      if (r.samples.length > MAX_SAMPLES) r.samples.shift();
    },
    snapshot() {
      const p95 = (xs: number[]) => {
        if (xs.length === 0) return 0;
        const sorted = [...xs].sort((a, b) => a - b);
        return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      };
      const topRoutes = [...routes.entries()]
        .map(([route, r]) => ({
          route,
          count: r.count,
          errors: r.errors,
          avgMs: Math.round((r.totalMs / r.count) * 10) / 10,
          p95Ms: Math.round(p95(r.samples) * 10) / 10,
          maxMs: Math.round(r.maxMs * 10) / 10
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 30);
      return { startedAt, uptimeSec: Math.round((Date.now() - startedAt) / 1000), total, byStatus: { ...byStatus }, topRoutes };
    }
  };
}

function routeLabel(request: FastifyRequest): string {
  const url = (request.routeOptions as { url?: string } | undefined)?.url;
  return `${request.method} ${url ?? 'unmatched'}`;
}

export function registerObservability(app: FastifyInstance, options: { dbPath?: string }): void {
  const metrics = createMetricsStore();

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.addHook('onResponse', async (request, reply) => {
    metrics.record(routeLabel(request), reply.statusCode, reply.elapsedTime);
  });

  app.setErrorHandler((rawErr, request, reply) => {
    const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err, reqId: request.id }, 'unhandled error');
      return reply.code(status).send({ error: '服务器内部错误，请凭请求 ID 联系管理员', requestId: request.id });
    }
    // 4xx (validation, bad JSON, payload too large…): keep Fastify's shape, add the id.
    return reply.code(status).send({
      statusCode: status,
      code: (err as { code?: string }).code,
      error: STATUS_CODES[status] ?? 'Error',
      message: err.message,
      requestId: request.id
    });
  });

  app.get<{ Querystring: { format?: string } }>('/api/metrics', async (request, reply) => {
    const snap = metrics.snapshot();
    const mem = process.memoryUsage();
    const dbPath = options.dbPath;
    const disk = dbPath && dbPath !== ':memory:';
    const health = inspectSqliteHealth(app.db, dbPath);
    const newestBackup = disk ? listRollingBackups(join(dirname(resolve(dbPath!)), 'backups'))[0] : undefined;
    const body: MetricsResponse = {
      version: workbenchVersion,
      process: {
        uptimeSec: snap.uptimeSec,
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        node: process.version
      },
      requests: { total: snap.total, byStatus: snap.byStatus, topRoutes: snap.topRoutes },
      database: {
        walMode: health.walMode,
        dbSizeBytes: health.dbSizeBytes,
        walSizeBytes: health.walSizeBytes,
        backupCount: health.backupCount,
        newestBackupAt: newestBackup?.createdAt ?? null,
        newestBackupAgeSec: newestBackup ? Math.round((Date.now() - Date.parse(newestBackup.createdAt)) / 1000) : null
      }
    };
    if (request.query.format === 'prometheus') {
      const lines = [
        `suria_uptime_seconds ${body.process.uptimeSec}`,
        `suria_process_rss_bytes ${body.process.rssBytes}`,
        `suria_requests_total ${body.requests.total}`,
        ...Object.entries(body.requests.byStatus).map(([k, v]) => `suria_requests_by_class_total{class="${k}"} ${v}`),
        `suria_db_size_bytes ${body.database.dbSizeBytes}`,
        `suria_db_wal_size_bytes ${body.database.walSizeBytes}`,
        `suria_backup_count ${body.database.backupCount}`,
        `suria_backup_newest_age_seconds ${body.database.newestBackupAgeSec ?? -1}`
      ];
      return reply.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
    }
    return body;
  });
}
