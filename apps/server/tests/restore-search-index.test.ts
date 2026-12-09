import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

// Page search is an FTS5 virtual table whose shadow tables SQLite forbids writing directly.
// A restore must skip them and rebuild the index from the restored pages.
test('database restore rebuilds page search from the restored pages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-fts-'));
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true, logger: false });
  try {
    const page = app.db
      .prepare('SELECT id, project_id, title FROM pages WHERE deleted_at IS NULL AND title <> \'\' LIMIT 1')
      .get() as { id: string; project_id: string; title: string };
    assert.ok(page, 'demo data has a page');
    const search = async (q: string) => {
      const res = await app.inject({ method: 'GET', url: `/api/projects/${page.project_id}/search?q=${encodeURIComponent(q)}` });
      assert.equal(res.statusCode, 200);
      return JSON.stringify(res.json());
    };
    const snapshot = join(dir, 'full.sqlite');
    app.db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

    app.db.prepare('UPDATE pages SET title = ? WHERE id = ?').run('恢复后应消失的标题', page.id);
    assert.match(await search('恢复后应消失'), new RegExp(page.id));

    const restored = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { sqliteBase64: readFileSync(snapshot).toString('base64') }
    });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.doesNotMatch(await search('恢复后应消失'), new RegExp(page.id));
    assert.match(await search(page.title), new RegExp(page.id));
    const indexed = app.db.prepare('SELECT COUNT(*) AS n FROM pages_fts').get() as { n: number };
    const active = app.db.prepare('SELECT COUNT(*) AS n FROM pages WHERE deleted_at IS NULL').get() as { n: number };
    assert.equal(indexed.n, active.n);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('business table enumeration excludes the derived search index and its shadow tables', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { initSchema } = await import('../src/db/schema.js');
  const { listTables } = await import('../src/db/connection.js');
  const db = new DatabaseSync(':memory:');
  try {
    initSchema(db);
    const tables = listTables(db);
    assert.ok(tables.includes('pages') && tables.includes('page_spec_revisions'));
    assert.deepEqual(tables.filter(name => name.startsWith('pages_fts')), []);
  } finally {
    db.close();
  }
});

test('a database file holding only a virtual table is refused, not initialised', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { verifyPersimDatabaseBeforeWrite } = await import('../src/db/database-identity.js');
  const dir = mkdtempSync(join(tmpdir(), 'foreign-fts-'));
  const file = join(dir, 'notes.db');
  try {
    const foreign = new DatabaseSync(file);
    // "sqliteNotes" also guards against LIKE 'sqlite_%' treating the underscore as a wildcard.
    foreign.exec("CREATE VIRTUAL TABLE sqliteNotes USING fts5(body); INSERT INTO sqliteNotes(body) VALUES ('keep me')");
    foreign.close();
    assert.throws(() => verifyPersimDatabaseBeforeWrite(file), /拒绝打开非 Persim PM 数据库/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('internal sqlite_ tables are excluded by prefix, not by a LIKE wildcard', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { listTables } = await import('../src/db/connection.js');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE sqliteNotes (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT)');
    assert.deepEqual(listTables(db), ['sqliteNotes', 't']);
  } finally {
    db.close();
  }
});
