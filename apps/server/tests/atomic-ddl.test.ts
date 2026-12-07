import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { ATOMIC_PROTOTYPE_TRIGGER_NAMES } from '../src/db/schema/atomic-prototype.js';
import { hasColumn } from '../src/db/migrations/helpers.js';

const NOW = '2026-12-07T00:00:00Z';

const NEW_TABLES = [
  'content_blobs', 'page_packages', 'page_package_files', 'page_views',
  'page_nav_refs', 'shared_assets', 'shared_asset_versions', 'page_shared_refs',
  'page_heads', 'migration_runs', 'legacy_route_aliases', 'migration_page_results',
] as const;

const NEW_COLUMNS: ReadonlyArray<[string, string]> = [
  ['projects', 'prototype_mode'],
  ['projects', 'prototype_epoch'],
  ['endpoints', 'shell_profile_json'],
  ['milestones', 'package_id'],
  ['requirement_flow_nodes', 'view_key'],
  ['page_flow_rules', 'target_view_key'],
  ['annotations', 'view_key'],
  ['annotations', 'anchor_v2'],
  ['annotations', 'remap_status'],
];

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function openFreshDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  return db;
}

function putBlob(db: DatabaseSync, text: string): string {
  const buf = Buffer.from(text, 'utf8');
  const hash = sha256(buf);
  db.prepare(
    'INSERT OR IGNORE INTO content_blobs (hash, bytes, size_bytes, created_at) VALUES (?, ?, ?, ?)'
  ).run(hash, buf, buf.length, NOW);
  return hash;
}

function seedBaseEntities(db: DatabaseSync) {
  db.exec(`
    INSERT INTO projects (id, slug, name, created_at, updated_at) VALUES
      ('prj_1', 'demo-1', 'Demo 1', '${NOW}', '${NOW}'),
      ('prj_2', 'demo-2', 'Demo 2', '${NOW}', '${NOW}');
    INSERT INTO endpoints (id, project_id, code, name, kind, created_at) VALUES
      ('ep_mp', 'prj_1', 'MP', 'MiniProgram', 'miniprogram', '${NOW}'),
      ('ep_mob', 'prj_1', 'APP', 'Mobile App', 'mobile', '${NOW}');
    INSERT INTO requirements (id, project_id, endpoint_id, code, title, created_at, updated_at) VALUES
      ('req_1', 'prj_1', 'ep_mp', 'R-001', 'Req 1', '${NOW}', '${NOW}'),
      ('req_2', 'prj_2', NULL, 'R-002', 'Req 2', '${NOW}', '${NOW}');
    INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at) VALUES
      ('pg_1', 'prj_1', 'req_1', 'ep_mp', 'C-001', 'Home', '${NOW}', '${NOW}'),
      ('pg_2', 'prj_1', 'req_1', 'ep_mp', 'C-002', 'Detail', '${NOW}', '${NOW}'),
      ('pg_other', 'prj_2', 'req_2', NULL, 'C-001', 'Other Home', '${NOW}', '${NOW}');
  `);
}

function createV2Package(
  db: DatabaseSync,
  opts: { id: string; projectId?: string; pageId?: string; indexHash: string; pkgHash?: string; defaultView?: string }
) {
  const projectId = opts.projectId ?? 'prj_1';
  const pageId = opts.pageId ?? 'pg_1';
  const pkgHash = opts.pkgHash ?? sha256(`pkg:${opts.id}`);
  const defaultView = opts.defaultView ?? 'default';
  db.prepare(
    `INSERT INTO page_packages (
      id, project_id, page_id, format_version, package_hash, index_hash, default_view,
      manifest_json, compiler_version, rules_version, origin, created_by, created_at
    ) VALUES (?, ?, ?, 2, ?, ?, ?, '{}', '1.0.0', '1.0.0', 'editor', 'tester', ?)`
  ).run(opts.id, projectId, pageId, pkgHash, opts.indexHash, defaultView, NOW);
}

function assertIntegrity(db: DatabaseSync) {
  const fkIssues = db.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(fkIssues, [], 'foreign_key_check must be empty');
  const integrity = (db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>).map(
    r => r.integrity_check
  );
  assert.deepEqual(integrity, ['ok']);
}

