import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { privateFile, protectBackupDirectory } from '../../db/private-storage.js';
import { cleanupQueueStatus } from '../../db/cleanup-queue.js';
import { cleanExpiredAttachments } from '../work-orders/attachment-files.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { workbenchVersion } from '../../version.js';
import type { DbHealthResponse, DbMaintenanceResponse, SystemDiagnosticsResponse, SystemProxyTestResponse, SystemSettingsResponse } from '@persim/shared';
import { maskProxyUrl, outbound, readSystemProxyConfig, sanitizeProxyUrlForAudit, validateProxyUrl } from '../../utils/outbound.js';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getJournalMode, listTables } from '../../db/connection.js';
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
    }, HOUR_MS);
    interval.unref();
    app.addHook('onClose', async () => {
      clearInterval(interval);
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
        updates.push(['proxyUrl', validated]);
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
          DELETE FROM system_settings WHERE key GLOB 'push_channel:*' OR key IN ('proxyUrl', 'proxy_url');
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
