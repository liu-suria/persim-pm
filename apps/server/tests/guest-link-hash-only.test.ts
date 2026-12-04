import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { initSchema } from '../src/db/schema.js';
import { rollingBackupsDirectory } from '../src/db/rolling-backup-layout.js';
import { runSqliteMaintenance } from '../src/db/maintenance.js';

// Owner decision 2026-12-04: a guest link is kept as its hash only. The full link appears once, in the
// create response; lists never carry it, and links made earlier keep working.
it('keeps only the hash of a guest link and still opens links that were sent earlier', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());
  const projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '评审', slug: 'hash-only' } })).json().id;
  const created = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/guest-links`, payload: { scopeType: 'project', label: '终审' } });
  assert.equal(created.statusCode, 201);
  const { token, sharePath, link } = created.json();
  assert.equal(sharePath, `/guest/${token}`);
  assert.equal(link.token, undefined);
  assert.equal(link.sharePath, undefined);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));
  assert.doesNotMatch((await app.inject({ url: `/api/projects/${projectId}/guest-links` })).body, new RegExp(token));

  // A release from before the decision (rolled back to, or whose backup was restored) wrote the token.
  // The column is kept so that release can still create links; every start empties it again.
  app.db.prepare('UPDATE guest_links SET share_token=?').run(token);
  initSchema(app.db);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));

  const opened = await app.inject({ url: sharePath });
  assert.equal(opened.statusCode < 400, true, `the earlier link still opens (${opened.statusCode})`);
});

it('never copies a restore point that still holds link tokens off site; a fresh clean one goes instead', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-offsite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  // An old restore point: made while the token was still stored.
  db.exec("INSERT INTO guest_links(id,project_id,token_hash,share_token,created_at) VALUES('g','p','h','plain-token-marker','now')");
  const old = runSqliteMaintenance(db, dbPath, { createBackup: true });
  assert.ok(old.backupFile);
  initSchema(db); // the next start
  assert.equal(db.prepare('SELECT share_token FROM guest_links').get()!.share_token, null);

  const res = runSqliteMaintenance(db, dbPath, { copyDir });
  assert.ok(res.backupFile, 'a fresh restore point was taken because the newest one held tokens');
  assert.equal(res.offsite?.status, 'verified');
  const sent = readdirSync(copyDir).filter(f => f.endsWith('.sqlite'));
  assert.equal(sent.length, 1);
  assert.equal(sent.includes(old.backupFile!), false, 'the tainted restore point stayed on this host');
  assert.ok(sent.includes(res.backupFile!));
  for (const f of sent) {
    const copy = new DatabaseSync(join(copyDir, f), { readOnly: true });
    try { assert.equal(copy.prepare('SELECT count(*) AS n FROM guest_links WHERE share_token IS NOT NULL').get()!.n, 0); } finally { copy.close(); }
  }
  assert.ok(readdirSync(rollingBackupsDirectory(dbPath)).includes(old.backupFile!), 'it is still kept locally until rotation');
});

it('no server code writes the retired share_token column', async () => {
  const { readFileSync, readdirSync: ls, statSync } = await import('node:fs');
  const root = join(import.meta.dirname, '..', 'src');
  const allowed = new Set(['db/schema/review.ts', 'db/guest-token-scrub.ts', 'db/migrations/steps-2026-11a.ts']);
  const hits: string[] = [];
  const walk = (p: string) => {
    for (const e of ls(p)) {
      const f = join(p, e);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.tsx?$/.test(f) && !allowed.has(f.slice(root.length + 1)) && readFileSync(f, 'utf8').includes('share_token')) hits.push(f.slice(root.length + 1));
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
