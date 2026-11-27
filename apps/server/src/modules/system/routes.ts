import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { AUTO_BACKUP_FILE_RE, privateFile, protectBackupDirectory } from '../../db/private-storage.js';
import { encryptSecretValue, isMasterKeyConfigured } from '../../utils/secret-box.js';
import {
  maskOffsiteBackupConfig,
  readOffsiteBackupConfig,
  readOffsiteBackupStatus,
  saveOffsiteBackupConfig,
  saveOffsiteBackupStatus,
  tryReadOffsiteBackupConfig,
  uploadToOffsiteTarget,
  type OffsiteBackupConfig,
} from './offsite-backup.js';
import { cleanupQueueStatus } from '../../db/cleanup-queue.js';
import { cleanExpiredAttachments } from '../work-orders/attachment-files.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { workbenchVersion } from '../../version.js';
import type { DbHealthResponse, DbMaintenanceResponse, SystemDiagnosticsResponse, SystemProxyTestResponse, SystemSettingsResponse } from '@persim/shared';
import { maskProxyUrl, outbound, readSystemProxyConfig, sanitizeProxyUrlForAudit, validateProxyUrl } from '../../utils/outbound.js';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getJournalMode, listTables, runTransaction } from '../../db/connection.js';
import { initSchema } from '../../db/schema.js';
import { runSchemaMigrations } from '../../db/migrations.js';
import { ensurePersimV1Baseline, PERSIM_SCHEMA_VERSION } from '../../db/v1-extensions.js';
import { dispatchOutboundWebhookEvent } from './webhooks-and-updates.js';
import { interruptActiveJobsInTx } from '../jobs/service.js';
import { buildFullRecoveryArchive, extractAndVerifyRecoveryArchive, isGzipBuffer } from '../../db/recovery-archive.js';
import { databaseBackupInfo, inspectSqliteHealth, isBackupDue, isOffsiteCopyDue, resolveBackupSchedule, runSqliteMaintenance } from '../../db/maintenance.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/routes.js';
import { DEFAULT_WORKBENCH_URL, resolveReviewSiteProject } from '../isolation/host-guard.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/routes.js';
import {
  normalizeScopeType,
  parseScopeIdsJson,
  resolveProjectRolePermissions
} from '../project-config/permissions.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review/routes.js';
import { workbenchActor } from '../../utils/actor.js';

const DEFAULT_PREVIEW_URL_TEMPLATE = '{workbenchUrl}/preview/{slug}';
const DEFAULT_SITE_NAME = '柿柿 AI · 产品工作台';

export interface SystemSettingsPayload {
  workbenchUrl: string;
  previewUrlTemplate: string;
  siteName: string;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function readSettingsMap(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare('SELECT key, value FROM system_settings')
    .all() as Array<{ key: string; value: string }>;
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }
  return map;
}

export function resolveSystemSettings(
  db: DatabaseSync,
  request: FastifyRequest
): SystemSettingsPayload {
  const map = readSettingsMap(db);

  let workbenchUrl = (map.get('workbenchUrl') ?? map.get('workbench_url') ?? '').trim();
  if (!workbenchUrl) {
    const envUrl = (process.env.SURIA_V2_PUBLIC_URL ?? '').trim();
    if (envUrl) {
      workbenchUrl = stripTrailingSlash(envUrl);
    } else {
      const host = requestHost(request);
      const proto = requestProto(request);
      if (host) {
        workbenchUrl = `${proto}://${host}`;
      } else {
        workbenchUrl = DEFAULT_WORKBENCH_URL;
      }
    }
  } else {
    workbenchUrl = stripTrailingSlash(workbenchUrl);
  }

  const previewUrlTemplate =
    (map.get('previewUrlTemplate') ?? map.get('preview_url_template') ?? '').trim() ||
    DEFAULT_PREVIEW_URL_TEMPLATE;
  const siteName =
    (map.get('siteName') ?? map.get('site_name') ?? '').trim() || DEFAULT_SITE_NAME;

  return {
    workbenchUrl,
    previewUrlTemplate,
    siteName
  };
}

function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

interface SiteContextProjectRow {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brand_color: string;
  logo_url: string | null;
  public_domain: string | null;
}

