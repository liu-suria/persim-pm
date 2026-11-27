import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';

export const PERSIM_SCHEMA_VERSION = 100; // v1.0.0 baseline

const REQUIRED_LEGACY_TABLES = ['projects', 'requirements', 'pages', 'working_drafts', 'milestones'] as const;

const V1_EXTENSION_DDL = `
  CREATE TABLE IF NOT EXISTS persim_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS async_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
      'snapshot_publish',
      'snapshot_preflight',
      'snapshot_changelog',
      'snapshot_activate',
      'manual_generate'
    )),
    target_id TEXT,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    progress_pct INTEGER NOT NULL DEFAULT 0,
    stage_label TEXT NOT NULL DEFAULT '',
    payload_hash TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    result_json TEXT,
    error_code TEXT,
    error_text TEXT,
    error_details_json TEXT,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_async_jobs_project_kind
    ON async_jobs(project_id, kind, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_async_jobs_single_active
    ON async_jobs(project_id, kind)
    WHERE status IN ('queued', 'running');
`;

const BASELINE_HASH = createHash('sha256').update(V1_EXTENSION_DDL).digest('hex');

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some(r => r.name === column);
}

export function normalizeHostnameValue(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withScheme).hostname.trim().toLowerCase().replace(/\.+$/, '');
    return host || null;
  } catch {
    return trimmed.toLowerCase().replace(/^https?:\/\//i, '').split('/')[0]?.split(':')[0]?.trim() || null;
  }
}

/**
 * Inspect an existing non-empty SQLite file read-only BEFORE opening a writable connection,
 * setting WAL, or writing secret/backup files so foreign or newer databases are never touched.
 */
export function verifyPersimDatabaseBeforeWrite(dbPath: string): void {
  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) return;
  try {
    if (statSync(dbPath).size === 0) return;
  } catch {
    return;
  }
  const ro = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = new Set(
      (
        ro.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>
      ).map(r => r.name)
    );
    if (tables.size === 0) return;

    if (tables.has('persim_meta')) {
      const product = ro.prepare("SELECT value FROM persim_meta WHERE key='product'").get() as { value?: string } | undefined;
      if (!product || product.value !== 'persim-pm') {
        throw new Error(`拒绝打开不兼容或元数据不完整的数据库（标识：${product?.value ?? '缺失'}），原文件未被修改`);
      }
      const verRow = ro.prepare("SELECT value FROM persim_meta WHERE key='schema_version'").get() as { value?: string } | undefined;
      const ver = Number(verRow?.value ?? '');
      if (!Number.isInteger(ver) || ver <= 0) {
        throw new Error(`数据库 persim_meta.schema_version 无效（${verRow?.value ?? '缺失'}），原文件未被修改`);
      }
      if (ver > PERSIM_SCHEMA_VERSION) {
        throw new Error(`数据库 Schema 版本（${ver}）高于当前程序支持版本（${PERSIM_SCHEMA_VERSION}），请升级 Persim PM 后再打开`);
      }
      return;
    }

    // Require multiple Persim/Suria-specific core tables so a random SQLite with a `projects` table is rejected.
    const recognized = REQUIRED_LEGACY_TABLES.every(t => tables.has(t));
    if (!recognized) {
      throw new Error('拒绝打开非 Persim PM 数据库文件（缺少核心领域表），原文件未被修改');
    }
  } finally {
    ro.close();
  }
}

/**
 * Apply Persim v1.0.0 baseline metadata, async_jobs, explicit release-log scope columns,
 * and persistent normalized_hostname unique index + triggers.
 */
export function ensurePersimV1Baseline(db: DatabaseSync): void {
  db.exec(V1_EXTENSION_DDL);
  if (!hasColumn(db, 'async_jobs', 'payload_hash')) {
    db.exec("ALTER TABLE async_jobs ADD COLUMN payload_hash TEXT NOT NULL DEFAULT ''");
  }

  if (!hasColumn(db, 'project_release_logs', 'visibility_scope')) {
    db.exec("ALTER TABLE project_release_logs ADD COLUMN visibility_scope TEXT NOT NULL DEFAULT 'project_all'");
  }
  if (!hasColumn(db, 'project_release_logs', 'snapshot_id')) {
    db.exec('ALTER TABLE project_release_logs ADD COLUMN snapshot_id TEXT');
  }
  if (!hasColumn(db, 'project_release_logs', 'version_id')) {
    db.exec('ALTER TABLE project_release_logs ADD COLUMN version_id TEXT');
  }

  if (!hasColumn(db, 'projects', 'normalized_hostname')) {
    db.exec('ALTER TABLE projects ADD COLUMN normalized_hostname TEXT');
  }

  // Recompute normalized_hostname across ALL rows (including public_domain IS NULL) in one atomic step
  // so domain transfers (B unbinds -> A binds -> restart) never leave stale values behind.
  db.exec('DROP INDEX IF EXISTS idx_projects_normalized_hostname_active');
  const allProjects = db
    .prepare('SELECT id, public_domain, normalized_hostname, deleted_at FROM projects ORDER BY rowid ASC')
    .all() as Array<{ id: string; public_domain: string | null; normalized_hostname: string | null; deleted_at: string | null }>;
  const seenActiveHosts = new Set<string>();
  const updateHost = db.prepare('UPDATE projects SET normalized_hostname = ? WHERE id = ?');
  let hasLegacyDuplicateHosts = false;
  for (const row of allProjects) {
    const norm = normalizeHostnameValue(row.public_domain);
    if (!row.deleted_at && norm) {
      if (seenActiveHosts.has(norm)) {
        hasLegacyDuplicateHosts = true;
        if (row.normalized_hostname !== null) updateHost.run(null, row.id);
        continue;
      }
      seenActiveHosts.add(norm);
    }
    if (norm !== row.normalized_hostname) {
      updateHost.run(norm, row.id);
    }
  }

  // Keep normalized_hostname cleared automatically when public_domain is cleared on any connection.
  db.exec(`
    DROP TRIGGER IF EXISTS trg_projects_sync_norm_host_ins;
    DROP TRIGGER IF EXISTS trg_projects_sync_norm_host_upd;
    CREATE TRIGGER trg_projects_sync_norm_host_upd
    AFTER UPDATE OF public_domain ON projects
    WHEN NEW.public_domain IS NULL OR TRIM(NEW.public_domain) = ''
    BEGIN
      UPDATE projects SET normalized_hostname = NULL WHERE id = NEW.id;
    END;
  `);

  if (!hasLegacyDuplicateHosts) {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_normalized_hostname_active
        ON projects(normalized_hostname)
        WHERE deleted_at IS NULL AND normalized_hostname IS NOT NULL AND normalized_hostname != '';
    `);
  }

  const now = nowIso();
  const upsertMeta = db.prepare(
    `INSERT INTO persim_meta (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );
  upsertMeta.run('product', 'persim-pm', now);
  upsertMeta.run('schema_version', String(PERSIM_SCHEMA_VERSION), now);
  upsertMeta.run('baseline_hash', BASELINE_HASH, now);
}
