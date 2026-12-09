import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { initSchema } from '../src/db/schema.js';
import { ATOMIC_PROTOTYPE_TRIGGER_NAMES } from '../src/db/schema/atomic-prototype.js';

// pre-legacy-d.sqlite.gz is a database written by the release before this step (main cb043885): two pages,
// a v1 archive package with a file it shares with the v2 package derived from it, a head pointing at the
// archive, view file names, every retired ledger table with a row, an API doc written after the legacy-b
// import (a rolled-back server), and blobs each held by only one kind of reference.
const RETIRED = ['milestone_page_packages', 'milestone_asset_blobs', 'milestone_asset_files', 'page_previous_packages',
  'page_file_commits', 'project_api_docs', 'migration_runs', 'legacy_route_aliases', 'migration_page_results'];
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const names = (db: DatabaseSync, type: string) =>
  (db.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type) as Array<{ name: string }>).map(row => row.name);
/** Table shape without the quoting and spacing a rename leaves behind. */
const fixture = () => gunzipSync(readFileSync(new URL('./fixtures/r1-schema/pre-legacy-d.sqlite.gz', import.meta.url)));
const indexes = (db: DatabaseSync) => (db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
  AND tbl_name IN ('page_packages', 'page_heads', 'page_views') ORDER BY name`).all() as Array<{ name: string; sql: string }>)
  .map(row => [row.name, row.sql.replace(/IF NOT EXISTS /, '').replace(/"/g, '').replace(/\s+/g, ' ')]);
const shape = (db: DatabaseSync, table: string) => String((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql)
  .replace(/"/g, '').replace(/IF NOT EXISTS /, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();

test('upgrading drops the v1 archive storage and leaves every v2 package, head and release intact', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-d-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'old.sqlite');
  writeFileSync(file, fixture());
  const old = new DatabaseSync(file);
  // 'doc' was written after the legacy-b import; 'gone' was imported then and its contract later deleted by a user.
  old.exec(`UPDATE project_api_docs SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'doc';
    INSERT INTO project_api_docs VALUES ('gone', 'prj_1', 'gone-doc', 'Gone', '{"url":"https://example.test/gone"}', '2026-01-01T00:00:00.000Z')`);
  assert.equal(old.prepare('SELECT count(*) c FROM page_packages WHERE format_version = 1').get()?.c, 1);
  const v2Before = old.prepare(`SELECT id, package_hash, index_hash, manifest_json, sealed_at FROM page_packages
    WHERE format_version = 2 ORDER BY id`).all();
  old.close();

  for (let boot = 0; boot < 2; boot++) {
    const app = await createApp({ dbPath: file });
    try {
      const db = app.db;
      const tables = names(db, 'table');
      for (const table of RETIRED) assert.ok(!tables.includes(table), `${table} dropped`);
      assert.ok(!names(db, 'trigger').includes('cleanup_milestone_asset'));
      for (const trigger of ATOMIC_PROTOTYPE_TRIGGER_NAMES) assert.ok(names(db, 'trigger').includes(trigger), `${trigger} restored`);

      assert.deepEqual(db.prepare(`SELECT id, package_hash, index_hash, manifest_json, sealed_at FROM page_packages ORDER BY id`).all(), v2Before);
      assert.equal(db.prepare("SELECT parent_package_id FROM page_packages WHERE id = 'pkg_a'").get()?.parent_package_id, null);
      for (const child of ['page_package_files', 'page_views', 'page_nav_refs', 'page_shared_refs'])
        assert.equal(db.prepare(`SELECT count(*) c FROM ${child} WHERE package_id = 'pkg_v1'`).get()?.c, 0, child);
      assert.equal(db.prepare("SELECT value FROM persim_meta WHERE key = 'schema_version'").get()?.value, '112');
      const late = db.prepare(`SELECT title, spec_text FROM api_contracts WHERE spec_text LIKE '%"x-legacy-doc-key": "late-doc"%'`).all();
      assert.equal(late.length, 1, 'a doc the legacy-b import never saw is imported before its table is dropped');
      assert.match(String(late[0]!.spec_text), /example\.test\/late/);
      assert.equal(db.prepare(`SELECT count(*) c FROM api_contracts WHERE spec_text LIKE '%gone-doc%'`).get()?.c, 0, 'a deleted contract stays deleted');
      assert.deepEqual(db.prepare('SELECT page_id, draft_package_id, revision FROM page_heads ORDER BY page_id').all().map(row => ({ ...row })),
        [{ page_id: 'pg_1', draft_package_id: 'pkg_a', revision: 2 }, { page_id: 'pg_2', draft_package_id: 'pkg_b', revision: 1 }]);
      assert.equal(db.prepare("SELECT package_id FROM milestones WHERE id = 'ms_1'").get()?.package_id, 'pkg_a');
      assert.equal(db.prepare("SELECT count(*) c FROM page_shared_refs WHERE package_id = 'pkg_a'").get()?.c, 1);

      const blobs = new Set((db.prepare('SELECT hash FROM content_blobs').all() as Array<{ hash: string }>).map(row => row.hash));
      assert.ok(!blobs.has(sha('<html>legacy only</html>')) && !blobs.has(sha('body{margin:0}')), 'v1-only blobs deleted');
      assert.ok(!blobs.has(sha('already orphaned before upgrade')), 'unreferenced blobs deleted');
      assert.ok(blobs.has(sha('<!doctype html><html><body>v2 shared with legacy</body></html>')), 'blob shared with v2 kept');
      assert.ok(blobs.has(sha('.gm{padding:1px}')), 'published shared asset blob kept');
      assert.ok(blobs.has(sha('.gm{padding:2px} /* unpublished draft */')), 'shared asset draft blob kept');
      assert.ok(!blobs.has(sha('<svg>v1 only</svg>')), 'v1 asset blob deleted');

      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);

      // Invariants hold on the rebuilt tables: no format-1 package, no write to a sealed package, CAS on heads.
      assert.throws(() => db.prepare(`INSERT INTO page_packages (id, project_id, page_id, format_version, package_hash, index_hash,
        manifest_json, compiler_version, rules_version, origin, created_by, created_at)
        VALUES ('x','prj_1','pg_1',1,?,?,'{}','1','1','legacy_archive','t','t')`).run(sha('x'), sha('.gm{padding:1px}')), /CHECK constraint failed/);
      assert.throws(() => db.prepare("UPDATE page_packages SET origin_ref = 'x' WHERE id = 'pkg_a'").run(), /sealed page_package is immutable/);
      assert.throws(() => db.prepare("UPDATE page_heads SET revision = 9 WHERE page_id = 'pg_1'").run(), /CAS/);
      assert.throws(() => db.prepare("DELETE FROM page_views WHERE package_id = 'pkg_a'").run(), /package sealed/);
    } finally {
      await app.close();
    }
  }

  // An upgraded database has the same table shapes as a fresh install.
  const upgraded = new DatabaseSync(file);
  const fresh = new DatabaseSync(':memory:');
  t.after(() => { upgraded.close(); fresh.close(); });
  fresh.exec('PRAGMA foreign_keys = ON');
  initSchema(fresh);
  for (const table of ['page_packages', 'page_heads', 'page_views']) assert.equal(shape(upgraded, table), shape(fresh, table), table);
  assert.deepEqual(indexes(upgraded), indexes(fresh));
  const atomicTriggers = (db: DatabaseSync) => (db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name`).all() as Array<{ name: string; sql: string }>)
    .filter(row => (ATOMIC_PROTOTYPE_TRIGGER_NAMES as readonly string[]).includes(row.name)).map(row => [row.name, row.sql.replace(/\s+/g, ' ')]);
  assert.deepEqual(atomicTriggers(upgraded), atomicTriggers(fresh));
});

test('a failure part way leaves the old database untouched: no table dropped, no package deleted', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-d-fail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'old.sqlite');
  writeFileSync(file, fixture());
  const old = new DatabaseSync(file);
  old.exec('CREATE VIEW head_report AS SELECT page_id, revision FROM page_heads');
  old.close();
  await assert.rejects(createApp({ dbPath: file }), /views depend on retired or rebuilt tables: head_report/);
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => db.close());
  for (const table of RETIRED) assert.ok(names(db, 'table').includes(table), `${table} kept`);
  assert.equal(db.prepare('SELECT count(*) c FROM page_packages WHERE format_version = 1').get()?.c, 1);
  assert.equal(db.prepare("SELECT count(*) c FROM page_heads WHERE legacy_package_id = 'pkg_v1'").get()?.c, 1);
  assert.equal(db.prepare("SELECT count(*) c FROM schema_migrations WHERE version LIKE '2026_12_legacy_d%'").get()?.c, 0);
  assert.equal(db.prepare("SELECT value FROM persim_meta WHERE key = 'schema_version'").get()?.value, '111', 'version moves only with the DDL');
});