function assertSchemaComplete(db: DatabaseSync) {
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(r => r.name)
  );
  for (const t of NEW_TABLES) assert.ok(tables.has(t), `missing table: ${t}`);

  const indexes = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>).map(r => r.name)
  );
  assert.ok(indexes.has('ux_pages_project_id'), 'missing index ux_pages_project_id');

  for (const [table, col] of NEW_COLUMNS) {
    assert.ok(hasColumn(db, table, col), `missing column ${table}.${col}`);
  }

  const triggers = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all() as Array<{ name: string }>).map(r => r.name)
  );
  for (const trg of ATOMIC_PROTOTYPE_TRIGGER_NAMES) {
    assert.ok(triggers.has(trg), `missing trigger: ${trg}`);
  }
}

describe('Atomic Prototype v2 DDL, migration, and database invariants (§5)', () => {
  it('installs all 12 tables, 9 columns, index, and 30 triggers idempotently on fresh DB', () => {
    const db = openFreshDb();
    try {
      initSchema(db);
      assertSchemaComplete(db);
      assertIntegrity(db);
    } finally {
      db.close();
    }
  });

  it('upgrades a pre-v1.3.0 database cleanly and idempotently via runSchemaMigrations', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    try {
      // Simulate pre-v1.3.0 tables without the 9 new incremental columns
      db.exec(`
        CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL, checksum TEXT);
        CREATE TABLE projects (
          id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active', deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE endpoints (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'mobile', created_at TEXT NOT NULL
        );
        CREATE TABLE requirements (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          code TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE pages (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
          code TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE milestones (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, version INTEGER NOT NULL,
          label TEXT NOT NULL, content TEXT NOT NULL, content_hash TEXT NOT NULL, confirmed_at TEXT NOT NULL
        );
        CREATE TABLE page_flow_rules (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE requirement_flows (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
          title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE requirement_flow_nodes (
          id TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
          page_id TEXT REFERENCES pages(id) ON DELETE RESTRICT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE annotations (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO projects VALUES ('p_old', 'old', 'Old Project', 'active', NULL, '${NOW}', '${NOW}');
        INSERT INTO endpoints VALUES ('e_old', 'p_old', 'APP', 'App', 'mobile', '${NOW}');
        INSERT INTO annotations VALUES ('a_old', 'p_old', 'Legacy note', '${NOW}', '${NOW}');
      `);

      // Mark all pre-v1.3.0 steps as already applied by copying from a fresh DB except the new step
      const refDb = openFreshDb();
      const priorVersions = (refDb
        .prepare("SELECT version FROM schema_migrations WHERE version <> '202612_v1_3_0_atomic_prototype_v2'")
        .all() as Array<{ version: string }>).map(r => r.version);
      refDb.close();
      const ins = db.prepare('INSERT INTO schema_migrations (version, applied_at, checksum) VALUES (?, ?, ?)');
      for (const v of priorVersions) ins.run(v, NOW, 'pre');

      runSchemaMigrations(db);
      runSchemaMigrations(db);

      assertSchemaComplete(db);
      const proj = db.prepare("SELECT prototype_mode, prototype_epoch FROM projects WHERE id='p_old'").get() as {
        prototype_mode: string;
        prototype_epoch: number;
      };
      assert.deepEqual({ ...proj }, { prototype_mode: 'legacy', prototype_epoch: 1 });
      const ann = db.prepare("SELECT view_key, anchor_v2, remap_status FROM annotations WHERE id='a_old'").get() as {
        view_key: string;
        anchor_v2: string;
        remap_status: string;
      };
      assert.deepEqual({ ...ann }, { view_key: '', anchor_v2: '', remap_status: '' });
      assertIntegrity(db);
    } finally {
      db.close();
    }
  });

  it('rejects all 25 negative invariant cases from §5.3', () => {
    const db = openFreshDb();
    try {
      seedBaseEntities(db);
      const htmlHash = putBlob(db, '<!doctype html><html><body>ok</body></html>');
      const cssHash = putBlob(db, '.btn { color: red; }');
      const pngHash = putBlob(db, 'fake-png-bytes');

      // 1. mobile endpoint with capsule=1 (INSERT & UPDATE)
      assert.throws(() => {
        db.prepare(
          `INSERT INTO endpoints (id, project_id, code, name, kind, shell_profile_json, created_at)
           VALUES ('ep_bad', 'prj_1', 'BAD', 'Bad', 'mobile', '{"capsule":true}', ?)`
        ).run(NOW);
      }, /capsule is only allowed on miniprogram endpoints/);
      assert.throws(() => {
        db.prepare(`UPDATE endpoints SET shell_profile_json = '{"capsule":true}' WHERE id = 'ep_mob'`).run();
      }, /capsule is only allowed on miniprogram endpoints/);

      // 2. blob size_bytes != length(bytes)
      assert.throws(() => {
        db.prepare('INSERT INTO content_blobs (hash, bytes, size_bytes, created_at) VALUES (?, ?, ?, ?)')
          .run(sha256('mismatch'), Buffer.from('abc'), 99, NOW);
      }, /CHECK constraint failed/);

      // 3. page_packages project_id != pages.project_id
      assert.throws(() => {
        createV2Package(db, { id: 'pkg_wrong_proj', projectId: 'prj_2', pageId: 'pg_1', indexHash: htmlHash });
      }, /FOREIGN KEY constraint failed/);

      // Prepare an unsealed v2 package for file/view/seal tests
      createV2Package(db, { id: 'pkg_v2_a', pageId: 'pg_1', indexHash: htmlHash });

      // 4. v2 package writing screen-1.html
      assert.throws(() => {
        db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_v2_a', 'screen-1.html', htmlHash, 'text/html');
      }, /v2 package allows only index\.html and whitelisted assets/);

      // 5. v2 package writing assets/theme.css
      assert.throws(() => {
        db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_v2_a', 'assets/theme.css', cssHash, 'text/css');
      }, /v2 package allows only index\.html and whitelisted assets/);

      // 6. v2 package writing assets/../x.png
      assert.throws(() => {
        db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_v2_a', 'assets/../x.png', pngHash, 'image/png');
      }, /CHECK constraint failed/);

      // Add valid index.html
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_v2_a', 'index.html', htmlHash, 'text/html');

      // 7. Sealing v2 package without default view
      assert.throws(() => {
        db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_v2_a');
      }, /v2 package seal requires index\.html and a default view/);

      // Add valid default view
      db.prepare(
        `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, is_default)
         VALUES ('pkg_v2_a', 'default', 'Main', 0, 'template', 1)`
      ).run();

      // 8. Second default view in same package
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, is_default)
           VALUES ('pkg_v2_a', 'second', 'Second', 1, 'template', 1)`
        ).run();
      }, /UNIQUE constraint failed/);

      // 9. scenario view missing scenario_json
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, scenario_json, is_default)
           VALUES ('pkg_v2_a', 'sc-bad', 'Scenario', 2, 'scenario', NULL, 0)`
        ).run();
      }, /CHECK constraint failed/);

      // 10. Uppercase view_key 'State-2'
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, is_default)
           VALUES ('pkg_v2_a', 'State-2', 'Bad Key', 3, 'template', 0)`
        ).run();
      }, /CHECK constraint failed/);

      // Create an unpublished shared asset (latest_version=0)
      db.prepare(
        `INSERT INTO shared_assets (id, project_id, logical_path, endpoint_kind, kind, draft_blob_hash, latest_version, created_at, updated_at)
         VALUES ('sa_1', 'prj_1', 'miniprogram/base.css', 'miniprogram', 'css', ?, 0, ?, ?)`
      ).run(cssHash, NOW, NOW);

      // 11. Referencing unpublished shared asset
      assert.throws(() => {
        db.prepare(`INSERT INTO page_shared_refs VALUES ('pkg_v2_a', 'miniprogram/base.css', 'css', 0)`).run();
      }, /shared ref must point to a published active asset in the same project/);

      // 12. shared_assets.latest_version pointing to non-existent version
      assert.throws(() => {
        db.prepare(`UPDATE shared_assets SET latest_version = 1 WHERE id = 'sa_1'`).run();
      }, /latest_version must reference a published version/);

      // Publish v1, then try skipping to v3
      db.prepare(
        `INSERT INTO shared_asset_versions (asset_id, version, blob_hash, published_by, published_at)
         VALUES ('sa_1', 1, ?, 'tester', ?)`
      ).run(cssHash, NOW);
      db.prepare(`UPDATE shared_assets SET latest_version = 1 WHERE id = 'sa_1'`).run();

      // 13. Shared asset version number skip (1 -> 3)
      assert.throws(() => {
        db.prepare(
          `INSERT INTO shared_asset_versions (asset_id, version, blob_hash, published_by, published_at)
           VALUES ('sa_1', 3, ?, 'tester', ?)`
        ).run(cssHash, NOW);
      }, /shared asset versions must be sequential/);

      // 14. page_nav_refs with uppercase target_page_key
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_nav_refs (package_id, project_id, ordinal, kind, target_page_key)
           VALUES ('pkg_v2_a', 'prj_1', 0, 'page', 'C-041')`
        ).run();
      }, /CHECK constraint failed/);

      // 15. page_heads pointing to unsealed package
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_heads (page_id, project_id, draft_package_id, revision, updated_by, updated_at)
           VALUES ('pg_1', 'prj_1', 'pkg_v2_a', 1, 'tester', ?)`
        ).run(NOW);
      }, /page_heads pointers must reference sealed packages of the right format/);

      // Seal pkg_v2_a
      db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_v2_a');

      // 16. page_heads pointing to another page's package (pg_2 -> pg_1's pkg_v2_a)
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_heads (page_id, project_id, draft_package_id, revision, updated_by, updated_at)
           VALUES ('pg_2', 'prj_1', 'pkg_v2_a', 1, 'tester', ?)`
        ).run(NOW);
      }, /FOREIGN KEY constraint failed/);

      // Create & seal a legacy archive package (format_version=1)
      db.prepare(
        `INSERT INTO page_packages (
          id, project_id, page_id, format_version, package_hash, index_hash, default_view,
          manifest_json, compiler_version, rules_version, origin, created_by, created_at
        ) VALUES ('pkg_legacy_1', 'prj_1', 'pg_1', 1, ?, NULL, 'default', '{}', '1.0.0', '1.0.0', 'legacy_archive', 'tester', ?)`
      ).run(sha256('legacy-1'), NOW);
      db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_legacy_1');

      // 17. page_heads setting legacy archive package as draft_package_id
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_heads (page_id, project_id, draft_package_id, revision, updated_by, updated_at)
           VALUES ('pg_1', 'prj_1', 'pkg_legacy_1', 1, 'tester', ?)`
        ).run(NOW);
      }, /page_heads pointers must reference sealed packages of the right format/);

      // 18. Modifying a sealed page_package
      assert.throws(() => {
        db.prepare(`UPDATE page_packages SET origin_ref = 'hack' WHERE id = 'pkg_v2_a'`).run();
      }, /sealed page_package is immutable/);

      // 19. Adding a file to a sealed package
      assert.throws(() => {
        db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_v2_a', 'assets/a.png', pngHash, 'image/png');
      }, /package sealed/);

      // 20. Deleting a view from a sealed package
      assert.throws(() => {
        db.prepare(`DELETE FROM page_views WHERE package_id = 'pkg_v2_a' AND view_key = 'default'`).run();
      }, /package sealed/);

      // Insert valid page_heads at revision=1
      db.prepare(
        `INSERT INTO page_heads (page_id, project_id, draft_package_id, legacy_package_id, revision, updated_by, updated_at)
         VALUES ('pg_1', 'prj_1', 'pkg_v2_a', 'pkg_legacy_1', 1, 'tester', ?)`
      ).run(NOW);

      // 21. page_heads revision jump 1 -> 5
      assert.throws(() => {
        db.prepare(`UPDATE page_heads SET revision = 5, updated_at = ? WHERE page_id = 'pg_1'`).run(NOW);
      }, /page_heads update violates CAS\/pointer rules/);

      // 22. Milestone locking an unsealed package
      createV2Package(db, { id: 'pkg_unsealed', pageId: 'pg_1', indexHash: htmlHash });
      assert.throws(() => {
        db.prepare(
          `INSERT INTO milestones (
            id, project_id, entity_type, entity_id, version, label, content, content_hash, package_id, confirmed_at
          ) VALUES ('ms_bad', 'prj_1', 'page_html', 'pg_1', 1, 'v1', '<html/>', ?, 'pkg_unsealed', ?)`
        ).run(htmlHash, NOW);
      }, /milestone must lock a sealed v2 package/);

      // 23. legacy_route_aliases pointing to another project's page
      db.prepare(
        `INSERT INTO migration_runs (id, project_id, compiler_version, rules_version, input_fingerprint, mode, status, started_by, started_at)
         VALUES ('run_1', 'prj_1', '1.0.0', '1.0.0', 'fp1', 'shadow', 'running', 'tester', ?)`
      ).run(NOW);
      assert.throws(() => {
        db.prepare(
          `INSERT INTO legacy_route_aliases (project_id, context_key, old_ref, status, target_page_id, confidence, run_id)
           VALUES ('prj_1', 'page:pg_1', 'file:a.html', 'resolved', 'pg_other', 'exact', 'run_1')`
        ).run();
      }, /alias target must be in the same project/);

      // 24. Modifying a published shared_asset_versions row
      assert.throws(() => {
        db.prepare(`UPDATE shared_asset_versions SET note = 'tamper' WHERE asset_id = 'sa_1' AND version = 1`).run();
      }, /shared_asset_versions is immutable/);

      // 25. origin='legacy_archive' with format_version=2
      assert.throws(() => {
        db.prepare(
          `INSERT INTO page_packages (
            id, project_id, page_id, format_version, package_hash, index_hash, default_view,
            manifest_json, compiler_version, rules_version, origin, created_by, created_at
          ) VALUES ('pkg_bad_origin', 'prj_1', 'pg_1', 2, ?, ?, 'default', '{}', '1.0.0', '1.0.0', 'legacy_archive', 'tester', ?)`
        ).run(sha256('bad-origin'), htmlHash, NOW);
      }, /CHECK constraint failed/);

      assertIntegrity(db);
    } finally {
      db.close();
    }
  });

  it('supports legacy archive, scenario v2 package, CAS update, milestone lock, and full project cascade delete', () => {
    const db = openFreshDb();
    try {
      seedBaseEntities(db);

      // Miniprogram endpoint allows capsule=true
      db.prepare(`UPDATE endpoints SET shell_profile_json = '{"capsule":true,"safeTop":54}' WHERE id = 'ep_mp'`).run();

      const legacyHtml = putBlob(db, '<html>legacy repair</html>');
      const legacyCss = putBlob(db, 'body { margin: 0; }');
      const v2Html = putBlob(db, '<!doctype html><html><body><div id="app"></div></body></html>');
      const logoPng = putBlob(db, 'png-logo');
      const sharedCss = putBlob(db, '.gm-card { padding: 12px; }');

      // Publish shared asset v1
      db.prepare(
        `INSERT INTO shared_assets (id, project_id, logical_path, endpoint_kind, kind, draft_blob_hash, latest_version, created_at, updated_at)
         VALUES ('sa_gm', 'prj_1', 'miniprogram/gm-base.css', 'miniprogram', 'css', ?, 0, ?, ?)`
      ).run(sharedCss, NOW, NOW);
      db.prepare(
        `INSERT INTO shared_asset_versions (asset_id, version, blob_hash, published_by, published_at)
         VALUES ('sa_gm', 1, ?, 'tester', ?)`
      ).run(sharedCss, NOW);
      db.prepare(`UPDATE shared_assets SET latest_version = 1 WHERE id = 'sa_gm'`).run();

      // 1. Legacy archive package (format_version=1) with arbitrary nested paths & theme.css
      db.prepare(
        `INSERT INTO page_packages (
          id, project_id, page_id, format_version, package_hash, index_hash, default_view,
          manifest_json, compiler_version, rules_version, origin, created_by, created_at
        ) VALUES ('pkg_arc', 'prj_1', 'pg_1', 1, ?, NULL, 'default', '{}', '1.0.0', '1.0.0', 'legacy_archive', 'tester', ?)`
      ).run(sha256('arc'), NOW);
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_arc', 'repair/m-r01.html', legacyHtml, 'text/html');
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_arc', 'theme.css', legacyCss, 'text/css');
      db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_arc');

      // 2. Scenario v2 package (format_version=2) with scenario views, whitelisted asset, shared ref & nav ref
      createV2Package(db, { id: 'pkg_sc_v1', pageId: 'pg_1', indexHash: v2Html, defaultView: 'default' });
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_sc_v1', 'index.html', v2Html, 'text/html');
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_sc_v1', 'assets/logo.png', logoPng, 'image/png');
      db.prepare(
        `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, scenario_json, is_default, legacy_file)
         VALUES
           ('pkg_sc_v1', 'default', 'Default', 0, 'scenario', '{"mode":"default"}', 1, 'screen-1.html'),
           ('pkg_sc_v1', 'pwd-err', 'Password Error', 1, 'scenario', '{"mode":"pwd-err"}', 0, 'state-pwd-err.html')`
      ).run();
      db.prepare(`INSERT INTO page_shared_refs VALUES ('pkg_sc_v1', 'miniprogram/gm-base.css', 'css', 0)`).run();
      db.prepare(
        `INSERT INTO page_nav_refs (package_id, project_id, ordinal, source_view, kind, target_page_key, target_view)
         VALUES ('pkg_sc_v1', 'prj_1', 0, 'default', 'page', 'c-002', '')`
      ).run();
      db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_sc_v1');

      // Set page_heads with draft=pkg_sc_v1 and legacy=pkg_arc
      db.prepare(
        `INSERT INTO page_heads (page_id, project_id, draft_package_id, legacy_package_id, revision, updated_by, updated_at)
         VALUES ('pg_1', 'prj_1', 'pkg_sc_v1', 'pkg_arc', 1, 'tester', ?)`
      ).run(NOW);

      // Lock milestone to sealed v2 package
      db.prepare(
        `INSERT INTO milestones (
          id, project_id, entity_type, entity_id, version, label, content, content_hash, package_id, confirmed_at
        ) VALUES ('ms_1', 'prj_1', 'page_html', 'pg_1', 1, 'v1', '<html/>', ?, 'pkg_sc_v1', ?)`
      ).run(v2Html, NOW);

      // Seal a second v2 package and perform CAS revision 1 -> 2
      createV2Package(db, { id: 'pkg_sc_v2', pageId: 'pg_1', indexHash: v2Html, defaultView: 'default' });
      db.prepare('INSERT INTO page_package_files VALUES (?, ?, ?, ?)').run('pkg_sc_v2', 'index.html', v2Html, 'text/html');
      db.prepare(
        `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, scenario_json, is_default)
         VALUES ('pkg_sc_v2', 'default', 'Default v2', 0, 'scenario', '{"mode":"v2"}', 1)`
      ).run();
      db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(NOW, 'pkg_sc_v2');
      db.prepare(
        `UPDATE page_heads
         SET draft_package_id = 'pkg_sc_v2', previous_package_id = 'pkg_sc_v1', revision = 2, updated_at = ?
         WHERE page_id = 'pg_1' AND revision = 1`
      ).run(NOW);

      // Record migration run, alias, and per-page result
      db.prepare(
        `INSERT INTO migration_runs (id, project_id, compiler_version, rules_version, input_fingerprint, mode, status, started_by, started_at)
         VALUES ('run_ok', 'prj_1', '1.0.0', '1.0.0', 'fp-ok', 'cutover', 'done', 'tester', ?)`
      ).run(NOW);
      db.prepare(
        `INSERT INTO legacy_route_aliases (project_id, context_key, old_ref, status, target_page_id, target_view, confidence, run_id)
         VALUES ('prj_1', 'page:pg_1', 'file:state-pwd-err.html', 'resolved', 'pg_1', 'pwd-err', 'exact', 'run_ok')`
      ).run();
      db.prepare(
        `INSERT INTO migration_page_results (run_id, page_id, source_fingerprint, archetype, legacy_package_id, result_package_id, status)
         VALUES ('run_ok', 'pg_1', 'sfp1', 'scenario', 'pkg_arc', 'pkg_sc_v1', 'ok')`
      ).run();

      // Cascade delete project prj_1 (must clean sealed packages, views, shared asset versions, etc.)
      db.prepare("DELETE FROM projects WHERE id = 'prj_1'").run();

      for (const tbl of [
        'page_packages', 'page_package_files', 'page_views', 'page_nav_refs',
        'page_shared_refs', 'page_heads', 'shared_assets', 'shared_asset_versions',
        'legacy_route_aliases', 'migration_runs', 'migration_page_results',
      ]) {
        const count = Number((db.prepare(`SELECT COUNT(*) AS n FROM ${tbl}`).get() as { n: number }).n);
        assert.equal(count, 0, `${tbl} should have 0 rows after project cascade delete`);
      }

      assertIntegrity(db);
    } finally {
      db.close();
    }
  });
});
