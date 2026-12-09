import type { DatabaseSync } from 'node:sqlite';
import { getTableSql, hasColumn, type SchemaMigrationStep } from './helpers.js';
import { migrateApiDocs } from './steps-2026-12-legacy-b.js';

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

/** Atomic triggers whose definition changed with this step; initSchema recreates them from the live DDL. */
const REDEFINED_TRIGGERS = new Set([
  'trg_page_packages_seal_check', 'trg_ppf_v2_whitelist', 'trg_ph_ins_check', 'trg_ph_upd_check',
  'trg_milestones_pkg', 'trg_milestones_pkg_ins',
]);

function needsRebuild(db: DatabaseSync): boolean {
  return getTableSql(db, 'page_packages').includes('legacy_archive')
    || hasColumn(db, 'page_heads', 'legacy_package_id')
    || hasColumn(db, 'page_views', 'legacy_file');
}

function mentions(sql: string, tables: string[]): boolean {
  return tables.some(table => new RegExp(`\\b${table}\\b`, 'i').test(sql));
}

type SchemaObject = { name: string; sql: string };
const schemaObjects = (db: DatabaseSync, type: string) =>
  db.prepare('SELECT name, sql FROM sqlite_master WHERE type = ? AND sql IS NOT NULL').all(type) as SchemaObject[];

/**
 * One transaction, foreign keys off and checked in full before commit: any failure leaves the database
 * exactly as it was. Old API docs get one more import pass first, so a doc written after the 2026-12
 * legacy-b import (a rolled-back server) is not lost with its table. Then the retired tables are dropped,
 * the v1 archive packages and their child rows deleted, page_packages (format 2 only, index required),
 * page_heads (no legacy pointer) and page_views (no legacy file name) rebuilt, their indexes and triggers
 * put back, and blobs nothing references deleted.
 */
function dropLegacyStorage(db: DatabaseSync) {
  const rebuild = needsRebuild(db);
  const touched = rebuild ? [...RETIRED_TABLES, ...REBUILT_TABLES] : RETIRED_TABLES;
  const views = schemaObjects(db, 'view').filter(view => mentions(view.sql, touched));
  if (views.length) throw new Error(`views depend on retired or rebuilt tables: ${views.map(view => view.name).join(', ')}`);
  const triggers = schemaObjects(db, 'trigger').filter(trigger => mentions(trigger.sql, touched));
  const indexes = rebuild ? (db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
    AND tbl_name IN ('page_packages', 'page_heads')`).all() as SchemaObject[]) : [];

  const fkWasOn = Number((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 0) === 1;
  if (fkWasOn) db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const trigger of triggers) db.exec(`DROP TRIGGER IF EXISTS "${trigger.name}"`);
      // Only docs written after the legacy-b import ran: an earlier doc was imported then, and if its contract
      // is gone now a user deleted it, so it must not come back.
      const imported = db.prepare("SELECT applied_at FROM schema_migrations WHERE version = '2026_12_legacy_b_api_contracts'").get() as { applied_at?: string } | undefined;
      if (getTableSql(db, 'project_api_docs')) migrateApiDocs(db, imported?.applied_at ?? '');
      for (const table of RETIRED_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);

      if (rebuild) {
        const v1 = 'SELECT id FROM page_packages WHERE format_version <> 2';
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

          ${PAGE_HEADS_V2_DDL};
          INSERT INTO page_heads_v2 (${HEAD_COLUMNS}) SELECT ${HEAD_COLUMNS} FROM page_heads;
          DROP TABLE page_heads;
          ALTER TABLE page_heads_v2 RENAME TO page_heads;
        `);
        for (const index of indexes) db.exec(index.sql.replace(/^CREATE (UNIQUE )?INDEX /i, 'CREATE $1INDEX IF NOT EXISTS '));
      }
      db.exec(UNREFERENCED_CONTENT_BLOBS);

      for (const trigger of triggers) {
        if (REDEFINED_TRIGGERS.has(trigger.name) || !trigger.sql || mentions(trigger.sql, RETIRED_TABLES)) continue;
        db.exec(trigger.sql);
      }
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`foreign key check failed after dropping legacy storage: ${JSON.stringify(broken.slice(0, 5))}`);
      // Commit the version bump with the incompatible DDL, so no crash window leaves an older server able to open it.
      db.prepare(`INSERT INTO persim_meta (key, value, updated_at) VALUES ('schema_version', '112', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        WHERE CAST(persim_meta.value AS INTEGER) < 112`).run();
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
  { version: '2026_12_legacy_d_v2_only_storage', apply: dropLegacyStorage },
];
