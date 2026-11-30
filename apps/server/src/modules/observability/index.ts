import { rollingBackupsDirectory } from '../../db/rolling-backup-layout.js';
import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MetricsResponse } from '@persim/shared';
import { inspectSqliteHealth, listRollingBackups } from '../../db/maintenance.js';
import { workbenchVersion } from '../../version.js';
import { existsSync, rmSync, statfsSync } from 'node:fs';
import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor } from '../../utils/actor.js';
import { systemLogBuffer } from './log-buffer.js';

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
    const label = routeLabel(request);
    metrics.record(label, reply.statusCode, reply.elapsedTime);
    if (reply.statusCode >= 500) {
      systemLogBuffer.push({
        level: 'error',
        reqId: String(request.id),
        method: request.method,
        route: label,
        statusCode: reply.statusCode,
        latencyMs: Math.round(reply.elapsedTime),
        message: `HTTP ${reply.statusCode} ${label}`,
      });
    } else if (reply.statusCode >= 400 || reply.elapsedTime >= 2000) {
      systemLogBuffer.push({
        level: 'warn',
        reqId: String(request.id),
        method: request.method,
        route: label,
        statusCode: reply.statusCode,
        latencyMs: Math.round(reply.elapsedTime),
        message: reply.elapsedTime >= 2000 ? `慢请求 ${Math.round(reply.elapsedTime)}ms ${label}` : `HTTP ${reply.statusCode} ${label}`,
      });
    }
  });

  app.setErrorHandler((rawErr, request, reply) => {
    const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err, reqId: request.id }, 'unhandled error');
      systemLogBuffer.push({
        level: 'error',
        reqId: String(request.id),
        method: request.method,
        route: routeLabel(request),
        statusCode: status,
        message: err.message || 'Unhandled server error',
      });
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
    const newestBackup = disk ? listRollingBackups(rollingBackupsDirectory(dbPath!))[0] : undefined;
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

  // v1.0.9: AI usage & fallback statistics (admin-only)
  app.get('/api/system/ai-usage', async () => {
    const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const summary = app.db
      .prepare(
        `SELECT
           COUNT(*) AS totalCalls,
           SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS okCalls,
           SUM(CASE WHEN status = 'fallback_ok' THEN 1 ELSE 0 END) AS fallbackCalls,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errorCalls,
           COALESCE(SUM(total_tokens), 0) AS totalTokens,
           COALESCE(AVG(latency_ms), 0) AS avgLatencyMs
         FROM ai_usage_logs
         WHERE created_at >= ?`
      )
      .get(cutoffIso) as {
      totalCalls: number;
      okCalls: number | null;
      fallbackCalls: number | null;
      errorCalls: number | null;
      totalTokens: number;
      avgLatencyMs: number;
    };

    const byModel = app.db
      .prepare(
        `SELECT
           model,
           COUNT(*) AS calls,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
           SUM(CASE WHEN status = 'fallback_ok' THEN 1 ELSE 0 END) AS fallbacks,
           COALESCE(SUM(total_tokens), 0) AS totalTokens,
           ROUND(COALESCE(AVG(latency_ms), 0), 0) AS avgLatencyMs
         FROM ai_usage_logs
         WHERE created_at >= ?
         GROUP BY model
         ORDER BY calls DESC
         LIMIT 20`
      )
      .all(cutoffIso);

    const recent = app.db
      .prepare(
        `SELECT id, project_id AS projectId, model, action, status, total_tokens AS totalTokens, latency_ms AS latencyMs, error_message AS errorMessage, created_at AS createdAt
         FROM ai_usage_logs
         ORDER BY created_at DESC
         LIMIT 30`
      )
      .all();

    return {
      summary: {
        totalCalls: Number(summary?.totalCalls ?? 0),
        okCalls: Number(summary?.okCalls ?? 0),
        fallbackCalls: Number(summary?.fallbackCalls ?? 0),
        errorCalls: Number(summary?.errorCalls ?? 0),
        totalTokens: Number(summary?.totalTokens ?? 0),
        avgLatencyMs: Math.round(Number(summary?.avgLatencyMs ?? 0)),
      },
      byModel,
      recent,
    };
  });

  // v1.0.9: Disk space, storage breakdown & orphan attachment cleanup (admin-only, async FS scan)
  const scanDirBytesAsync = async (dir: string): Promise<{ files: number; bytes: number }> => {
    if (!existsSync(dir)) return { files: 0, bytes: 0 };
    let files = 0;
    let bytes = 0;
    const walk = async (d: string) => {
      try {
        const entries = await readdir(d, { withFileTypes: true });
        for (const ent of entries) {
          const full = join(d, ent.name);
          if (ent.isDirectory()) await walk(full);
          else if (ent.isFile()) {
            const st = await stat(full);
            files++;
            bytes += st.size;
          }
        }
      } catch {
        // ignore unreadable entries
      }
    };
    await walk(dir);
    return { files, bytes };
  };

  const isManualCleanupProtected = (relPath: string): boolean => {
    try {
      return Boolean(
        app.db
          .prepare(
            `SELECT 1 FROM manual_cleanup_items
             WHERE relative_path = ? OR (kind = 'purge' AND instr(?, relative_path || '/') = 1)
             LIMIT 1`
          )
          .get(relPath, relPath)
      );
    } catch {
      return false;
    }
  };

  const hasNoSymlinkChain = async (rootReal: string, relSegments: string[]): Promise<boolean> => {
    let cur = rootReal;
    for (const seg of relSegments) {
      if (!seg || seg === '.' || seg === '..') return false;
      cur = join(cur, seg);
      const st = await lstat(cur);
      if (st.isSymbolicLink()) return false;
    }
    const realFinal = await realpath(cur);
    return realFinal === rootReal || realFinal.startsWith(`${rootReal}/`);
  };

  const scanOrphanAttachmentsAsync = async (dbPath: string | undefined) => {
    if (!dbPath || dbPath === ':memory:') {
      return {
        orphanFiles: [] as Array<{ path: string; relPath: string; rootReal: string; size: number; dev: number; ino: number }>,
        totalBytes: 0,
      };
    }
    const assetsRoot = resolveAssetsRootDir(dbPath);
    const privateRoot = join(dirname(assetsRoot), 'assets-private');

    const referencedRel = new Set<string>();
    const projectSlugs: string[] = [];
    try {
      const pRows = app.db.prepare('SELECT slug FROM projects').all() as Array<{ slug: string }>;
      for (const p of pRows) if (p.slug) projectSlugs.push(p.slug);
      const rows = app.db
        .prepare('SELECT storage_path FROM work_order_attachments WHERE storage_path IS NOT NULL')
        .all() as Array<{ storage_path: string }>;
      for (const r of rows) {
        if (r.storage_path) referencedRel.add(r.storage_path.replace(/^\/+/, ''));
      }
    } catch {
      return { orphanFiles: [], totalBytes: 0 };
    }

    const roots: Array<{ dir: string; real: string }> = [];
    for (const r of [privateRoot, assetsRoot]) {
      try {
        const st = await lstat(r);
        if (!st.isSymbolicLink() && st.isDirectory()) {
          roots.push({ dir: r, real: await realpath(r) });
        }
      } catch {
        // root does not exist yet
      }
    }

    const cutoff = Date.now() - 10 * 60 * 1000;
    const orphanFiles: Array<{ path: string; relPath: string; rootReal: string; size: number; dev: number; ino: number }> = [];
    let totalBytes = 0;

    const walk = async (rootReal: string, relSegments: string[]) => {
      try {
        if (!(await hasNoSymlinkChain(rootReal, relSegments))) return;
        const dirPath = join(rootReal, ...relSegments);
        const dirLstat = await lstat(dirPath);
        if (dirLstat.isSymbolicLink() || !dirLstat.isDirectory()) return;

        const entries = await readdir(dirPath, { withFileTypes: true });
        for (const ent of entries) {
          if (ent.isSymbolicLink()) continue;
          const nextSegs = [...relSegments, ent.name];
          const full = join(dirPath, ent.name);
          if (ent.isDirectory()) {
            await walk(rootReal, nextSegs);
          } else if (ent.isFile()) {
            const relPath = nextSegs.join('/');
            if (referencedRel.has(relPath) || isManualCleanupProtected(relPath)) continue;
            const st = await lstat(full);
            if (!st.isSymbolicLink() && st.isFile() && st.mtimeMs < cutoff) {
              orphanFiles.push({
                path: full,
                relPath,
                rootReal,
                size: st.size,
                dev: Number(st.dev),
                ino: Number(st.ino),
              });
              totalBytes += st.size;
            }
          }
        }
      } catch {
        // ignore unreadable entries
      }
    };

    for (const root of roots) {
      for (const slug of projectSlugs) {
        await walk(root.real, [slug, 'work-order-attachments']);
      }
    }
    return { orphanFiles, totalBytes };
  };

  app.get('/api/system/storage', async () => {
    const dbPath = options.dbPath;
    const isDisk = Boolean(dbPath && dbPath !== ':memory:');
    const dataDir = isDisk ? dirname(resolve(dbPath!)) : process.cwd();
    const health = inspectSqliteHealth(app.db, dbPath);

    let diskTotalBytes = 0;
    let diskFreeBytes = 0;
    try {
      const fsStat = statfsSync(dataDir);
      diskTotalBytes = Number(fsStat.blocks) * Number(fsStat.bsize);
      diskFreeBytes = Number(fsStat.bavail) * Number(fsStat.bsize);
    } catch {
      // statfs unavailable
    }

    const assetsRoot = isDisk ? resolveAssetsRootDir(dbPath!) : '';
    const privateAssetsRoot = isDisk ? join(dirname(assetsRoot), 'assets-private') : '';
    const [backupsStats, publicAssetsStats, privateAssetsStats, orphans] = await Promise.all([
      isDisk ? scanDirBytesAsync(rollingBackupsDirectory(dbPath!)) : Promise.resolve({ files: 0, bytes: 0 }),
      isDisk ? scanDirBytesAsync(assetsRoot) : Promise.resolve({ files: 0, bytes: 0 }),
      isDisk ? scanDirBytesAsync(privateAssetsRoot) : Promise.resolve({ files: 0, bytes: 0 }),
      scanOrphanAttachmentsAsync(dbPath),
    ]);
    const assetsStats = {
      files: publicAssetsStats.files + privateAssetsStats.files,
      bytes: publicAssetsStats.bytes + privateAssetsStats.bytes,
    };
    const freePct = diskTotalBytes > 0 ? Math.round((diskFreeBytes / diskTotalBytes) * 1000) / 10 : 100;

    return {
      disk: {
        totalBytes: diskTotalBytes,
        freeBytes: diskFreeBytes,
        freePct,
        lowSpaceAlert: diskTotalBytes > 0 && freePct < 15,
      },
      databaseBytes: health.dbSizeBytes + health.walSizeBytes + health.shmSizeBytes,
      backups: backupsStats,
      assets: assetsStats,
      orphans: {
        count: orphans.orphanFiles.length,
        bytes: orphans.totalBytes,
      },
    };
  });

  app.post('/api/system/storage/cleanup-orphans', async (request) => {
    const orphans = await scanOrphanAttachmentsAsync(options.dbPath);
    let removedCount = 0;
    let freedBytes = 0;
    for (const f of orphans.orphanFiles) {
      try {
        // Re-verify retention, DB reference, symlink-free chain, and file identity (dev/ino) right before unlinking
        if (
          app.db.prepare('SELECT 1 FROM work_order_attachments WHERE storage_path = ? LIMIT 1').get(f.relPath) ||
          isManualCleanupProtected(f.relPath)
        ) {
          continue;
        }
        const segs = f.relPath.split('/');
        if (!(await hasNoSymlinkChain(f.rootReal, segs))) continue;
        const st = await lstat(f.path);
        if (st.isSymbolicLink() || !st.isFile() || Number(st.dev) !== f.dev || Number(st.ino) !== f.ino) {
          continue;
        }
        rmSync(f.path, { force: true });
        removedCount++;
        freedBytes += f.size;
      } catch {
        // skip
      }
    }
    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.storage_cleanup_orphans',
      entityType: 'system_storage',
      entityId: 'global',
      payload: { removedCount, freedBytes },
    });
    return { ok: true, removedCount, freedBytes };
  });

  // v1.0.9: Live redacted system logs (admin-only)
  app.get<{ Querystring: { level?: string; q?: string; limit?: string } }>('/api/system/logs', async (request) => {
    const limit = Number(request.query.limit ?? 100);
    return {
      entries: systemLogBuffer.query({
        level: request.query.level,
        q: request.query.q,
        limit: Number.isFinite(limit) ? limit : 100,
      }),
    };
  });
}
