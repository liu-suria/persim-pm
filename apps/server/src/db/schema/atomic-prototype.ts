/**
 * Persim Atomic Prototype v2 storage schema (Final Approved Architecture §5.2).
 * 12 new tables + supporting indexes + 30 database-level invariant triggers.
 * Precondition: PRAGMA foreign_keys = ON on every connection.
 */

export const ATOMIC_PROTOTYPE_TABLES_DDL = `
-- ---------- 0. Prerequisite unique index for composite foreign keys ----------
CREATE UNIQUE INDEX IF NOT EXISTS ux_pages_project_id ON pages(project_id, id);

-- ---------- 1. content_blobs: author-side content-addressed byte pool ----------
CREATE TABLE IF NOT EXISTS content_blobs (
  hash        TEXT PRIMARY KEY CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
  bytes       BLOB NOT NULL,
  size_bytes  INTEGER NOT NULL CHECK (size_bytes = length(bytes)),
  created_at  TEXT NOT NULL
);

-- ---------- 2. page_packages: immutable page packages ----------
-- format_version=1: verbatim legacy archive package (read-only, rollback/forensics)
-- format_version=2: atomic v2 package (index.html + whitelisted assets/*)
CREATE TABLE IF NOT EXISTS page_packages (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL,
  page_id            TEXT NOT NULL,
  format_version     INTEGER NOT NULL CHECK (format_version IN (1, 2)),
  package_hash       TEXT NOT NULL CHECK (length(package_hash) = 64),
  index_hash         TEXT REFERENCES content_blobs(hash),
  default_view       TEXT NOT NULL DEFAULT 'default',
  manifest_json      TEXT NOT NULL CHECK (json_valid(manifest_json)),
  compiler_version   TEXT NOT NULL,
  rules_version      TEXT NOT NULL,
  origin             TEXT NOT NULL CHECK (origin IN
                       ('mcp','editor','template','import','migration','restore','clone','legacy_archive')),
  origin_ref         TEXT NOT NULL DEFAULT '',
  parent_package_id  TEXT,
  created_by         TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  sealed_at          TEXT,
  UNIQUE (page_id, id),
  UNIQUE (page_id, package_hash),
  FOREIGN KEY (project_id, page_id) REFERENCES pages(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, parent_package_id) REFERENCES page_packages(page_id, id),
  CHECK (format_version = 1 OR index_hash IS NOT NULL),
  CHECK ((format_version = 1) = (origin = 'legacy_archive'))
);
CREATE INDEX IF NOT EXISTS ix_page_packages_page ON page_packages(page_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_page_packages_project ON page_packages(project_id);

-- ---------- 3. page_package_files: package file entries ----------
CREATE TABLE IF NOT EXISTS page_package_files (
  package_id  TEXT NOT NULL REFERENCES page_packages(id) ON DELETE CASCADE,
  path        TEXT NOT NULL CHECK (
                path <> '' AND substr(path, 1, 1) <> '/' AND instr(path, '..') = 0
                AND instr(path, char(92)) = 0 AND instr(path, '?') = 0 AND instr(path, '#') = 0),
  blob_hash   TEXT NOT NULL REFERENCES content_blobs(hash),
  mime_type   TEXT NOT NULL,
  PRIMARY KEY (package_id, path)
);
CREATE INDEX IF NOT EXISTS ix_page_package_files_blob ON page_package_files(blob_hash);

-- ---------- 4. page_views: compile-time derived view catalog ----------
CREATE TABLE IF NOT EXISTS page_views (
  package_id     TEXT NOT NULL REFERENCES page_packages(id) ON DELETE CASCADE,
  view_key       TEXT NOT NULL CHECK (
                   length(view_key) BETWEEN 1 AND 40 AND view_key GLOB '[a-z]*'
                   AND view_key NOT GLOB '*[^a-z0-9-]*'),
  title          TEXT NOT NULL,
  sort_order     INTEGER NOT NULL CHECK (sort_order >= 0),
  mount_mode     TEXT NOT NULL CHECK (mount_mode IN ('static','template','scenario','isolated')),
  scenario_json  TEXT CHECK (scenario_json IS NULL OR json_valid(scenario_json)),
  is_default     INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  review_only    INTEGER NOT NULL DEFAULT 0 CHECK (review_only IN (0, 1)),
  legacy_file    TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (package_id, view_key),
  UNIQUE (package_id, sort_order),
  CHECK ((mount_mode = 'scenario') = (scenario_json IS NOT NULL)),
  CHECK (NOT (is_default = 1 AND review_only = 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_page_views_one_default ON page_views(package_id) WHERE is_default = 1;

-- ---------- 5. page_nav_refs: compile-time extracted navigation declarations ----------
CREATE TABLE IF NOT EXISTS page_nav_refs (
  package_id       TEXT NOT NULL REFERENCES page_packages(id) ON DELETE CASCADE,
  project_id       TEXT NOT NULL,
  ordinal          INTEGER NOT NULL CHECK (ordinal >= 0),
  source_view      TEXT NOT NULL DEFAULT '',
  kind             TEXT NOT NULL CHECK (kind IN ('page','view','back','external')),
  target_page_key  TEXT NOT NULL DEFAULT '',
  target_view      TEXT NOT NULL DEFAULT '',
  params_json      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(params_json)),
  trigger_label    TEXT NOT NULL DEFAULT '',
  anchor           TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (package_id, ordinal),
  CHECK ((kind = 'page') = (target_page_key <> '')),
  CHECK (kind <> 'view' OR target_view <> ''),
  CHECK (target_page_key = lower(target_page_key))
);
CREATE INDEX IF NOT EXISTS ix_page_nav_refs_target ON page_nav_refs(project_id, target_page_key);

-- ---------- 6. shared_assets / shared_asset_versions: project shared assets (L2) ----------
CREATE TABLE IF NOT EXISTS shared_assets (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  logical_path     TEXT NOT NULL CHECK (
                     logical_path GLOB '[a-z]*/*' AND instr(logical_path, '..') = 0
                     AND logical_path NOT GLOB '*[^a-z0-9./_-]*'),
  endpoint_kind    TEXT CHECK (endpoint_kind IS NULL OR endpoint_kind IN
                     ('desktop','mobile','miniprogram','h5','tablet')),
  kind             TEXT NOT NULL CHECK (kind IN ('css','js','font','image','svg','json')),
  title            TEXT NOT NULL DEFAULT '',
  draft_blob_hash  TEXT REFERENCES content_blobs(hash),
  latest_version   INTEGER NOT NULL DEFAULT 0 CHECK (latest_version >= 0),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deprecated')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (project_id, logical_path)
);

CREATE TABLE IF NOT EXISTS shared_asset_versions (
  asset_id      TEXT NOT NULL REFERENCES shared_assets(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL CHECK (version >= 1),
  blob_hash     TEXT NOT NULL REFERENCES content_blobs(hash),
  deps_json     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(deps_json)),
  impact_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(impact_json)),
  note          TEXT NOT NULL DEFAULT '',
  published_by  TEXT NOT NULL,
  published_at  TEXT NOT NULL,
  PRIMARY KEY (asset_id, version)
);
CREATE INDEX IF NOT EXISTS ix_shared_asset_versions_blob ON shared_asset_versions(blob_hash);

-- ---------- 7. page_shared_refs: package -> shared asset reverse index ----------
CREATE TABLE IF NOT EXISTS page_shared_refs (
  package_id    TEXT NOT NULL REFERENCES page_packages(id) ON DELETE CASCADE,
  logical_path  TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('css','js','font','image','svg','json')),
  load_order    INTEGER NOT NULL CHECK (load_order >= 0),
  PRIMARY KEY (package_id, logical_path),
  UNIQUE (package_id, load_order)
);
CREATE INDEX IF NOT EXISTS ix_page_shared_refs_path ON page_shared_refs(logical_path);

-- ---------- 8. page_heads: mutable page pointers + optimistic lock (CAS) ----------
CREATE TABLE IF NOT EXISTS page_heads (
  page_id              TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL,
  draft_package_id     TEXT NOT NULL,
  previous_package_id  TEXT,
  legacy_package_id    TEXT,
  revision             INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_by           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  FOREIGN KEY (project_id, page_id) REFERENCES pages(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, draft_package_id)    REFERENCES page_packages(page_id, id),
  FOREIGN KEY (page_id, previous_package_id) REFERENCES page_packages(page_id, id),
  FOREIGN KEY (page_id, legacy_package_id)   REFERENCES page_packages(page_id, id)
);
CREATE INDEX IF NOT EXISTS ix_page_heads_project ON page_heads(project_id);

-- ---------- 9. migration_runs & legacy_route_aliases ----------
CREATE TABLE IF NOT EXISTS migration_runs (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  compiler_version   TEXT NOT NULL,
  rules_version      TEXT NOT NULL,
  input_fingerprint  TEXT NOT NULL,
  mode               TEXT NOT NULL CHECK (mode IN ('dry_run','shadow','cutover','rollback')),
  status             TEXT NOT NULL CHECK (status IN ('running','done','failed','superseded')),
  summary_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(summary_json)),
  started_by         TEXT NOT NULL,
  started_at         TEXT NOT NULL,
  finished_at        TEXT
);
CREATE INDEX IF NOT EXISTS ix_migration_runs_project ON migration_runs(project_id, started_at DESC);

CREATE TABLE IF NOT EXISTS legacy_route_aliases (
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  context_key     TEXT NOT NULL CHECK (context_key GLOB 'page:*' OR context_key GLOB 'family:*' OR context_key = 'project'),
  old_ref         TEXT NOT NULL CHECK (old_ref GLOB 'file:*' OR old_ref GLOB 'route:*' OR old_ref GLOB 'code:*' OR old_ref GLOB 'entry:*'),
  status          TEXT NOT NULL CHECK (status IN ('resolved','archived','dangling')),
  target_page_id  TEXT REFERENCES pages(id) ON DELETE SET NULL,
  target_view     TEXT NOT NULL DEFAULT '',
  confidence      TEXT NOT NULL CHECK (confidence IN ('exact','family','manual')),
  evidence_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_json)),
  run_id          TEXT NOT NULL REFERENCES migration_runs(id),
  PRIMARY KEY (project_id, context_key, old_ref),
  CHECK (status <> 'resolved' OR target_page_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_lra_target ON legacy_route_aliases(target_page_id, target_view);

-- ---------- 10. migration_page_results: per-page migration ledger ----------
CREATE TABLE IF NOT EXISTS migration_page_results (
  run_id              TEXT NOT NULL REFERENCES migration_runs(id) ON DELETE CASCADE,
  page_id             TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  source_fingerprint  TEXT NOT NULL,
  archetype           TEXT NOT NULL CHECK (archetype IN ('single','slice','crud','tabs','scenario','modern','manual')),
  legacy_package_id   TEXT REFERENCES page_packages(id),
  result_package_id   TEXT REFERENCES page_packages(id),
  status              TEXT NOT NULL CHECK (status IN ('ok','needs_review','approved','failed','skipped')),
  files_json          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files_json)),
  metrics_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metrics_json)),
  issues_json         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(issues_json)),
  reviewed_by         TEXT,
  reviewed_at         TEXT,
  PRIMARY KEY (run_id, page_id),
  CHECK (status NOT IN ('ok','approved') OR result_package_id IS NOT NULL),
  CHECK (status <> 'approved' OR reviewed_by IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_mpr_status ON migration_page_results(run_id, status);
`;