export async function registerSystemRoutes(
  app: FastifyInstance,
  options?: { dbPath?: string }
): Promise<void> {
  const dbPath = options?.dbPath;

  app.get<{ Querystring: { status?: string; after?: string; limit?: string } }>('/api/system/manual-cleanup', async (request, reply) => {
    const { status = 'pending', after = '0', limit = '100' } = request.query;
    const pageSize = Number(limit);
    if (!['pending', 'resolved', 'all'].includes(status) || !/^\d+$/.test(after) || !Number.isSafeInteger(Number(after)) ||
        !/^\d+$/.test(limit) || pageSize < 1 || pageSize > 200) {
      return reply.code(400).send({ error: '清单查询参数无效' });
    }
    const filter = status === 'all' ? '' : status === 'pending' ? 'AND disposition IS NULL' : 'AND disposition IS NOT NULL';
    const items = app.db.prepare(`SELECT id,kind,root,relative_path AS relativePath,source_id AS sourceId,reason,
      recorded_at AS recordedAt,disposition,resolved_at AS resolvedAt,resolved_by AS resolvedBy,note
      FROM manual_cleanup_items WHERE id>? ${filter} ORDER BY id LIMIT ?`).all(Number(after), pageSize + 1);
    const hasMore = items.length > pageSize;
    if (hasMore) items.pop();
    return { items, nextAfter: hasMore ? Number(items.at(-1)!.id) : null };
  });

  app.post<{ Params: { id: string }; Body: { disposition?: string; note?: string } }>(
    '/api/system/manual-cleanup/:id/resolve', async (request, reply) => {
      const { disposition, note } = request.body ?? {};
      if ((disposition !== 'retained' && disposition !== 'cleaned') || typeof note !== 'string' || !note.trim()) {
        return reply.code(400).send({ error: '请填写处理结果和核对记录' });
      }
      const result = app.db.prepare(`UPDATE manual_cleanup_items SET disposition=?,note=?,resolved_by=?,resolved_at=?
        WHERE id=? AND disposition IS NULL`).run(disposition, note.trim(), workbenchActor(request), nowIso(), request.params.id);
      if (!result.changes) return reply.code(409).send({ error: '记录不存在或已处理' });
      return { ok: true };
    }
  );

  // Background maintenance (v2.7.7): WAL checkpoint every 6h; a verified VACUUM INTO backup
  // whenever the newest one is older than SURIA_V2_BACKUP_INTERVAL_HOURS — checked hourly.
  if (dbPath && dbPath !== ':memory:') {
    const schedule = resolveBackupSchedule();
    if (schedule.copyDir) {
      try { protectBackupDirectory(schedule.copyDir); }
      catch (err) { app.log.error({ err }, 'cannot protect existing off-site backups'); }
    }
    const HOUR_MS = 60 * 60 * 1000;
    let ticks = 0;
    let shuttingDown = false;
    let activeCloudUpload: Promise<void> | null = null;
    const tick = (forceCheckpoint: boolean) => {
      try {
        const due = isBackupDue(dbPath, schedule.intervalHours);
        if (due || forceCheckpoint || (schedule.copyDir && schedule.intervalHours > 0 && isOffsiteCopyDue(dbPath,schedule.copyDir))) {
          const res = runSqliteMaintenance(app.db, dbPath, {
            createBackup: due,
            maxBackups: schedule.keep,
            copyDir: schedule.copyDir
          });
          if (res.offsite?.status === 'pending') app.log.error(res.offsite,'sqlite off-site delivery pending');
          if (res.backupFile) app.log.info({ backup: res.backupFile }, 'sqlite backup created');
        }
      } catch (err) {
        app.log.error({ err }, 'sqlite maintenance failed');
      }
    };
    const interval = setInterval(() => {
      try {
        cleanExpiredAttachments(app.db, resolveAssetsRootDir(dbPath));
      } catch (err) {
        app.log.error({ err }, 'attachment maintenance failed');
      }
      ticks += 1;
      tick(ticks % 6 === 0);
      // Scheduled cloud offsite backup check (v1.0.8)
      const cloudRead = tryReadOffsiteBackupConfig(app.db);
      const cloudCfg = cloudRead.config;
      if (cloudRead.ok && cloudCfg.enabled) {
        const cloudStatus = readOffsiteBackupStatus(app.db);
        const lastTs = cloudStatus.lastRunAt ? Date.parse(cloudStatus.lastRunAt) : 0;
        const intervalMs = Math.max(1, cloudCfg.intervalHours) * HOUR_MS;
        if (!shuttingDown && !activeCloudUpload && (!Number.isFinite(lastTs) || Date.now() - lastTs >= intervalMs)) {
          const uploadJob = (async () => {
            let tmpDir = '';
            const filename = `persim-pm-offsite-${formatBackupTimestamp(new Date())}-${randomBytes(3).toString('hex')}.sqlite`;
            try {
              tmpDir = mkdtempSync(join(tmpdir(), 'persim-cloud-sched-'));
              const tmpFile = join(tmpDir, filename);
              privateFile(tmpFile, true, true);
              app.db.exec(`VACUUM INTO '${tmpFile.replace(/'/g, "''")}'`);
              const payload = readFileSync(tmpFile);
              await uploadToOffsiteTarget(cloudCfg, filename, payload, 60000);
              if (!shuttingDown) {
                saveOffsiteBackupStatus(app.db, { lastRunAt: nowIso(), lastStatus: 'ok', lastFilename: filename, lastError: null });
                void dispatchOutboundWebhookEvent(app.db, 'backup.completed', { filename, sizeBytes: payload.length, scheduled: true });
              }
              app.log.info({ filename }, 'scheduled cloud offsite backup uploaded');
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!shuttingDown) {
                saveOffsiteBackupStatus(app.db, { lastRunAt: nowIso(), lastStatus: 'error', lastFilename: filename, lastError: msg });
                void dispatchOutboundWebhookEvent(app.db, 'backup.failed', { filename, error: msg, scheduled: true });
              }
              app.log.error({ err }, 'scheduled cloud offsite backup failed');
            } finally {
              if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
            }
          })().finally(() => {
            if (activeCloudUpload === uploadJob) activeCloudUpload = null;
          });
          activeCloudUpload = uploadJob;
        }
      }
    }, HOUR_MS);
    interval.unref();
    app.addHook('onClose', async () => {
      shuttingDown = true;
      clearInterval(interval);
      if (activeCloudUpload) {
        await activeCloudUpload.catch(() => {});
      }
    });
  }

  // 1. System Settings (Workbench-only; blocked on formal review hosts by host-guard)
  const buildSystemSettingsResponse = (request: FastifyRequest): SystemSettingsResponse => {
    const base = resolveSystemSettings(app.db, request);
    const isAdmin = !request.workbenchUser || request.workbenchUser.role === 'admin';
    if (!isAdmin) {
      return base;
    }
    const proxy = readSystemProxyConfig(app.db);
    return {
      ...base,
      proxyUrl: maskProxyUrl(proxy.proxyUrl),
      proxyConfigured: Boolean(proxy.proxyUrl),
      proxyForGithub: proxy.proxyForGithub,
    };
  };

  app.get('/api/system/settings', async request => {
    return buildSystemSettingsResponse(request);
  });

  app.patch<{
    Body: {
      workbenchUrl?: string;
      previewUrlTemplate?: string;
      siteName?: string;
      proxyUrl?: string;
      proxyForGithub?: boolean;
    };
  }>('/api/system/settings', async (request, reply) => {
    const body = request.body ?? {};
    const updates: Array<[string, string]> = [];
    const auditPayload: Record<string, unknown> = {};

    if (body.workbenchUrl !== undefined) {
      if (typeof body.workbenchUrl !== 'string') {
        return reply.code(400).send({ error: 'workbenchUrl must be a string' });
      }
      const trimmed = stripTrailingSlash(body.workbenchUrl.trim());
      if (trimmed && !/^https?:\/\/[^/\s]+/i.test(trimmed)) {
        return reply
          .code(400)
          .send({ error: 'workbenchUrl must be a valid http:// or https:// URL' });
      }
      updates.push(['workbenchUrl', trimmed]);
      auditPayload.workbenchUrl = trimmed;
    }

    if (body.previewUrlTemplate !== undefined) {
      if (typeof body.previewUrlTemplate !== 'string') {
        return reply.code(400).send({ error: 'previewUrlTemplate must be a string' });
      }
      const trimmed = body.previewUrlTemplate.trim();
      if (!trimmed) {
        return reply.code(400).send({ error: 'previewUrlTemplate cannot be empty' });
      }
      updates.push(['previewUrlTemplate', trimmed]);
      auditPayload.previewUrlTemplate = trimmed;
    }

    if (body.siteName !== undefined) {
      if (typeof body.siteName !== 'string') {
        return reply.code(400).send({ error: 'siteName must be a string' });
      }
      const trimmed = body.siteName.trim();
      if (!trimmed) {
        return reply.code(400).send({ error: 'siteName cannot be empty' });
      }
      updates.push(['siteName', trimmed]);
      auditPayload.siteName = trimmed;
    }

    if (body.proxyUrl !== undefined) {
      if (typeof body.proxyUrl !== 'string') {
        return reply.code(400).send({ error: 'proxyUrl must be a string' });
      }
      const trimmed = body.proxyUrl.trim();
      const existingProxy = readSystemProxyConfig(app.db).proxyUrl;
      if (!trimmed) {
        updates.push(['proxyUrl', '']);
        auditPayload.proxyUrl = '';
        auditPayload.proxyHasAuth = false;
      } else if (existingProxy && trimmed === maskProxyUrl(existingProxy)) {
        // Masked value echoed back unchanged — preserve existing stored proxy with credentials
      } else {
        if (trimmed.includes('****')) {
          return reply.code(400).send({ error: '修改代理地址或端口时请重新填写完整代理凭证，不要保留掩码 ****' });
        }
        let validated: string;
        try {
          validated = validateProxyUrl(trimmed);
        } catch (err) {
          return reply.code(400).send({ error: err instanceof Error ? err.message : '代理地址格式无效' });
        }
        updates.push(['proxyUrl', encryptSecretValue(validated)]);
        const safeAudit = sanitizeProxyUrlForAudit(validated);
        auditPayload.proxyUrl = safeAudit.origin;
        auditPayload.proxyHasAuth = safeAudit.hasAuth;
      }
    }

    if (body.proxyForGithub !== undefined) {
      if (typeof body.proxyForGithub !== 'boolean') {
        return reply.code(400).send({ error: 'proxyForGithub must be a boolean' });
      }
      updates.push(['proxyForGithub', body.proxyForGithub ? 'true' : 'false']);
      auditPayload.proxyForGithub = body.proxyForGithub;
    }

    if (updates.length > 0) {
      const legacySnakeKeyMap: Record<string, string> = {
        workbenchUrl: 'workbench_url',
        previewUrlTemplate: 'preview_url_template',
        siteName: 'site_name',
        proxyUrl: 'proxy_url',
        proxyForGithub: 'proxy_for_github',
      };
      const ts = nowIso();
      runTransaction(app.db, () => {
        const upsertStmt = app.db.prepare(
          `INSERT INTO system_settings (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        );
        const deleteLegacyStmt = app.db.prepare('DELETE FROM system_settings WHERE key = ?');
        for (const [key, value] of updates) {
          upsertStmt.run(key, value, ts);
          const legacyKey = legacySnakeKeyMap[key];
          if (legacyKey) {
            deleteLegacyStmt.run(legacyKey);
          }
        }

        logAudit(app.db, {
          actor: workbenchActor(request, undefined, 'admin'),
          action: 'system_settings.updated',
          entityType: 'system_settings',
          entityId: 'global',
          payload: auditPayload,
        });
      });
    }

    return buildSystemSettingsResponse(request);
  });

  app.post<{ Body: { proxyUrl?: string } }>('/api/system/proxy-test', async (request, reply) => {
    const hasProxyParam = request.body?.proxyUrl !== undefined;
    const rawIncoming = typeof request.body?.proxyUrl === 'string' ? request.body.proxyUrl.trim() : '';
    const existingProxy = readSystemProxyConfig(app.db).proxyUrl;
    let targetProxy = '';
    if (!hasProxyParam) {
      targetProxy = existingProxy;
    } else if (!rawIncoming) {
      targetProxy = '';
    } else if (existingProxy && rawIncoming === maskProxyUrl(existingProxy)) {
      targetProxy = existingProxy;
    } else if (rawIncoming.includes('****')) {
      return reply.code(400).send({ error: '修改代理地址或端口后请重新填写完整凭证后再测试' });
    } else {
      try {
        targetProxy = validateProxyUrl(rawIncoming);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '代理地址格式无效' });
      }
    }
    if (!targetProxy) {
      return reply.code(400).send({ error: '请先填写代理地址后再测试连通性' });
    }

    const start = Date.now();
    try {
      const res = await outbound.fetch(
        'https://api.github.com/zen',
        {
          method: 'GET',
          headers: { 'User-Agent': 'persim-pm-proxy-test/1.0' },
          signal: AbortSignal.timeout(8000),
        },
        { httpsOnly: true, proxyUrl: targetProxy, maxResponseBytes: 64 * 1024 }
      );
      const latencyMs = Date.now() - start;
      return {
        ok: res.ok,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? `代理连通成功（经代理访问 GitHub 返回 HTTP ${res.status}）`
          : `经代理访问 GitHub 返回 HTTP ${res.status}`,
      } satisfies SystemProxyTestResponse;
    } catch (err) {
      const latencyMs = Date.now() - start;
      return {
        ok: false,
        statusCode: null,
        latencyMs,
        message: err instanceof Error ? err.message : '代理连接失败',
      } satisfies SystemProxyTestResponse;
    }
  });

  // 2.5 Offsite Cloud Backup (S3 / COS / WebDAV) & Web One-Click Restore (v1.0.8)
  app.get('/api/system/offsite-backup', async () => {
    const cfg = readOffsiteBackupConfig(app.db);
    const status = readOffsiteBackupStatus(app.db);
    return {
      encryptionEnabled: isMasterKeyConfigured(),
      config: maskOffsiteBackupConfig(cfg),
      status,
    };
  });

  app.put<{ Body: Partial<OffsiteBackupConfig> }>('/api/system/offsite-backup', async (request, reply) => {
    const body = request.body ?? {};
    const existingRead = tryReadOffsiteBackupConfig(app.db);
    if (!existingRead.ok && existingRead.decryptFailed) {
      return reply.code(409).send({
        error: '云端异地备份的加密配置无法使用当前 PERSIM_MASTER_KEY 解密，已中止保存以保护原密文，请检查主密钥环境变量',
      });
    }
    const existing = existingRead.config;
    const preserve = (incoming: unknown, prev: string): string => {
      if (incoming === undefined) return prev;
      const s = String(incoming).trim();
      if (s === '****') return prev;
      return s;
    };
    const next: OffsiteBackupConfig = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled,
      provider: body.provider === 'webdav' ? 'webdav' : body.provider === 's3' ? 's3' : existing.provider,
      endpoint: body.endpoint !== undefined ? String(body.endpoint).trim() : existing.endpoint,
      region: body.region !== undefined ? String(body.region).trim() || 'ap-guangzhou' : existing.region,
      bucket: body.bucket !== undefined ? String(body.bucket).trim() : existing.bucket,
      prefix: body.prefix !== undefined ? String(body.prefix).trim() : existing.prefix,
      accessKeyId: preserve(body.accessKeyId, existing.accessKeyId),
      secretAccessKey: preserve(body.secretAccessKey, existing.secretAccessKey),
      webdavUrl: body.webdavUrl !== undefined ? String(body.webdavUrl).trim() : existing.webdavUrl,
      username: preserve(body.username, existing.username),
      password: preserve(body.password, existing.password),
      intervalHours:
        body.intervalHours !== undefined
          ? Math.max(1, Math.min(168, Number(body.intervalHours) || 24))
          : existing.intervalHours,
    };
    if (next.enabled) {
      if (next.provider === 's3' && (!next.endpoint || !next.bucket || !next.accessKeyId || !next.secretAccessKey)) {
        return reply.code(400).send({ error: '启用 S3/COS 异地备份前请填写 Endpoint、Bucket 与访问密钥' });
      }
      if (next.provider === 'webdav' && !next.webdavUrl) {
        return reply.code(400).send({ error: '启用 WebDAV 异地备份前请填写 WebDAV URL' });
      }
    }
    saveOffsiteBackupConfig(app.db, next);
    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.offsite_backup_updated',
      entityType: 'system_settings',
      entityId: 'offsiteBackupConfig',
      payload: { enabled: next.enabled, provider: next.provider, intervalHours: next.intervalHours },
    });
    return {
      ok: true,
      encryptionEnabled: isMasterKeyConfigured(),
      config: maskOffsiteBackupConfig(next),
      status: readOffsiteBackupStatus(app.db),
    };
  });

  app.post('/api/system/offsite-backup/test', async (_request, reply) => {
    const cfg = readOffsiteBackupConfig(app.db);
    const start = Date.now();
    try {
      const probe = Buffer.from(`persim-pm-probe:${nowIso()}\n`, 'utf8');
      const res = await uploadToOffsiteTarget(cfg, '.persim-probe.txt', probe, 10000);
      return {
        ok: true,
        statusCode: res.statusCode,
        latencyMs: Date.now() - start,
        message: `异地备份连接测试成功（HTTP ${res.statusCode}）`,
      };
    } catch (err) {
      return reply.code(200).send({
        ok: false,
        statusCode: null,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : '异地备份连接测试失败',
      });
    }
  });

  app.post('/api/system/offsite-backup/run', async (request, reply) => {
    const cfg = readOffsiteBackupConfig(app.db);
    const start = Date.now();
    const tmpDir = mkdtempSync(join(tmpdir(), 'persim-offsite-'));
    const stamp = formatBackupTimestamp(new Date());
    const uniq = randomBytes(3).toString('hex');
    const filename = `persim-pm-offsite-${stamp}-${uniq}.sqlite`;
    const tmpFile = join(tmpDir, filename);
    try {
      privateFile(tmpFile, true, true);
      app.db.exec(`VACUUM INTO '${tmpFile.replace(/'/g, "''")}'`);
      const payload = readFileSync(tmpFile);
      const uploaded = await uploadToOffsiteTarget(cfg, filename, payload, 60000);
      const status = {
        lastRunAt: nowIso(),
        lastStatus: 'ok' as const,
        lastFilename: filename,
        lastError: null,
      };
      saveOffsiteBackupStatus(app.db, status);
      void dispatchOutboundWebhookEvent(app.db, 'backup.completed', { filename, sizeBytes: payload.length });
      logAudit(app.db, {
        actor: workbenchActor(request, undefined, 'admin'),
        action: 'system.offsite_backup_run',
        entityType: 'system_settings',
        entityId: 'offsiteBackup',
        payload: { filename, sizeBytes: payload.length, statusCode: uploaded.statusCode },
      });
      return {
        ok: true,
        filename,
        sizeBytes: payload.length,
        latencyMs: Date.now() - start,
        status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : '异地备份上传失败';
      const status = {
        lastRunAt: nowIso(),
        lastStatus: 'error' as const,
        lastFilename: filename,
        lastError: message,
      };
      saveOffsiteBackupStatus(app.db, status);
      void dispatchOutboundWebhookEvent(app.db, 'backup.failed', { filename, error: message });
      return reply.code(502).send({ ok: false, error: message, status });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // Full-machine disaster recovery archive download (.tar.gz: SQLite + assets + assets-private + SHA-256 manifest)
  app.get('/api/system/full-backup-download', async (request, reply) => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'persim-fullbak-'));
    const tmpSqlite = join(tmpDir, 'database.sqlite');
    try {
      privateFile(tmpSqlite, true, true);
      app.db.exec(`VACUUM INTO '${tmpSqlite.replace(/'/g, "''")}'`);
      const sqliteBuffer = readFileSync(tmpSqlite);
      const isDisk = Boolean(dbPath && dbPath !== ':memory:');
      const assetsDir = isDisk ? resolveAssetsRootDir(dbPath!) : undefined;
      const privateAssetsDir = assetsDir ? join(dirname(assetsDir), 'assets-private') : undefined;
      const { archiveBuffer, manifest } = buildFullRecoveryArchive({
        sqliteBuffer,
        assetsDir,
        privateAssetsDir,
      });
      const filename = `persim-full-backup-${formatBackupTimestamp(new Date())}.tar.gz`;
      logAudit(app.db, {
        actor: workbenchActor(request, undefined, 'admin'),
        action: 'system.full_backup_downloaded',
        entityType: 'system_database',
        entityId: filename,
        payload: { fileCount: manifest.files.length, sizeBytes: archiveBuffer.length },
      });
      reply.header('Content-Type', 'application/gzip');
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      return reply.send(archiveBuffer);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  app.post<{ Body: { backupFilename?: string; sqliteBase64?: string } }>(
    '/api/system/database-restore',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const backupFilename = typeof request.body?.backupFilename === 'string' ? request.body.backupFilename.trim() : '';
      const rawBase64 = typeof request.body?.sqliteBase64 === 'string' ? request.body.sqliteBase64.trim() : '';
      if (!backupFilename && !rawBase64) {
        return reply.code(400).send({ error: '请提供要恢复的本地快照文件名或上传 .sqlite 备份文件' });
      }

      const tmpDir = mkdtempSync(join(tmpdir(), 'persim-restore-'));
      const stagedPath = join(tmpDir, 'restore-candidate.sqlite');
      const stagedFilesDir = join(tmpDir, 'restore-candidate.files');
      let hasStagedFiles = false;
      try {
        if (backupFilename) {
          if (!AUTO_BACKUP_FILE_RE.test(backupFilename)) {
            return reply.code(400).send({ error: '非法的备份文件名' });
          }
          if (!dbPath || dbPath === ':memory:') {
            return reply.code(400).send({ error: '内存数据库模式不支持从本地滚动备份文件恢复' });
          }
          const sourcePath = join(dirname(resolve(dbPath)), 'backups', backupFilename);
          if (!existsSync(sourcePath)) {
            return reply.code(404).send({ error: '未找到指定的本地备份快照' });
          }
          // Pin & stage both SQLite and its `.files` companion BEFORE pre-restore backup rotation runs
          copyFileSync(sourcePath, stagedPath);
          const sourceFilesDir = `${sourcePath}.files`;
          if (existsSync(sourceFilesDir)) {
            cpSync(sourceFilesDir, stagedFilesDir, { recursive: true });
            hasStagedFiles = true;
          }
        } else {
          const cleaned = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
          if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
            return reply.code(400).send({ error: '上传文件 Base64 格式无效' });
          }
          const buf = Buffer.from(cleaned, 'base64');
          if (isGzipBuffer(buf)) {
            // Full-machine `.tar.gz` recovery bundle: verify SHA-256 manifest before touching live state
            try {
              const extracted = extractAndVerifyRecoveryArchive(buf, stagedFilesDir);
              copyFileSync(extracted.sqlitePath, stagedPath);
              hasStagedFiles = true;
            } catch (arcErr) {
              return reply.code(400).send({
                error: arcErr instanceof Error ? arcErr.message : '灾备归档校验失败',
              });
            }
          } else {
            if (buf.length < 100 || buf.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
              return reply.code(400).send({ error: '上传文件不是有效的 SQLite 3 数据库或 .tar.gz 灾备归档' });
            }
            writeFileSync(stagedPath, buf);
          }
        }

        // Verify candidate integrity, reject redacted/newer schemas, migrate staged copy & check enabled admin
        let srcTables: string[] = [];
        const stagedDb = new DatabaseSync(stagedPath);
        try {
          const check = stagedDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
          if (check?.integrity_check !== 'ok') {
            return reply.code(400).send({ error: `备份文件完整性校验失败：${check?.integrity_check ?? 'corrupted'}` });
          }
          const initialRows = stagedDb
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
            .all() as Array<{ name: string }>;
          const initialTables = initialRows.map((r) => r.name);
          if (initialTables.includes('suria_redacted_export')) {
            return reply.code(400).send({ error: '检测到脱敏导出快照（不含密码与密钥），为防止锁死管理员账号已拒绝直接还原，请使用完整备份快照' });
          }
          for (const reqTbl of ['users', 'projects', 'endpoints', 'requirements', 'pages', 'system_settings']) {
            if (!initialTables.includes(reqTbl)) {
              return reply.code(400).send({ error: `备份文件缺少核心数据表 ${reqTbl}，已拒绝恢复` });
            }
          }
          if (initialTables.includes('persim_meta')) {
            const verRow = stagedDb.prepare("SELECT value FROM persim_meta WHERE key = 'schema_version'").get() as { value?: string } | undefined;
            const srcVer = Number(verRow?.value ?? 0);
            if (Number.isFinite(srcVer) && srcVer > PERSIM_SCHEMA_VERSION) {
              return reply.code(400).send({ error: `备份版本（schema v${srcVer}）高于当前系统（v${PERSIM_SCHEMA_VERSION}），请先升级系统后再恢复` });
            }
          }
          // Migrate staged copy through full schema history so legacy columns (e.g. project_scope_mode) are backfilled safely
          initSchema(stagedDb);
          runSchemaMigrations(stagedDb);
          ensurePersimV1Baseline(stagedDb);

          const liveHasUsers =
            ((app.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt?: number } | undefined)?.cnt ?? 0) > 0;
          if (liveHasUsers) {
            const adminRows = stagedDb
              .prepare("SELECT password_hash FROM users WHERE role = 'admin' AND disabled_at IS NULL")
              .all() as Array<{ password_hash?: string | null }>;
            const hasUsableAdmin = adminRows.some((r) => {
              const parts = String(r.password_hash ?? '').split('$');
              return parts.length === 3 && parts[0] === 'scrypt' && Boolean(parts[1]) && /^[a-fA-F0-9]{128}$/.test(parts[2] ?? '');
            });
            if (!hasUsableAdmin) {
              return reply.code(400).send({ error: '备份文件中缺少已启用且含有效 scrypt 凭证的管理员账号，已拒绝还原以防锁死系统' });
            }
          }
          const migratedRows = stagedDb
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
            .all() as Array<{ name: string }>;
          srcTables = migratedRows.map((r) => r.name);
        } finally {
          stagedDb.close();
        }

        // Create pre-restore safety snapshot honoring configured retention before mutating live database
        let safetyBackupFile: string | undefined;
        if (dbPath && dbPath !== ':memory:') {
          const schedule = resolveBackupSchedule();
          const pre = runSqliteMaintenance(app.db, dbPath, { createBackup: true, maxBackups: schedule.keep });
          safetyBackupFile = pre.backupFile;
        }

        // Never revive ephemeral sessions, trash views, ops exchange grants, pairing grants, or OAuth tokens
        const EPHEMERAL_AUTH_TABLES = new Set([
          'sessions',
          'project_trash_views',
          'ops_exchange_codes',
          'device_pairing_requests',
          'device_pairing_reviews',
          'device_pairing_decisions',
          'oauth_codes',
          'oauth_tokens',
          'outbound_webhook_deliveries',
        ]);

        const destTables = (
          app.db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
            .all() as Array<{ name: string }>
        ).map((r) => r.name);
        const destTableSet = new Set(destTables);
        const sharedTables = srcTables.filter((t) => destTableSet.has(t) && !EPHEMERAL_AUTH_TABLES.has(t));
        const escapedStaged = stagedPath.replace(/'/g, "''");

        const prevFk =
          ((app.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 1) === 1;
        let attached = false;
        let restoredTables = 0;

        try {
          app.db.exec('PRAGMA foreign_keys = OFF');
          app.db.exec(`ATTACH DATABASE '${escapedStaged}' AS restore_src`);
          attached = true;

          app.db.exec('BEGIN IMMEDIATE');
          try {
            // Suspend application-owned triggers inside the transaction so replay never mutates restored rows
            const existingTriggers = app.db
              .prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL")
              .all() as Array<{ name: string; sql: string }>;
            for (const trig of existingTriggers) {
              app.db.exec(`DROP TRIGGER IF EXISTS main."${trig.name.replace(/"/g, '""')}"`);
            }

            // Capture live max member session_version BEFORE clearing tables so repeated restores of the same backup remain strictly monotonic
            let liveMaxSessionVer = 0;
            if (destTableSet.has('project_members')) {
              try {
                const row = app.db
                  .prepare('SELECT COALESCE(MAX(session_version), 0) AS m FROM main.project_members')
                  .get() as { m?: number } | undefined;
                liveMaxSessionVer = Number(row?.m ?? 0);
              } catch {
                liveMaxSessionVer = 0;
              }
            }

            // Clear every destination table first to prevent stale orphan rows
            for (const table of destTables) {
              const safeTable = `"${table.replace(/"/g, '""')}"`;
              app.db.exec(`DELETE FROM main.${safeTable}`);
            }
            for (const table of sharedTables) {
              const safeTable = `"${table.replace(/"/g, '""')}"`;
              const destCols = (app.db.prepare(`PRAGMA main.table_info(${safeTable})`).all() as Array<{ name: string }>).map((c) => c.name);
              const srcCols = new Set(
                (app.db.prepare(`PRAGMA restore_src.table_info(${safeTable})`).all() as Array<{ name: string }>).map((c) => c.name)
              );
              const commonCols = destCols.filter((c) => srcCols.has(c));
              if (commonCols.length === 0) continue;
              const colList = commonCols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
              app.db.exec(`INSERT INTO main.${safeTable} (${colList}) SELECT ${colList} FROM restore_src.${safeTable}`);
              restoredTables++;
            }

            // Invalidate ALL pre-restore review member cookies (strictly monotonic even across repeated restores of the same backup)
            if (destTableSet.has('project_members')) {
              try {
                app.db
                  .prepare('UPDATE main.project_members SET session_version = MAX(COALESCE(session_version, 0), ?) + 1')
                  .run(liveMaxSessionVer);
              } catch {
                // ignore if column absent in legacy schema
              }
            }
            // Mark any imported unfinished background jobs in `async_jobs` interrupted so snapshot publishing is never stranded
            if (destTableSet.has('async_jobs')) {
              try {
                interruptActiveJobsInTx(app.db, 'database_restored', '数据库恢复导致后台任务中断，请重新发起');
              } catch {
                // ignore
              }
            }

            // Reinstall all triggers before committing
            for (const trig of existingTriggers) {
              app.db.exec(trig.sql);
            }

            const fkViolations = app.db.prepare('PRAGMA main.foreign_key_check').all();
            if (fkViolations.length > 0) {
              throw new Error(`备份数据存在 ${fkViolations.length} 条外键完整性冲突，已回滚恢复`);
            }
            app.db.exec('COMMIT');
          } catch (txErr) {
            app.db.exec('ROLLBACK');
            throw txErr;
          }
        } finally {
          if (attached) {
            try {
              app.db.exec('DETACH DATABASE restore_src');
            } catch {
              // ignore
            }
          }
          app.db.exec(`PRAGMA foreign_keys = ${prevFk ? 'ON' : 'OFF'}`);
        }

        // Restore staged `.files` companion (assets & assets-private) when present on disk
        if (hasStagedFiles && dbPath && dbPath !== ':memory:') {
          const dataRoot = dirname(resolve(dbPath));
          for (const sub of ['assets', 'assets-private']) {
            const srcSub = join(stagedFilesDir, sub);
            if (existsSync(srcSub)) {
              cpSync(srcSub, join(dataRoot, sub), { recursive: true, force: true });
            }
          }
        }

        logAudit(app.db, {
          actor: workbenchActor(request, undefined, 'admin'),
          action: 'system.database_restored',
          entityType: 'system_database',
          entityId: 'global',
          payload: { source: backupFilename || 'uploaded-sqlite', restoredTables, safetyBackupFile: safetyBackupFile ?? null },
        });

        return {
          ok: true,
          restoredTables,
          safetyBackupFile: safetyBackupFile ?? null,
          message: `数据库恢复成功（已还原 ${restoredTables} 张数据表${safetyBackupFile ? `，恢复前已自动备份至 ${safetyBackupFile}` : ''}）`,
        };
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );

  // 2. SQLite Online Backup via VACUUM INTO
  for (const url of ['/api/system/database-backup', '/api/system/backup']) app.get(url, async (_request, reply) => {
    const stamp = formatBackupTimestamp(new Date());
    const filename = `suria-v2-redacted-export-${stamp}.sqlite`;
    const tmpDir = mkdtempSync(join(tmpdir(), 'suria-redacted-'));
    const tmpFile = join(tmpDir,filename);

    try {
      privateFile(tmpFile,true,true);
      const escapedPath = tmpFile.replace(/'/g, "''");
      app.db.exec(`VACUUM INTO '${escapedPath}'`);
      // Only scrub the disposable export. Free pages can retain the old values until VACUUM.
      const backupDb = new DatabaseSync(tmpFile);
      try {
        backupDb.exec(`
          DROP TABLE IF EXISTS suria_recovery_meta;
          DROP TABLE IF EXISTS suria_recovery_files;
          CREATE TABLE IF NOT EXISTS suria_redacted_export(format_version INTEGER);
          INSERT INTO suria_redacted_export VALUES(1);
          DELETE FROM device_pairing_reviews;
          DELETE FROM device_pairing_decisions;
          DELETE FROM device_pairing_requests;
          DELETE FROM device_pairing_rate_limits;
          DELETE FROM device_credentials;
          DELETE FROM sessions;
          DELETE FROM oauth_codes;
          DELETE FROM oauth_tokens;
          DELETE FROM dev_tokens;
          DELETE FROM guest_links;
          UPDATE users SET password_hash='', totp_secret=NULL, totp_enabled_at=NULL;
          UPDATE project_members SET password_hash='';
          UPDATE integrations SET config_json='{}', enabled=0;
          DELETE FROM outbound_webhooks;
          DELETE FROM system_settings WHERE key GLOB 'push_channel:*' OR key IN ('proxyUrl', 'proxy_url', 'offsiteBackupConfig');
          DELETE FROM project_standard_overrides WHERE kind='member_push_channel';
          VACUUM;
        `);
      } finally {
        backupDb.close();
      }
      const buffer = readFileSync(tmpFile);
      return reply
        .header('X-Backup-Scope', 'redacted-export; database-only; excludes=page-files,attachments,credentials,signing-key')
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(buffer);
    } finally {
      try {
        rmSync(tmpDir, { recursive:true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  // 2.2 SQLite DB Health & Rolling Backups (Workbench-only; blocked on formal review hosts by host-guard)
  app.get('/api/system/db-health', async () => {
    return { ...inspectSqliteHealth(app.db, dbPath), ...databaseBackupInfo, cleanupQueue: cleanupQueueStatus(app.db) } satisfies DbHealthResponse;
  });

  app.post<{
    Body?: {
      createBackup?: boolean;
      maxBackups?: number;
    };
  }>('/api/system/db-maintenance', async request => {
    const body = request.body ?? {};
    const createBackup = body.createBackup === true;
    const maxBackups =
      typeof body.maxBackups === 'number' && Number.isFinite(body.maxBackups)
        ? body.maxBackups
        : undefined;

    const result = runSqliteMaintenance(app.db, dbPath ?? ':memory:', {
      createBackup,
      copyDir: resolveBackupSchedule().copyDir,
      maxBackups: maxBackups ?? resolveBackupSchedule().keep
    });

    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.db_maintenance',
      entityType: 'system_db',
      entityId: 'sqlite',
      payload: {
        createBackup,
        checkpointed: result.checkpointed,
        backupFile: result.backupFile ?? null,
        offsite: result.offsite,
        backupCount: result.backupCount
      }
    });

    return { ...result, ...databaseBackupInfo, cleanupQueue: cleanupQueueStatus(app.db) } satisfies DbMaintenanceResponse;
  });

  // 2.5 System Diagnostics (Workbench-only; blocked on formal review hosts by host-guard)
  app.get('/api/system/diagnostics', async () => {
    let dbSizeBytes = 0;
    if (dbPath && dbPath !== ':memory:') {
      try {
        dbSizeBytes = statSync(dbPath).size;
      } catch {
        dbSizeBytes = 0;
      }
    }

    const walMode = getJournalMode(app.db) === 'wal';
    const checkRows = app.db
      .prepare('PRAGMA quick_check')
      .all() as Array<{ quick_check?: string }>;
    const messages = checkRows.map(r => String(r.quick_check ?? '').trim()).filter(Boolean);
    const integrityMessage = messages.join('; ') || 'ok';
    const integrityOk = messages.length === 1 && messages[0].toLowerCase() === 'ok';
    const tablesCount = listTables(app.db).length;

    const countOf = (table: string): number => {
      const row = app.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as
        | { c: number }
        | undefined;
      return Number(row?.c ?? 0);
    };

    const boundDomainRows = app.db
      .prepare(
        `SELECT id, name, public_domain
         FROM projects
         WHERE public_domain IS NOT NULL AND TRIM(public_domain) != ''
         ORDER BY updated_at DESC, id DESC`
      )
      .all() as Array<{ id: string; name: string; public_domain: string }>;

    // Deep Project Doctor checks
    const doctorIntegrity = integrityOk ? 'ok' : integrityMessage;
    const orphanPagesRow = app.db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM pages p
         LEFT JOIN requirements r ON r.id = p.requirement_id
         WHERE r.id IS NULL`
      )
      .get() as { c: number } | undefined;
    const orphanPagesCount = Number(orphanPagesRow?.c ?? 0);

    const dupReqRows = app.db
      .prepare(
        `SELECT project_id, code, COUNT(*) AS c
         FROM requirements
         GROUP BY project_id, code
         HAVING COUNT(*) > 1
         ORDER BY c DESC, project_id ASC, code ASC`
      )
      .all() as Array<{ project_id: string; code: string; c: number }>;
    const duplicateRequirementCodes = dupReqRows.map(r => ({
      projectId: r.project_id,
      code: r.code,
      count: Number(r.c)
    }));

    const dupPageRows = app.db
      .prepare(
        `SELECT project_id, code, COUNT(*) AS c
         FROM pages
         GROUP BY project_id, code
         HAVING COUNT(*) > 1
         ORDER BY c DESC, project_id ASC, code ASC`
      )
      .all() as Array<{ project_id: string; code: string; c: number }>;
    const duplicatePageCodes = dupPageRows.map(r => ({
      projectId: r.project_id,
      code: r.code,
      count: Number(r.c)
    }));

    const trashedProjectsRow = app.db
      .prepare('SELECT COUNT(*) AS c FROM projects WHERE deleted_at IS NOT NULL')
      .get() as { c: number } | undefined;
    const trashedProjectsCount = Number(trashedProjectsRow?.c ?? 0);

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const staleOpenWoRow = app.db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM work_orders
         WHERE status IN ('open', 'in_progress') AND updated_at < ?`
      )
      .get(sevenDaysAgoIso) as { c: number } | undefined;
    const staleOpenWorkOrdersCount = Number(staleOpenWoRow?.c ?? 0);

    const doctor = {
      integrity: doctorIntegrity,
      orphanPagesCount,
      duplicateRequirementCodes,
      duplicatePageCodes,
      trashedProjectsCount,
      staleOpenWorkOrdersCount,
      healthy:
        doctorIntegrity === 'ok' &&
        orphanPagesCount === 0 &&
        duplicateRequirementCodes.length === 0
    };

    return {
      version: workbenchVersion,
      dbSizeBytes,
      walMode,
      integrityOk,
      integrityMessage,
      tablesCount,
      counts: {
        projects: countOf('projects'),
        requirements: countOf('requirements'),
        pages: countOf('pages'),
        milestones: countOf('milestones'),
        workOrders: countOf('work_orders'),
        prompts: countOf('prompt_templates'),
        rules: countOf('knowledge_rules'),
        members: countOf('project_members')
      },
      boundDomains: boundDomainRows.map(r => ({
        projectId: r.id,
        projectName: r.name,
        publicDomain: r.public_domain
      })),
      doctor
    } satisfies SystemDiagnosticsResponse;
  });

  // 3. Site Context (Workbench vs Formal Review Site; exempt from workbench auth)
  app.get<{
    Querystring: { mode?: string; projectId?: string; project?: string; guest?: string };
  }>('/api/site-context', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    // v2.7.14: accept the workbench-style ?project=<id or slug> next to the legacy ?projectId=.
    const requestedProject = (request.query.projectId || request.query.project || '').trim();
    const hostHeader = requestHost(request);
    const hostMatched = resolveReviewSiteProject(app.db, hostHeader);

    let matchedProject: SiteContextProjectRow | undefined;

    if (hostMatched) {
      matchedProject = app.db
        .prepare(
          `SELECT id, slug, name, company, summary, brand_color, logo_url, public_domain
           FROM projects WHERE id = ? AND deleted_at IS NULL`
        )
        .get(hostMatched.id) as unknown as SiteContextProjectRow | undefined;
    } else if (request.query.mode === 'formal-review' && requestedProject) {
      const pid = requestedProject;
      matchedProject = app.db
        .prepare(
          `SELECT id, slug, name, company, summary, brand_color, logo_url, public_domain
           FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL`
        )
        .get(pid, pid) as unknown as SiteContextProjectRow | undefined;
    }

    if (!matchedProject && requestedProject && request.query.mode === 'formal-review') return reply.code(404).send({ error: '项目不存在' });
    if (matchedProject) {
      const isGuestQuery = request.query.guest === '1' || request.query.guest === 'true';
      // Workbench session is ONLY honoured on the workbench host (e.g. pm.example.com/preview/:slug),
      // NEVER on project-dedicated public domains (e.g. demo.example.com) which strictly use member/guest auth.
      const workbenchSession =
        !hostMatched && !isGuestQuery
          ? resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])
          : null;
      const member = verifyMemberCookie(
        request.cookies?.[MEMBER_COOKIE_NAME],
        matchedProject.id
      );
      const memberRow = member
        ? (app.db
            .prepare(
              'SELECT role, enabled, can_view_prd, can_download_prd, scope_type, scope_ids_json FROM project_members WHERE id = ? AND project_id = ?'
            )
            .get(member.memberId, matchedProject.id) as
            | {
                role: string;
                enabled: number;
                can_view_prd: number;
                can_download_prd: number;
                scope_type?: string | null;
                scope_ids_json?: string | null;
              }
            | undefined)
        : undefined;
      const activeMember = !memberRow || !memberRow.enabled ? null : member;
      const activeRolePerms = workbenchSession
        ? resolveProjectRolePermissions(app.db, matchedProject.id, 'admin')
        : activeMember
          ? resolveProjectRolePermissions(
              app.db,
              matchedProject.id,
              memberRow?.role ?? activeMember.role
            )
          : null;
      const activeScopeType = activeMember
        ? normalizeScopeType(memberRow?.scope_type ?? activeMember.scopeType)
        : 'project';
      const activeScopeIds = activeMember
        ? memberRow?.scope_ids_json
          ? parseScopeIdsJson(memberRow.scope_ids_json)
          : activeMember.scopeIds
        : [];

      // Only activate guest session when URL explicitly carries ?guest=1 and neither workbench nor member session is active.
      // If a user visits the root formal review site (e.g. https://demo.example.com/) without ?guest=1,
      // clear any leftover suria_v2_guest cookie so they can log in with a member role!
      const guest =
        isGuestQuery && !workbenchSession && !activeMember
          ? verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], matchedProject.id)
          : null;
      if (!isGuestQuery && request.cookies?.[GUEST_COOKIE_NAME]) {
        reply.clearCookie(GUEST_COOKIE_NAME, { path: '/' });
      }

      const resolvedAuthType = workbenchSession
        ? ('workbench' as const)
        : activeMember
          ? ('member' as const)
          : guest
            ? ('guest' as const)
            : null;

      if (app.authRequired && !hostMatched) {
        if (!workbenchSession && !activeMember && !guest) return reply.code(401).send({ error: '请先登录' });
        const scope = workbenchSession && getWorkbenchProjectScope(app.db, workbenchSession.user);
        if (scope && !scope.has(matchedProject.id)) return reply.code(403).send({ error: '未授权的项目' });
      }
      return {
        mode: 'formal-review' as const,
        project: {
          id: matchedProject.id,
          slug: matchedProject.slug,
          name: matchedProject.name,
          company: resolvedAuthType || !app.authRequired ? matchedProject.company : '',
          description: resolvedAuthType || !app.authRequired ? matchedProject.summary : '',
          brandColor: matchedProject.brand_color,
          brandLogoUrl: matchedProject.logo_url,
          publicDomain: resolvedAuthType || !app.authRequired ? matchedProject.public_domain : null
        },
        authenticated: Boolean(workbenchSession || activeMember || guest),
        authType: resolvedAuthType,
        member: workbenchSession && activeRolePerms
          ? {
              id: workbenchSession.user.id,
              username: workbenchSession.user.username,
              displayName: workbenchSession.user.displayName || workbenchSession.user.username,
              role: 'admin',
              canViewPrd: true,
              canDownloadPrd: true,
              canViewStatus: activeRolePerms.canViewStatus,
              canViewStatusLogs: activeRolePerms.canViewStatusLogs,
              canChangeStatus: activeRolePerms.canChangeStatus,
              canEditSpec: true,
              allowedReviewStatuses: activeRolePerms.allowedReviewStatuses,
              allowedVersionStatuses: activeRolePerms.allowedVersionStatuses,
              canUseDevPrompt: activeRolePerms.canUseDevPrompt,
              promptMode: activeRolePerms.promptMode,
              canViewContracts: activeRolePerms.canViewContracts,
              canViewDevIssues: activeRolePerms.canViewDevIssues,
              scopeType: 'project' as const,
              scopeIds: []
            }
          : activeMember && activeRolePerms
            ? {
                id: activeMember.memberId,
                username: activeMember.username,
                displayName: activeMember.displayName,
                role: activeRolePerms.normalizedRole,
                canViewPrd: memberRow ? Boolean(memberRow.can_view_prd) : Boolean(activeMember.canViewPrd),
                canDownloadPrd: memberRow
                  ? Boolean(memberRow.can_download_prd)
                  : Boolean(activeMember.canDownloadPrd),
                canViewStatus: activeRolePerms.canViewStatus,
                canViewStatusLogs: activeRolePerms.canViewStatusLogs,
                canChangeStatus: activeRolePerms.canChangeStatus,
                canEditSpec: Boolean(activeRolePerms.canEditSpec),
                allowedReviewStatuses: activeRolePerms.allowedReviewStatuses,
                allowedVersionStatuses: activeRolePerms.allowedVersionStatuses,
                canUseDevPrompt: activeRolePerms.canUseDevPrompt,
                promptMode: activeRolePerms.promptMode,
                canViewContracts: activeRolePerms.canViewContracts,
                canViewDevIssues: activeRolePerms.canViewDevIssues,
                scopeType: activeScopeType,
                scopeIds: activeScopeIds
              }
            : null,
        guest: guest
          ? {
              linkId: guest.linkId,
              watermark: guest.watermark,
              allowPrdDownload: false,
              scopeType: guest.scopeType,
              scopeId: guest.scopeIds[0] ?? null
            }
          : null
      };
    }

    const settings = resolveSystemSettings(app.db, request);
    return {
      mode: 'workbench' as const,
      ...settings
    };
  });
}
