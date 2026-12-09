import type { DatabaseSync } from 'node:sqlite';
import { getTableSql, hasColumn, type SchemaMigrationStep } from './helpers.js';

/**
 * Storage the removed legacy prototype pipeline wrote and nothing reads any more: per-version frozen page
 * files, the previous-package pointer, the file-commit ledger, the old API docs (moved to api_contracts) and
 * the one-off v1→v2 migration ledger (runs, per-page results, old route aliases).
 */
const RETIRED_TABLES = [
  'milestone_asset_files',
  'milestone_asset_blobs',
  'milestone_page_packages',
  'page_previous_packages',
  'page_file_commits',
  'project_api_docs',
  'migration_page_results',
  'legacy_route_aliases',
  'migration_runs',
];

/** Tables this step rebuilds or alters; triggers that mention them are dropped first and put back after. */
const REBUILT_TABLES = ['page_packages', 'page_heads', 'page_views'];

/** Frozen copy of the v2-only shape; the live DDL in schema/atomic-prototype.ts must stay identical. */
const PAGE_PACKAGES_V2_DDL = `CREATE TABLE page_packages_v2 (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL,
  page_id            TEXT NOT NULL,
  format_version     INTEGER NOT NULL CHECK (format_version = 2),
  package_hash       TEXT NOT NULL CHECK (length(package_hash) = 64),
  index_hash         TEXT NOT NULL REFERENCES content_blobs(hash),
  default_view       TEXT NOT NULL DEFAULT 'default',
  manifest_json      TEXT NOT NULL CHECK (json_valid(manifest_json)),
  compiler_version   TEXT NOT NULL,
  rules_version      TEXT NOT NULL,
  origin             TEXT NOT NULL CHECK (origin IN
                       ('mcp','editor','template','import','migration','restore','clone')),
  origin_ref         TEXT NOT NULL DEFAULT '',
  parent_package_id  TEXT,
  created_by         TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  sealed_at          TEXT,
  UNIQUE (page_id, id),
  UNIQUE (page_id, package_hash),
  FOREIGN KEY (project_id, page_id) REFERENCES pages(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, parent_package_id) REFERENCES page_packages(page_id, id)
)`;

const PAGE_HEADS_V2_DDL = `CREATE TABLE page_heads_v2 (
  page_id              TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL,
  draft_package_id     TEXT NOT NULL,
  previous_package_id  TEXT,
  revision             INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_by           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  FOREIGN KEY (project_id, page_id) REFERENCES pages(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, draft_package_id)    REFERENCES page_packages(page_id, id),
  FOREIGN KEY (page_id, previous_package_id) REFERENCES page_packages(page_id, id)
)`;

const PACKAGE_COLUMNS = `id, project_id, page_id, format_version, package_hash, index_hash, default_view, manifest_json,
  compiler_version, rules_version, origin, origin_ref, parent_package_id, created_by, created_at, sealed_at`;
/** A v2 package derived from a v1 archive keeps no lineage pointer to it. */
const KEPT_PACKAGE_COLUMNS = PACKAGE_COLUMNS.replace('parent_package_id',
  "CASE WHEN parent_package_id IN (SELECT id FROM page_packages WHERE format_version <> 2) THEN NULL ELSE parent_package_id END");
const HEAD_COLUMNS = 'page_id, project_id, draft_package_id, previous_package_id, revision, updated_by, updated_at';

/** Blob tables whose rows reference content_blobs: a blob none of them names is unreachable. */
const UNREFERENCED_CONTENT_BLOBS = `DELETE FROM content_blobs WHERE
  NOT EXISTS (SELECT 1 FROM page_package_files f WHERE f.blob_hash = content_blobs.hash)
  AND NOT EXISTS (SELECT 1 FROM page_packages p WHERE p.index_hash = content_blobs.hash)
  AND NOT EXISTS (SELECT 1 FROM shared_assets a WHERE a.draft_blob_hash = content_blobs.hash)
  AND NOT EXISTS (SELECT 1 FROM shared_asset_versions v WHERE v.blob_hash = content_blobs.hash)`;

