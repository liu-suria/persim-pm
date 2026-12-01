import { setRawSystemSetting, deleteSystemSetting } from '../../utils/system-settings.js';
import { resolveSystemSettings, stripTrailingSlash } from './site-settings.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { privateFile, protectBackupDirectory } from '../../db/private-storage.js';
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
import { gcUnreferencedProjectBlobs } from '../../utils/project-assets.js';
import { workbenchVersion } from '../../version.js';
import type { DbHealthResponse, DbMaintenanceResponse, SystemDiagnosticsResponse, SystemProxyTestResponse, SystemSettingsResponse } from '@persim/shared';
import { maskProxyUrl, outbound, readSystemProxyConfig, sanitizeProxyUrlForAudit, validateProxyUrl } from '../../utils/outbound.js';
import { requestHost, requestOrigin } from '../../utils/request-origin.js';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getJournalMode, listTables, runTransaction } from '../../db/connection.js';
import { dispatchOutboundWebhookEvent } from './webhooks-and-updates.js';
import { formatBackupTimestamp, databaseBackupInfo, inspectSqliteHealth, isBackupDue, isOffsiteCopyDue, resolveBackupSchedule, runSqliteMaintenance } from '../../db/maintenance.js';
import { registerRecoveryRoutes } from './recovery-routes.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import {
  normalizeScopeType,
  parseScopeIdsJson,
  resolveProjectRolePermissions
} from '../project-config/permissions.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review/guest-session.js';
import { workbenchActor } from '../../utils/actor.js';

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
      if (ticks % 6 === 0) {
        try {
          const assetsRoot = resolveAssetsRootDir(dbPath);
          const slugs = app.db
            .prepare('SELECT slug FROM projects WHERE deleted_at IS NULL')
            .all() as Array<{ slug: string }>;
          for (const { slug } of slugs) {
            if (!/^[a-zA-Z0-9_-]+$/.test(slug)) continue;
            const gc = runTransaction(app.db, () =>
              gcUnreferencedProjectBlobs(join(assetsRoot, slug), { dryRun: false })
            );
            if (gc.reclaimedBytes > 0) {
              app.log.info(
                { slug, orphans: gc.orphanFiles.length, reclaimedBytes: gc.reclaimedBytes },
                'scheduled .cas blob gc reclaimed space'
              );
            }
          }
        } catch (err) {
          app.log.error({ err }, 'scheduled .cas blob gc failed');
        }
      }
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
        for (const [key, value] of updates) {
          setRawSystemSetting(app.db,key,value,ts);
          const legacyKey = legacySnakeKeyMap[key];
          if (legacyKey) {
            deleteSystemSetting(app.db,legacyKey);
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

  registerRecoveryRoutes(app, dbPath);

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
