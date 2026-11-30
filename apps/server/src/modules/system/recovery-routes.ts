import { rollingBackupsDirectory, AUTO_BACKUP_FILE_RE, companionDirectory } from '../../db/rolling-backup-layout.js';
import { deleteSystemSetting, deleteSystemSettingsByPrefix } from '../../utils/system-settings.js';
import { runTransaction } from '../../db/connection.js';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { privateFile } from '../../db/private-storage.js';
import { buildFullRecoveryArchive, extractAndVerifyRecoveryArchive, isGzipBuffer } from '../../db/recovery-archive.js';
import { formatBackupTimestamp, resolveBackupSchedule, runSqliteMaintenance } from '../../db/maintenance.js';
import { initSchema } from '../../db/schema.js';
import { runSchemaMigrations } from '../../db/migrations.js';
import { ensurePersimV1Baseline, PERSIM_SCHEMA_VERSION } from '../../db/v1-extensions.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { captureRecoveryFiles, verifyRecoveryFiles, verifyReferencedResources } from '../../db/recovery-files.js';
import { verifyRecoverySecrets } from '../../db/recovery-secrets.js';
import { applyStagedDatabase } from '../../db/restore-database.js';

export function registerRecoveryRoutes(app: FastifyInstance, dbPath?: string) {
  // Full-machine disaster recovery archive download (.tar.gz: SQLite + assets + assets-private + SHA-256 manifest)
  app.get('/api/system/full-backup-download', async (request, reply) => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'persim-fullbak-'));
    const tmpSqlite = join(tmpDir, 'database.sqlite');
    try {
      privateFile(tmpSqlite, true, true);
      app.db.exec(`VACUUM INTO '${tmpSqlite.replace(/'/g, "''")}'`);
      const files = join(tmpDir, 'files');
      const disk = dbPath && dbPath !== ':memory:';
      const copy = new DatabaseSync(tmpSqlite);
      try {
        captureRecoveryFiles(copy, disk ? dirname(resolve(dbPath)) : tmpDir, files, {materializeEmptyRoots:true});
        verifyReferencedResources(copy, files);
      } finally {
        copy.close();
      }
      const { archiveBuffer, manifest } = buildFullRecoveryArchive({
        sqliteBuffer: readFileSync(tmpSqlite),
        assetsDir: join(files, 'assets'),
        privateAssetsDir: join(files, 'assets-private')
      });
      const filename = `persim-full-backup-${formatBackupTimestamp(new Date())}.tar.gz`;
      logAudit(app.db, {
        actor: workbenchActor(request, undefined, 'admin'),
        action: 'system.full_backup_downloaded',
        entityType: 'system_database',
        entityId: filename,
        payload: { fileCount: manifest.files.length, sizeBytes: archiveBuffer.length }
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
    { bodyLimit: 176 * 1024 * 1024 },
    async (request, reply) => {
      const backupFilename = typeof request.body?.backupFilename === 'string' ? request.body.backupFilename.trim() : '';
      const rawBase64 = typeof request.body?.sqliteBase64 === 'string' ? request.body.sqliteBase64.trim() : '';
      if (!backupFilename && !rawBase64) {
        return reply.code(400).send({ error: '请提供要恢复的本地快照文件名或上传 .sqlite 备份文件' });
      }

      const tmpDir = mkdtempSync(join(tmpdir(), 'persim-restore-'));
      const stagedPath = join(tmpDir, 'restore-candidate.sqlite');
      const stagedFilesDir = join(tmpDir, 'restore-candidate.files');
      let includesResources = false;
      try {
        if (backupFilename) {
          if (!AUTO_BACKUP_FILE_RE.test(backupFilename)) {
            return reply.code(400).send({ error: '非法的备份文件名' });
          }
          if (!dbPath || dbPath === ':memory:') {
            return reply.code(400).send({ error: '内存数据库模式不支持从本地滚动备份文件恢复' });
          }
          const sourcePath = join(rollingBackupsDirectory(dbPath), backupFilename);
          if (!existsSync(sourcePath)) {
            return reply.code(404).send({ error: '未找到指定的本地备份快照' });
          }
          // Pin & stage both SQLite and its `.files` companion BEFORE pre-restore backup rotation runs
          copyFileSync(sourcePath, stagedPath);
          const sourceFilesDir = companionDirectory(sourcePath);
          if (existsSync(sourceFilesDir)) {
            includesResources = true;
            cpSync(sourceFilesDir, stagedFilesDir, { recursive: true });
          }
        } else {
          const cleaned = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
          if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
            return reply.code(400).send({ error: '上传文件 Base64 格式无效' });
          }
          const buf = Buffer.from(cleaned, 'base64');
          if (isGzipBuffer(buf)) {
            if (!dbPath || dbPath === ':memory:')
              return reply.code(400).send({ error: '完整灾备包需要磁盘数据库才能恢复资源目录' });
            // Full-machine `.tar.gz` recovery bundle: verify SHA-256 manifest before touching live state
            try {
              const extracted = extractAndVerifyRecoveryArchive(buf, stagedFilesDir);
              includesResources = true;
              copyFileSync(extracted.sqlitePath, stagedPath);
            } catch (arcErr) {
              return reply.code(400).send({
                error: arcErr instanceof Error ? arcErr.message : '灾备归档校验失败'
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
            return reply.code(400).send({
              error: '检测到脱敏导出快照（不含密码与密钥），为防止锁死管理员账号已拒绝直接还原，请使用完整备份快照'
            });
          }
          for (const reqTbl of ['users', 'projects', 'endpoints', 'requirements', 'pages', 'system_settings']) {
            if (!initialTables.includes(reqTbl)) {
              return reply.code(400).send({ error: `备份文件缺少核心数据表 ${reqTbl}，已拒绝恢复` });
            }
          }
          if (initialTables.includes('persim_meta')) {
            const verRow = stagedDb.prepare("SELECT value FROM persim_meta WHERE key = 'schema_version'").get() as
              { value?: string } | undefined;
            const srcVer = Number(verRow?.value ?? 0);
            if (Number.isFinite(srcVer) && srcVer > PERSIM_SCHEMA_VERSION) {
              return reply.code(400).send({
                error: `备份版本（schema v${srcVer}）高于当前系统（v${PERSIM_SCHEMA_VERSION}），请先升级系统后再恢复`
              });
            }
          }
          // Migrate staged copy through full schema history so legacy columns (e.g. project_scope_mode) are backfilled safely
          initSchema(stagedDb);
          runSchemaMigrations(stagedDb);
          ensurePersimV1Baseline(stagedDb);

          try {
            if (initialTables.includes('suria_recovery_meta')) {
              if (backupFilename) includesResources = true; // A local inventory can explicitly record two empty roots.
              verifyRecoveryFiles(
                stagedDb,
                stagedFilesDir,
                dbPath && dbPath !== ':memory:' ? dirname(resolve(dbPath)) : undefined
              );
            } else {
              verifyRecoverySecrets(stagedDb);
              if (includesResources) verifyReferencedResources(stagedDb, stagedFilesDir);
              else if (dbPath && dbPath !== ':memory:') verifyReferencedResources(stagedDb, dirname(resolve(dbPath)));
            }
          } catch (err) {
            return reply.code(400).send({ error: err instanceof Error ? err.message : '恢复校验失败' });
          }

          const liveHasUsers =
            ((app.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt?: number } | undefined)?.cnt ?? 0) > 0;
          if (liveHasUsers) {
            const adminRows = stagedDb
              .prepare("SELECT password_hash FROM users WHERE role = 'admin' AND disabled_at IS NULL")
              .all() as Array<{ password_hash?: string | null }>;
            const hasUsableAdmin = adminRows.some((r) => {
              const parts = String(r.password_hash ?? '').split('$');
              return (
                parts.length === 3 &&
                parts[0] === 'scrypt' &&
                Boolean(parts[1]) &&
                /^[a-fA-F0-9]{128}$/.test(parts[2] ?? '')
              );
            });
            if (!hasUsableAdmin) {
              return reply
                .code(400)
                .send({ error: '备份文件中缺少已启用且含有效 scrypt 凭证的管理员账号，已拒绝还原以防锁死系统' });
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

        const resources = dbPath && dbPath !== ':memory:' && includesResources ? { dbPath, stagedFilesDir } : undefined;
        const restoredTables = applyStagedDatabase(app.db, stagedPath, srcTables, resources);

        logAudit(app.db, {
          actor: workbenchActor(request, undefined, 'admin'),
          action: 'system.database_restored',
          entityType: 'system_database',
          entityId: 'global',
          payload: {
            source: backupFilename || 'uploaded-sqlite',
            restoredTables,
            safetyBackupFile: safetyBackupFile ?? null
          }
        });

        return {
          ok: true,
          restoredTables,
          safetyBackupFile: safetyBackupFile ?? null,
          message: `数据库恢复成功（已还原 ${restoredTables} 张数据表${safetyBackupFile ? `，恢复前已自动备份至 ${safetyBackupFile}` : ''}）`
        };
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );
  // 2. SQLite Online Backup via VACUUM INTO
  for (const url of ['/api/system/database-backup', '/api/system/backup'])
    app.get(url, async (_request, reply) => {
      const stamp = formatBackupTimestamp(new Date());
      const filename = `suria-v2-redacted-export-${stamp}.sqlite`;
      const tmpDir = mkdtempSync(join(tmpdir(), 'suria-redacted-'));
      const tmpFile = join(tmpDir, filename);

      try {
        privateFile(tmpFile, true, true);
        const escapedPath = tmpFile.replace(/'/g, "''");
        app.db.exec(`VACUUM INTO '${escapedPath}'`);
        // Only scrub the disposable export. Free pages can retain the old values until VACUUM.
        const backupDb = new DatabaseSync(tmpFile);
        try {
          runTransaction(backupDb, () => {
            backupDb.exec(`
          DROP TABLE IF EXISTS suria_recovery_meta;
          DROP TABLE IF EXISTS suria_recovery_files;
          DROP TABLE IF EXISTS suria_recovery_directories;
          CREATE TABLE IF NOT EXISTS suria_redacted_export(format_version INTEGER);
          INSERT INTO suria_redacted_export VALUES(1);
          DELETE FROM material_meeting_items;
          DELETE FROM material_strategy_reviews;
          DELETE FROM material_pins;
          DELETE FROM material_findings;
          DELETE FROM material_versions;
          DELETE FROM material_sources;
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
          DELETE FROM outbound_webhook_deliveries;
          DELETE FROM outbound_webhooks;
          DELETE FROM project_standard_overrides WHERE kind='member_push_channel';
        `);
            deleteSystemSettingsByPrefix(backupDb, 'push_channel:');
            for (const key of ['proxyUrl', 'proxy_url', 'offsiteBackupConfig']) deleteSystemSetting(backupDb, key);
          });
          backupDb.exec('VACUUM');
        } finally {
          backupDb.close();
        }
        const buffer = readFileSync(tmpFile);
        return reply
          .header(
            'X-Backup-Scope',
            'redacted-export; database-only; excludes=page-files,attachments,credentials,signing-key'
          )
          .header('Content-Type', 'application/octet-stream')
          .header('Content-Disposition', `attachment; filename="${filename}"`)
          .send(buffer);
      } finally {
        try {
          rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup errors
        }
      }
    });
}