function needsRebuild(db: DatabaseSync): boolean {
  return getTableSql(db, 'page_packages').includes('legacy_archive')
    || hasColumn(db, 'page_heads', 'legacy_package_id')
    || hasColumn(db, 'page_views', 'legacy_file');
}

function mentions(sql: string, tables: string[]): boolean {
  return tables.some(table => new RegExp(`\\b${table}\\b`, 'i').test(sql));
}

/**
 * Deletes the 333-style v1 archive packages and every pointer to them, then rebuilds page_packages
 * (format 2 only, index required), page_heads (no legacy pointer) and page_views (no legacy file name).
 * Foreign keys are off for the rebuild and checked in full before commit.
 */
function rebuildV2Only(db: DatabaseSync) {
  const triggers = (db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL").all() as Array<{ name: string; sql: string }>)
    .filter(trigger => mentions(trigger.sql, REBUILT_TABLES));
  const views = (db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'view' AND sql IS NOT NULL").all() as Array<{ name: string; sql: string }>)
    .filter(view => mentions(view.sql, REBUILT_TABLES));
  if (views.length) throw new Error(`views depend on rebuilt tables: ${views.map(view => view.name).join(', ')}`);

  const fkWasOn = Number((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 0) === 1;
  if (fkWasOn) db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const trigger of triggers) db.exec(`DROP TRIGGER IF EXISTS "${trigger.name}"`);
      const v1 = "SELECT id FROM page_packages WHERE format_version <> 2";
      db.exec(`
        DELETE FROM page_package_files WHERE package_id IN (${v1});
        DELETE FROM page_views WHERE package_id IN (${v1});
        DELETE FROM page_nav_refs WHERE package_id IN (${v1});
        DELETE FROM page_shared_refs WHERE package_id IN (${v1});
      `);
      if (hasColumn(db, 'page_views', 'legacy_file')) db.exec('ALTER TABLE page_views DROP COLUMN legacy_file');

      db.exec(`${PAGE_PACKAGES_V2_DDL};
        INSERT INTO page_packages_v2 (${PACKAGE_COLUMNS}) SELECT ${KEPT_PACKAGE_COLUMNS} FROM page_packages WHERE format_version = 2;
        DROP TABLE page_packages;
        ALTER TABLE page_packages_v2 RENAME TO page_packages;
        CREATE INDEX IF NOT EXISTS ix_page_packages_page ON page_packages(page_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS ix_page_packages_project ON page_packages(project_id);

        ${PAGE_HEADS_V2_DDL};
        INSERT INTO page_heads_v2 (${HEAD_COLUMNS}) SELECT ${HEAD_COLUMNS} FROM page_heads;
        DROP TABLE page_heads;
        ALTER TABLE page_heads_v2 RENAME TO page_heads;
        CREATE INDEX IF NOT EXISTS ix_page_heads_project ON page_heads(project_id);

        ${UNREFERENCED_CONTENT_BLOBS};
      `);

      // Put back the triggers that did not test the package format or the legacy pointer. Those that did are
      // left dropped: initSchema recreates them from the live DDL right after the migrations run.
      for (const trigger of triggers) {
        if (/\bformat_version\b|\blegacy_package_id\b/.test(trigger.sql)) continue;
        db.exec(trigger.sql);
      }
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`foreign key check failed after v2-only rebuild: ${JSON.stringify(broken.slice(0, 5))}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    if (fkWasOn) db.exec('PRAGMA foreign_keys = ON');
  }
}

export const STEPS_2026_12_LEGACY_D: SchemaMigrationStep[] = [
  {
    version: '2026_12_legacy_d_retired_tables',
    apply(db) {
      // Children before parents: migration_page_results → migration_runs, milestone_asset_files → the others.
      for (const table of RETIRED_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
      db.exec('DROP TRIGGER IF EXISTS cleanup_milestone_asset');
    },
  },
  {
    version: '2026_12_legacy_d_v2_only_packages',
    apply(db) {
      if (needsRebuild(db)) rebuildV2Only(db);
    },
  },
];
