import assert from 'node:assert/strict';
import { it } from 'node:test';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { initSchema } from '../src/db/schema.js';
import { listTables } from '../src/db/connection.js';
import { hasColumn } from '../src/db/migrations/helpers.js';
import { applyStagedDatabase } from '../src/db/restore-database.js';
import { rollingBackupFilename, rollingBackupsDirectory } from '../src/db/rolling-backup-layout.js';
import { isBackupDue, isOffsiteCopyDue, runSqliteMaintenance } from '../src/db/maintenance.js';

const DROP_STEP = '202612_v1_2_33_drop_guest_link_share_token';

/** Simulates a pre-1.2.33 database that still has guest_links.share_token with a plaintext token. */
function seedLegacyShareToken(db: DatabaseSync, token: string): void {
  db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
  db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(DROP_STEP);
  db.prepare('UPDATE guest_links SET share_token = ?').run(token);
}

// Owner decision 2026-12-04: a guest link is kept as its hash only. The full link appears once, in the
// create response; lists never carry it, and links made earlier keep working.
it('keeps only the hash of a guest link, drops share_token on upgrade, and still opens earlier links', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());
  assert.equal(hasColumn(app.db, 'guest_links', 'share_token'), false);

  const projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '评审', slug: 'hash-only' } })).json().id;
  const created = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/guest-links`, payload: { scopeType: 'project', label: '终审' } });
  assert.equal(created.statusCode, 201);
  const { token, sharePath, link } = created.json();
  assert.equal(sharePath, `/guest/${token}`);
  assert.equal(link.token, undefined);
  assert.equal(link.sharePath, undefined);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));
  assert.doesNotMatch((await app.inject({ url: `/api/projects/${projectId}/guest-links` })).body, new RegExp(token));

  // Upgrading a legacy DB that still has share_token drops the column completely.
  seedLegacyShareToken(app.db, token);
  initSchema(app.db);
  assert.equal(hasColumn(app.db, 'guest_links', 'share_token'), false);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));

  const opened = await app.inject({ url: sharePath });
  assert.equal(opened.statusCode < 400, true, `the earlier link still opens (${opened.statusCode})`);
});

it('restores PRAGMA secure_delete to its original value (OFF/ON/FAST) after dropping share_token', () => {
  const modes = [
    ['OFF', 0],
    ['ON', 1],
    ['FAST', 2]
  ] as const;
  for (const [label, expected] of modes) {
    const db = new DatabaseSync(':memory:');
    try {
      initSchema(db);
      db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
      db.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
      seedLegacyShareToken(db, 'secret-token-' + label);
      db.exec(`PRAGMA secure_delete = ${label}`);
      initSchema(db);
      assert.equal(hasColumn(db, 'guest_links', 'share_token'), false);
      const actual = Number((db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete);
      assert.equal(actual, expected, `secure_delete should be restored to ${label} (${expected})`);
    } finally {
      db.close();
    }
  }
});

it('restoring an older backup with plaintext share_token never lets plaintext enter the restored DB', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-restore-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = 'legacy-backup-plain-token-998877';

  // Build an old backup containing plaintext share_token.
  const backupPath = join(dir, 'old-backup.sqlite');
  const oldDb = new DatabaseSync(backupPath);
  initSchema(oldDb);
  oldDb.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  oldDb.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
  seedLegacyShareToken(oldDb, marker);
  oldDb.close();

  // Stage-migrate the old backup (the exact path recovery-routes.ts uses) and apply to a live disk DB.
  const stagedDb = new DatabaseSync(backupPath);
  initSchema(stagedDb);
  const srcTables = listTables(stagedDb);
  assert.equal(hasColumn(stagedDb, 'guest_links', 'share_token'), false);
  stagedDb.close();

  const livePath = join(dir, 'live.db');
  const liveDb = new DatabaseSync(livePath);
  t.after(() => liveDb.close());
  liveDb.exec('PRAGMA journal_mode = WAL');
  initSchema(liveDb);
  applyStagedDatabase(liveDb, backupPath, srcTables);
  liveDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();

  assert.equal(hasColumn(liveDb, 'guest_links', 'share_token'), false);
  assert.equal(liveDb.prepare('SELECT count(*) AS n FROM guest_links').get()!.n, 1);
  assert.doesNotMatch(JSON.stringify(liveDb.prepare('SELECT * FROM guest_links').all()), new RegExp(marker));
  assert.equal(readFileSync(livePath).includes(Buffer.from(marker)), false, 'no plaintext bytes in restored db file');
});

it('never copies a restore point that still holds link tokens off site, and tidying the WAL makes no backup', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-offsite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
  // An old restore point: made while the token was still stored.
  seedLegacyShareToken(db, 'plain-token-marker');
  const old = runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 1 });
  assert.ok(old.backupFile);

  // Upgrade drops the column.
  initSchema(db);
  assert.equal(hasColumn(db, 'guest_links', 'share_token'), false);

  // Tidying the WAL (no backup asked for) neither takes nor rotates a restore point.
  const tidy = runSqliteMaintenance(db, dbPath, { copyDir, maxBackups: 1 });
  assert.equal(tidy.backupFile, undefined);
  assert.deepEqual(readdirSync(rollingBackupsDirectory(dbPath)).filter(f => f.endsWith('.sqlite')), [old.backupFile]);
  assert.equal(tidy.offsite?.status, 'pending');
  assert.deepEqual(readdirSync(copyDir).filter(f => f.endsWith('.sqlite')), [], 'the tainted restore point stayed on this host');

  // Repeat maintenance reuses the per-file (name, size, mtime) cache without re-opening the backup.
  const oldPath = join(rollingBackupsDirectory(dbPath), old.backupFile!);
  chmodSync(oldPath, 0o000);
  try {
    const cachedTidy = runSqliteMaintenance(db, dbPath, { copyDir, maxBackups: 1 });
    assert.equal(cachedTidy.offsite?.status, 'pending');
    assert.deepEqual(readdirSync(copyDir).filter(f => f.endsWith('.sqlite')), []);
  } finally {
    chmodSync(oldPath, 0o600);
  }

  // Replacing the file (changing size/mtime) invalidates the cache and re-inspects it.
  const cleanFile = join(dir, 'clean.sqlite');
  const cleanDb = new DatabaseSync(cleanFile);
  initSchema(cleanDb);
  cleanDb.close();
  copyFileSync(cleanFile, oldPath);
  const future = new Date(Date.now() + 10_000);
  utimesSync(oldPath, future, future);
  const afterReplace = runSqliteMaintenance(db, dbPath, { copyDir, maxBackups: 1 });
  assert.equal(afterReplace.offsite?.status, 'verified');
  assert.deepEqual(readdirSync(copyDir).filter(f => f.endsWith('.sqlite')), [old.backupFile]);

  // The next backup is clean and goes off site.
  const next = runSqliteMaintenance(db, dbPath, { createBackup: true, copyDir, maxBackups: 2 });
  assert.equal(next.offsite?.status, 'verified');
  const sent = readdirSync(copyDir).filter(f => f.endsWith('.sqlite'));
  assert.equal(sent.includes(next.backupFile!), true);
  const copy = new DatabaseSync(join(copyDir, next.backupFile!), { readOnly: true });
  try {
    assert.equal(hasColumn(copy, 'guest_links', 'share_token'), false);
  } finally {
    copy.close();
  }
});

it('retries the drop-column checkpoint until a WAL reader releases and plaintext is gone from the database file', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-wal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
  seedLegacyShareToken(db, 'plain-token-marker');
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  const fileHolds = () => readFileSync(dbPath).includes(Buffer.from('plain-token-marker'));
  const stepRecorded = () => Boolean(db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(DROP_STEP));
  assert.ok(fileHolds());

  // A reader holds the WAL while the upgrade runs.
  const reader = new DatabaseSync(dbPath, { readOnly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) FROM guest_links').get();
  assert.throws(() => initSchema(db), /WAL 检查点/);
  assert.equal(hasColumn(db, 'guest_links', 'share_token'), false, 'column is already dropped');
  assert.equal(stepRecorded(), false, 'step stays unrecorded until checkpoint completes');
  assert.ok(fileHolds(), 'old page is still in the file while the reader blocks the checkpoint');

  // A retry while the reader still holds the WAL still refuses to record completion.
  assert.throws(() => initSchema(db), /WAL 检查点/);
  assert.equal(stepRecorded(), false);
  reader.exec('COMMIT');
  reader.close();

  // Once the reader releases, retrying initSchema completes the checkpoint and records the step.
  initSchema(db);
  assert.equal(stepRecorded(), true);
  assert.equal(fileHolds(), false);
});

it('distinguishes a legacy verified receipt from a clean snapshot and schedules a clean replacement only when backups are allowed', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-legacy-receipt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
  seedLegacyShareToken(db, 'legacy-verified-plain-token');

  // Legacy release created a tainted backup and delivered it off site with status=verified.
  const old = runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 2 });
  assert.ok(old.backupFile);
  const backupsDir = rollingBackupsDirectory(dbPath);
  mkdirSync(copyDir, { recursive: true });
  copyFileSync(join(backupsDir, old.backupFile!), join(copyDir, old.backupFile!));
  writeFileSync(
    join(backupsDir, '.offsite.json'),
    JSON.stringify({ destination: copyDir, filenames: [old.backupFile], status: 'verified', filename: old.backupFile })
  );

  // Upgrade drops share_token on the live DB.
  initSchema(db);

  // Even though the old receipt said verified and the backup is <24h old:
  assert.equal(isOffsiteCopyDue(dbPath, copyDir), true);
  assert.equal(isBackupDue(dbPath, 24, Date.now(), copyDir), true, 'scheduled backup flow asks for a clean snapshot promptly');
  assert.equal(isBackupDue(dbPath, 0, Date.now(), copyDir), false, 'never schedules a snapshot when automatic backups are disabled');

  // WAL tidy alone does not create or rotate a snapshot, and downgrades the stale verified receipt to pending.
  const tidy = runSqliteMaintenance(db, dbPath, { copyDir, maxBackups: 2 });
  assert.equal(tidy.backupFile, undefined);
  assert.equal(tidy.offsite?.status, 'pending');
  assert.deepEqual(readdirSync(backupsDir).filter(f => f.endsWith('.sqlite')), [old.backupFile]);

  // Backup-allowed flow creates a clean snapshot and delivers it off site as cleanVerified.
  const clean = runSqliteMaintenance(db, dbPath, { createBackup: true, copyDir, maxBackups: 2 });
  assert.ok(clean.backupFile);
  assert.equal(clean.offsite?.status, 'verified');
  assert.equal(clean.offsite?.filename, clean.backupFile);
  const receipt = JSON.parse(readFileSync(join(backupsDir, '.offsite.json'), 'utf8'));
  assert.equal(receipt.cleanVerified, true);
  assert.equal(isOffsiteCopyDue(dbPath, copyDir), false);
  assert.equal(isBackupDue(dbPath, 24, Date.now(), copyDir), false);
});

it('erases all plaintext tokens across a multi-page 400-row database created with secure_delete=OFF', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-multipage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA secure_delete = OFF');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
  db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(DROP_STEP);
  const insert = db.prepare('INSERT INTO guest_links(id,project_id,token_hash,share_token,created_at) VALUES(?,?,?,?,?)');
  const markers: string[] = [];
  for (let i = 0; i < 400; i++) {
    const marker = `multipage-secret-token-${String(i).padStart(4, '0')}-xyz`;
    markers.push(marker);
    insert.run(`g_${i}`, 'p', `hash_${i}`, marker, 'now');
  }
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  assert.ok(readFileSync(dbPath).includes(Buffer.from(markers[0]!)));

  initSchema(db);
  assert.equal(hasColumn(db, 'guest_links', 'share_token'), false);
  assert.equal(Number(db.prepare('SELECT count(*) AS n FROM guest_links').get()!.n), 400);
  const raw = readFileSync(dbPath);
  const surviving = markers.filter(m => raw.includes(Buffer.from(m)));
  assert.deepEqual(surviving, [], 'VACUUM + TRUNCATE checkpoint must remove every plaintext marker across all pages');
});

it('retries VACUUM if interrupted after DROP COLUMN, compacts physical remnants before off-site delivery, and binds cleanVerified receipts to file digests', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-retry-vacuum-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA secure_delete = OFF');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
  db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(DROP_STEP);
  const insert = db.prepare('INSERT INTO guest_links(id,project_id,token_hash,share_token,created_at) VALUES(?,?,?,?,?)');
  const markers: string[] = [];
  for (let i = 0; i < 400; i++) {
    const marker = `retry-vacuum-secret-${String(i).padStart(4, '0')}-xyz`;
    markers.push(marker);
    insert.run(`g_${i}`, 'p', `hash_${i}`, marker, 'now');
  }
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();

  // Simulate crash right after DROP COLUMN before VACUUM: column is gone, step unrecorded, physical remnants remain.
  db.exec('ALTER TABLE guest_links DROP COLUMN share_token');
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  const remnantsBefore = markers.filter(m => readFileSync(dbPath).includes(Buffer.from(m)));
  assert.ok(remnantsBefore.length > 0, 'un-vacuumed DB still holds physical plaintext remnants');

  // Copy this un-vacuumed file into rolling backups to test deliverBackup compaction (Blocker 2).
  const backupsDir = rollingBackupsDirectory(dbPath);
  mkdirSync(backupsDir, { recursive: true });
  const unvacuumedName = rollingBackupFilename('20261204-120000', 0);
  copyFileSync(dbPath, join(backupsDir, unvacuumedName));

  // Retry initSchema: even though share_token is already dropped, VACUUM runs and erases all remnants (Blocker 1).
  initSchema(db);
  assert.deepEqual(markers.filter(m => readFileSync(dbPath).includes(Buffer.from(m))), []);

  // Deliver the un-vacuumed rolling backup off site: VACUUM INTO strips all physical remnants before copyDir receives it.
  const sent = runSqliteMaintenance(db, dbPath, { createBackup: false, copyDir, maxBackups: 4 });
  assert.equal(sent.offsite?.status, 'verified');
  const remoteBytes = readFileSync(join(copyDir, unvacuumedName));
  assert.deepEqual(markers.filter(m => remoteBytes.includes(Buffer.from(m))), [], 'off-site copy must contain zero physical remnants');
  assert.equal(isOffsiteCopyDue(dbPath, copyDir), false);

  // Replace the local file with a different clean DB under the same name (Blocker 3):
  // digest mismatch must mark offsite copy due and refuse to report verified.
  const otherPath = join(dir, 'other-clean.sqlite');
  const otherDb = new DatabaseSync(otherPath);
  initSchema(otherDb);
  otherDb.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p2','p2','p2','now','now')");
  otherDb.close();
  copyFileSync(otherPath, join(backupsDir, unvacuumedName));
  assert.equal(isOffsiteCopyDue(dbPath, copyDir), true, 'local digest change must invalidate cleanVerified receipt');
  const mismatch = runSqliteMaintenance(db, dbPath, { createBackup: false, copyDir, maxBackups: 4 });
  assert.equal(mismatch.offsite?.status, 'pending');
  const receipt = JSON.parse(readFileSync(join(backupsDir, '.offsite.json'), 'utf8'));
  assert.equal(receipt.cleanVerified, false);
});

it('reconciles a pre-upgrade byte-identical clean off-site copy without false conflict and compacts DBs that already recorded DROP_STEP', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-upgrade-reconcile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA secure_delete = OFF');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");

  // Create a clean backup and simulate a pre-upgrade byte-for-byte copy + legacy receipt (no digests/cleanVerified).
  const b1 = runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 4 });
  assert.ok(b1.backupFile);
  const backupsDir = rollingBackupsDirectory(dbPath);
  mkdirSync(copyDir, { recursive: true });
  copyFileSync(join(backupsDir, b1.backupFile!), join(copyDir, b1.backupFile!));
  writeFileSync(
    join(backupsDir, '.offsite.json'),
    JSON.stringify({ destination: copyDir, filenames: [b1.backupFile], status: 'verified', filename: b1.backupFile })
  );

  // Reconciling must succeed as verified + cleanVerified: true with digests recorded (not a false name conflict).
  const reconciled = runSqliteMaintenance(db, dbPath, { createBackup: false, copyDir, maxBackups: 4 });
  assert.equal(reconciled.offsite?.status, 'verified');
  assert.equal(isOffsiteCopyDue(dbPath, copyDir), false);
  const receipt = JSON.parse(readFileSync(join(backupsDir, '.offsite.json'), 'utf8'));
  assert.equal(receipt.cleanVerified, true);
  assert.ok(receipt.digests?.[b1.backupFile!]?.local);

  // Simulate a DB that already recorded DROP_STEP without running VACUUM, while compact step is unrecorded.
  db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
  const ins = db.prepare('INSERT INTO guest_links(id,project_id,token_hash,share_token,created_at) VALUES(?,?,?,?,?)');
  const markers: string[] = [];
  for (let i = 0; i < 400; i++) {
    const m = `already-recorded-secret-${String(i).padStart(4, '0')}-end`;
    markers.push(m);
    ins.run(`gr_${i}`, 'p', `hr_${i}`, m, 'now');
  }
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  db.exec('ALTER TABLE guest_links DROP COLUMN share_token');
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  db.prepare("DELETE FROM schema_migrations WHERE version = '202612_v1_2_33_compact_dropped_guest_tokens'").run();
  assert.ok(markers.some(m => readFileSync(dbPath).includes(Buffer.from(m))));

  initSchema(db);
  assert.deepEqual(markers.filter(m => readFileSync(dbPath).includes(Buffer.from(m))), []);
});

it('WAL tidy never rotates off-site backups and legacy verified receipts never upgrade without verifying remote digest', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'guest-wal-offsite-rotate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const copyDir = join(dir, 'offsite');
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL');
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");

  // Create two clean backups and deliver both off site.
  const b1 = runSqliteMaintenance(db, dbPath, { createBackup: true, copyDir, maxBackups: 4 });
  const b2 = runSqliteMaintenance(db, dbPath, { createBackup: true, copyDir, maxBackups: 4 });
  assert.ok(b1.backupFile && b2.backupFile);
  assert.equal(readdirSync(copyDir).filter(f => f.endsWith('.sqlite')).length, 2);

  // WAL tidy with maxBackups=1 must NOT delete either off-site backup.
  const tidy = runSqliteMaintenance(db, dbPath, { createBackup: false, copyDir, maxBackups: 1 });
  assert.equal(tidy.backupFile, undefined);
  assert.equal(readdirSync(copyDir).filter(f => f.endsWith('.sqlite')).length, 2, 'WAL tidy must not rotate off-site copyDir');

  // Legacy verified receipt (no cleanVerified) where remote holds a different file under the same name
  // must NOT be upgraded to cleanVerified: true.
  const backupsDir = rollingBackupsDirectory(dbPath);
  const taintedFile = join(dir, 'tainted.sqlite');
  const tdb = new DatabaseSync(taintedFile);
  initSchema(tdb);
  tdb.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  tdb.exec("INSERT INTO guest_links(id,project_id,token_hash,created_at) VALUES('g','p','h','now')");
  seedLegacyShareToken(tdb, 'old-remote-tainted-token');
  tdb.close();
  copyFileSync(taintedFile, join(copyDir, b2.backupFile!));
  writeFileSync(
    join(backupsDir, '.offsite.json'),
    JSON.stringify({ destination: copyDir, filenames: [b1.backupFile, b2.backupFile], status: 'verified', filename: b2.backupFile })
  );

  assert.equal(isOffsiteCopyDue(dbPath, copyDir), true, 'legacy receipt without cleanVerified is due for reconciliation');
  const reconcile = runSqliteMaintenance(db, dbPath, { createBackup: false, copyDir, maxBackups: 4 });
  assert.equal(reconcile.offsite?.status, 'pending');
  const receipt = JSON.parse(readFileSync(join(backupsDir, '.offsite.json'), 'utf8'));
  assert.equal(receipt.cleanVerified, false);
});

it('no server code mentions the retired share_token column outside its historical add/drop steps', async () => {
  const { readFileSync: read, readdirSync: ls, statSync } = await import('node:fs');
  const root = join(import.meta.dirname, '..', 'src');
  const allowed = new Set(['db/migrations/steps-2026-11a.ts', 'db/migrations/steps-2026-12.ts']);
  const hits: string[] = [];
  const walk = (p: string) => {
    for (const e of ls(p)) {
      const f = join(p, e);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.tsx?$/.test(f) && !allowed.has(f.slice(root.length + 1)) && read(f, 'utf8').includes('share_token')) hits.push(f.slice(root.length + 1));
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