export const ATOMIC_PROTOTYPE_TRIGGERS_DDL = `
-- 1. content_blobs immutability
CREATE TRIGGER IF NOT EXISTS trg_content_blobs_immutable
BEFORE UPDATE ON content_blobs
BEGIN SELECT RAISE(ABORT, 'content_blobs is immutable'); END;

-- 2. page_packages sealing and immutability
CREATE TRIGGER IF NOT EXISTS trg_page_packages_sealed_immutable
BEFORE UPDATE ON page_packages
WHEN OLD.sealed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'sealed page_package is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_page_packages_seal_only
BEFORE UPDATE ON page_packages
WHEN OLD.sealed_at IS NULL AND (
  NEW.id IS NOT OLD.id OR NEW.project_id IS NOT OLD.project_id OR NEW.page_id IS NOT OLD.page_id
  OR NEW.format_version IS NOT OLD.format_version OR NEW.package_hash IS NOT OLD.package_hash
  OR NEW.index_hash IS NOT OLD.index_hash OR NEW.manifest_json IS NOT OLD.manifest_json
  OR NEW.default_view IS NOT OLD.default_view)
BEGIN SELECT RAISE(ABORT, 'only sealed_at may change before sealing'); END;

CREATE TRIGGER IF NOT EXISTS trg_page_packages_seal_check
BEFORE UPDATE OF sealed_at ON page_packages
WHEN OLD.sealed_at IS NULL AND NEW.sealed_at IS NOT NULL AND NEW.format_version = 2 AND (
  NOT EXISTS (SELECT 1 FROM page_package_files f
              WHERE f.package_id = NEW.id AND f.path = 'index.html' AND f.blob_hash = NEW.index_hash)
  OR NOT EXISTS (SELECT 1 FROM page_views v
                 WHERE v.package_id = NEW.id AND v.view_key = NEW.default_view AND v.is_default = 1))
BEGIN SELECT RAISE(ABORT, 'v2 package seal requires index.html and a default view'); END;

-- 3. page_package_files whitelist and seal freeze
CREATE TRIGGER IF NOT EXISTS trg_ppf_v2_whitelist
BEFORE INSERT ON page_package_files
WHEN (SELECT format_version FROM page_packages WHERE id = NEW.package_id) = 2
 AND NOT (NEW.path = 'index.html'
          OR (NEW.path GLOB 'assets/*' AND lower(NEW.path) GLOB '*.[a-z]*' AND (
                lower(NEW.path) GLOB '*.png'  OR lower(NEW.path) GLOB '*.jpg'  OR lower(NEW.path) GLOB '*.jpeg'
             OR lower(NEW.path) GLOB '*.webp' OR lower(NEW.path) GLOB '*.gif'  OR lower(NEW.path) GLOB '*.svg'
             OR lower(NEW.path) GLOB '*.woff2' OR lower(NEW.path) GLOB '*.json' OR lower(NEW.path) GLOB '*.mp4')))
BEGIN SELECT RAISE(ABORT, 'v2 package allows only index.html and whitelisted assets/*'); END;

CREATE TRIGGER IF NOT EXISTS trg_ppf_sealed_ins BEFORE INSERT ON page_package_files
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_ppf_sealed_upd BEFORE UPDATE ON page_package_files
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_ppf_sealed_del BEFORE DELETE ON page_package_files
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;

-- 4. page_views seal freeze
CREATE TRIGGER IF NOT EXISTS trg_pv_sealed_ins BEFORE INSERT ON page_views
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_pv_sealed_upd BEFORE UPDATE ON page_views
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_pv_sealed_del BEFORE DELETE ON page_views
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;

-- 5. page_nav_refs seal freeze and project scoping
CREATE TRIGGER IF NOT EXISTS trg_pnr_sealed_ins BEFORE INSERT ON page_nav_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_pnr_sealed_upd BEFORE UPDATE ON page_nav_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_pnr_sealed_del BEFORE DELETE ON page_nav_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_pnr_same_project BEFORE INSERT ON page_nav_refs
WHEN NEW.project_id IS NOT (SELECT project_id FROM page_packages WHERE id = NEW.package_id)
BEGIN SELECT RAISE(ABORT, 'nav ref project mismatch'); END;

-- 6. shared_assets and shared_asset_versions immutability & sequentiality
CREATE TRIGGER IF NOT EXISTS trg_sav_immutable BEFORE UPDATE ON shared_asset_versions
BEGIN SELECT RAISE(ABORT, 'shared_asset_versions is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_sav_no_delete BEFORE DELETE ON shared_asset_versions
WHEN EXISTS (SELECT 1 FROM shared_assets WHERE id = OLD.asset_id)
BEGIN SELECT RAISE(ABORT, 'published shared asset version cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS trg_sav_sequential BEFORE INSERT ON shared_asset_versions
WHEN NEW.version <> 1 + COALESCE((SELECT max(version) FROM shared_asset_versions WHERE asset_id = NEW.asset_id), 0)
BEGIN SELECT RAISE(ABORT, 'shared asset versions must be sequential'); END;
CREATE TRIGGER IF NOT EXISTS trg_sa_latest_exists BEFORE UPDATE OF latest_version ON shared_assets
WHEN NEW.latest_version > 0 AND NOT EXISTS (
  SELECT 1 FROM shared_asset_versions WHERE asset_id = NEW.id AND version = NEW.latest_version)
BEGIN SELECT RAISE(ABORT, 'latest_version must reference a published version'); END;

-- 7. page_shared_refs seal freeze and active published target check
CREATE TRIGGER IF NOT EXISTS trg_psr_sealed_ins BEFORE INSERT ON page_shared_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_psr_sealed_upd BEFORE UPDATE ON page_shared_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_psr_sealed_del BEFORE DELETE ON page_shared_refs
WHEN EXISTS (SELECT 1 FROM page_packages WHERE id = OLD.package_id AND sealed_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'package sealed'); END;
CREATE TRIGGER IF NOT EXISTS trg_psr_exists BEFORE INSERT ON page_shared_refs
WHEN NOT EXISTS (
  SELECT 1 FROM shared_assets a JOIN page_packages p ON p.id = NEW.package_id
  WHERE a.project_id = p.project_id AND a.logical_path = NEW.logical_path
    AND a.latest_version >= 1 AND a.status = 'active')
BEGIN SELECT RAISE(ABORT, 'shared ref must point to a published active asset in the same project'); END;

-- 8. page_heads pointer format/seal and CAS checks
CREATE TRIGGER IF NOT EXISTS trg_ph_ins_check BEFORE INSERT ON page_heads
WHEN NOT EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.draft_package_id AND format_version = 2 AND sealed_at IS NOT NULL)
  OR (NEW.previous_package_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM page_packages WHERE id = NEW.previous_package_id AND format_version = 2 AND sealed_at IS NOT NULL))
  OR (NEW.legacy_package_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM page_packages WHERE id = NEW.legacy_package_id AND format_version = 1 AND sealed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'page_heads pointers must reference sealed packages of the right format'); END;

CREATE TRIGGER IF NOT EXISTS trg_ph_upd_check BEFORE UPDATE ON page_heads
WHEN NEW.revision <> OLD.revision + 1
  OR NEW.page_id IS NOT OLD.page_id OR NEW.project_id IS NOT OLD.project_id
  OR NOT EXISTS (SELECT 1 FROM page_packages WHERE id = NEW.draft_package_id AND format_version = 2 AND sealed_at IS NOT NULL)
  OR (NEW.previous_package_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM page_packages WHERE id = NEW.previous_package_id AND format_version = 2 AND sealed_at IS NOT NULL))
  OR (NEW.legacy_package_id IS NOT OLD.legacy_package_id AND NEW.legacy_package_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'page_heads update violates CAS/pointer rules'); END;

-- 9. legacy_route_aliases same-project check
CREATE TRIGGER IF NOT EXISTS trg_lra_same_project BEFORE INSERT ON legacy_route_aliases
WHEN NEW.target_page_id IS NOT NULL
 AND NEW.project_id IS NOT (SELECT project_id FROM pages WHERE id = NEW.target_page_id)
BEGIN SELECT RAISE(ABORT, 'alias target must be in the same project'); END;

-- 10. Endpoint capsule iron law: only miniprogram allows capsule=true
CREATE TRIGGER IF NOT EXISTS trg_endpoints_capsule_ins BEFORE INSERT ON endpoints
WHEN NEW.kind <> 'miniprogram' AND json_extract(NEW.shell_profile_json, '$.capsule') = 1
BEGIN SELECT RAISE(ABORT, 'capsule is only allowed on miniprogram endpoints'); END;
CREATE TRIGGER IF NOT EXISTS trg_endpoints_capsule_upd BEFORE UPDATE OF kind, shell_profile_json ON endpoints
WHEN NEW.kind <> 'miniprogram' AND json_extract(NEW.shell_profile_json, '$.capsule') = 1
BEGIN SELECT RAISE(ABORT, 'capsule is only allowed on miniprogram endpoints'); END;

-- 11. Milestone package lock check: must reference a sealed v2 package
CREATE TRIGGER IF NOT EXISTS trg_milestones_pkg BEFORE UPDATE OF package_id ON milestones
WHEN NEW.package_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL AND format_version = 2)
BEGIN SELECT RAISE(ABORT, 'milestone must lock a sealed v2 package'); END;
CREATE TRIGGER IF NOT EXISTS trg_milestones_pkg_ins BEFORE INSERT ON milestones
WHEN NEW.package_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM page_packages WHERE id = NEW.package_id AND sealed_at IS NOT NULL AND format_version = 2)
BEGIN SELECT RAISE(ABORT, 'milestone must lock a sealed v2 package'); END;

-- A page's spec belongs to its v2 draft: whoever changes it (review site, workbench, MCP) moves the
-- head revision, so an agent saving on an older revision gets a conflict instead of overwriting it.
CREATE TRIGGER IF NOT EXISTS trg_pages_spec_bumps_head AFTER UPDATE OF spec_md ON pages
WHEN NEW.spec_md IS NOT OLD.spec_md
BEGIN
  UPDATE page_heads SET revision = revision + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE page_id = NEW.id;
END;
`;

