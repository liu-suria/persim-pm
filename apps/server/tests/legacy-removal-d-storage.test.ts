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
// archive, view file names, every retired ledger table with a row, and one blob nothing references.
const RETIRED = ['milestone_page_packages', 'milestone_asset_blobs', 'milestone_asset_files', 'page_previous_packages',
  'page_file_commits', 'project_api_docs', 'migration_runs', 'legacy_route_aliases', 'migration_page_results'];
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const names = (db: DatabaseSync, type: string) =>
  (db.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type) as Array<{ name: string }>).map(row => row.name);
/** Table shape without the quoting and spacing a rename leaves behind. */
const shape = (db: DatabaseSync, table: string) => String((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql)
  .replace(/"/g, '').replace(/IF NOT EXISTS /, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();

test('upgrading drops the v1 archive storage and leaves every v2 package, head and release intact', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-d-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'old.sqlite');
  writeFileSync(file, gunzipSync(readFileSync(new URL('./fixtures/r1-schema/pre-legacy-d.sqlite.gz', import.meta.url))));
  const old = new DatabaseSync(file);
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
      assert.equal(db.prepare("SELECT count(*) c FROM page_package_files WHERE package_id = 'pkg_v1'").get()?.c, 0);
      assert.deepEqual(db.prepare('SELECT page_id, draft_package_id, revision FROM page_heads ORDER BY page_id').all().map(row => ({ ...row })),
        [{ page_id: 'pg_1', draft_package_id: 'pkg_a', revision: 2 }, { page_id: 'pg_2', draft_package_id: 'pkg_b', revision: 1 }]);
      assert.equal(db.prepare("SELECT package_id FROM milestones WHERE id = 'ms_1'").get()?.package_id, 'pkg_a');
      assert.equal(db.prepare("SELECT count(*) c FROM page_shared_refs WHERE package_id = 'pkg_a'").get()?.c, 1);

      const blobs = new Set((db.prepare('SELECT hash FROM content_blobs').all() as Array<{ hash: string }>).map(row => row.hash));
      assert.ok(!blobs.has(sha('<html>legacy only</html>')) && !blobs.has(sha('body{margin:0}')), 'v1-only blobs deleted');
      assert.ok(!blobs.has(sha('already orphaned before upgrade')), 'unreferenced blobs deleted');
      assert.ok(blobs.has(sha('<!doctype html><html><body>v2 shared with legacy</body></html>')), 'blob shared with v2 kept');
      assert.ok(blobs.has(sha('.gm{padding:1px}')), 'shared asset blob kept');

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
  const atomicTriggers = (db: DatabaseSync) => (db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name`).all() as Array<{ name: string; sql: string }>)
    .filter(row => (ATOMIC_PROTOTYPE_TRIGGER_NAMES as readonly string[]).includes(row.name)).map(row => [row.name, row.sql.replace(/\s+/g, ' ')]);
  assert.deepEqual(atomicTriggers(upgraded), atomicTriggers(fresh));
});