export const ATOMIC_PROTOTYPE_TRIGGER_NAMES = [
  'trg_content_blobs_immutable',
  'trg_page_packages_sealed_immutable',
  'trg_page_packages_seal_only',
  'trg_page_packages_seal_check',
  'trg_ppf_v2_whitelist',
  'trg_ppf_sealed_ins',
  'trg_ppf_sealed_upd',
  'trg_ppf_sealed_del',
  'trg_pv_sealed_ins',
  'trg_pv_sealed_upd',
  'trg_pv_sealed_del',
  'trg_pnr_sealed_ins',
  'trg_pnr_sealed_upd',
  'trg_pnr_sealed_del',
  'trg_pnr_same_project',
  'trg_sav_immutable',
  'trg_sav_no_delete',
  'trg_sav_sequential',
  'trg_sa_latest_exists',
  'trg_psr_sealed_ins',
  'trg_psr_sealed_upd',
  'trg_psr_sealed_del',
  'trg_psr_exists',
  'trg_ph_ins_check',
  'trg_ph_upd_check',
  'trg_lra_same_project',
  'trg_endpoints_capsule_ins',
  'trg_endpoints_capsule_upd',
  'trg_milestones_pkg',
  'trg_milestones_pkg_ins',
  'trg_pages_spec_bumps_head',
] as const;
