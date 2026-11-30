import { runSqliteMaintenance, runRestoreDrill } from '../src/db/maintenance.js';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { extractAndVerifyRecoveryArchive } from '../src/db/recovery-archive.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openDatabase } from '../src/db/connection.js';
import { switchRestoreResources } from '../src/db/restore-switch.js';
import { createApp } from '../src/app.js';
import { buildFullRecoveryArchive } from '../src/db/recovery-archive.js';
import { encryptTotpSecret } from '../src/utils/totp.js';
import { hashPassword } from '../src/utils/crypto.js';
import { encryptSecretValue } from '../src/utils/secret-box.js';

test('reopening resolves both resource roots from the committed SQLite generation after failure or interrupted cleanup', () => {
  const root = mkdtempSync(join(tmpdir(), 'restore-generation-'));
  try {
    const file = join(root, 'system.sqlite'),
      files = join(root, 'incoming');
    const names = ['assets', 'assets-private'];
    for (const name of names) {
      mkdirSync(join(files, name), { recursive: true });
      mkdirSync(join(root, name));
      writeFileSync(join(files, name, 'a'), 'new');
      writeFileSync(join(root, name, 'a'), 'old');
    }
    let db = openDatabase(file);
    db.exec(
      "CREATE TABLE system_settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT); CREATE TABLE witness(value TEXT); INSERT INTO witness VALUES('old')"
    );
    db.exec(
      "CREATE TRIGGER fail_receipt BEFORE INSERT ON system_settings BEGIN SELECT RAISE(ABORT,'injected receipt failure'); END;"
    );
    db.exec("BEGIN IMMEDIATE;UPDATE witness SET value='new'");
    assert.throws(() => switchRestoreResources(db, file, files), /injected receipt failure/);
    db.close(); // Process loss before catch/finally; SQLite rolls back its transaction.
    db = openDatabase(file);
    assert.equal(db.prepare('SELECT value FROM witness').get()!.value, 'old');
    for (const name of names) assert.equal(readFileSync(join(root, name, 'a'), 'utf8'), 'old');
    db.exec("DROP TRIGGER fail_receipt; BEGIN IMMEDIATE;UPDATE witness SET value='new'");
    switchRestoreResources(db, file, files);
    db.exec('COMMIT');
    db.close();
    db = openDatabase(file);
    assert.equal(db.prepare('SELECT value FROM witness').get()!.value, 'new');
    for (const name of names) assert.equal(readFileSync(join(root, name, 'a'), 'utf8'), 'new');
    assert.equal(existsSync(file + '.restore'), false);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('full archive replaces stale resources; wrong master key or damaged legacy ciphertext preserves the live generation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'restore-http-')),
    file = join(root, 'app.sqlite');
  const key = process.env.PERSIM_MASTER_KEY;
  process.env.PERSIM_MASTER_KEY = 'independent test recovery key';
  const app = await createApp({ dbPath: file, seedDemo: false, requireAuth: false });
  try {
    for (const name of ['assets', 'assets-private']) {
      mkdirSync(join(root, name), { recursive: true });
      writeFileSync(join(root, name, 'saved'), 'source');
      mkdirSync(join(root, name, 'nested', 'empty'), { recursive: true });
    }
    app.db
      .prepare('INSERT OR REPLACE INTO system_settings VALUES(?,?,?)')
      .run('proxyUrl', encryptSecretValue('http://proxy.example:8080'), new Date().toISOString());
    const download = await app.inject({ url: '/api/system/full-backup-download' });
    assert.equal(download.statusCode, 200);
    const post = (buf: Buffer) =>
      app.inject({
        method: 'POST',
        url: '/api/system/database-restore',
        payload: { sqliteBase64: buf.toString('base64') }
      });
    for (const name of ['assets', 'assets-private']) {
      writeFileSync(join(root, name, 'stale'), 'live');
      rmSync(join(root, name, 'nested'), { recursive: true });
    }
    process.env.PERSIM_MASTER_KEY = 'different test recovery key';
    const rejected = await post(download.rawPayload);
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.match(rejected.body, /指纹/);
    assert.ok(existsSync(join(root, 'assets-private', 'stale')));
    process.env.PERSIM_MASTER_KEY = 'independent test recovery key';
    const staged = join(root, 'tamper-test');
    const verified = extractAndVerifyRecoveryArchive(download.rawPayload, staged),
      damaged = new DatabaseSync(verified.sqlitePath);
    assert.match(verified.manifest.masterKeyFingerprint ?? '', /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(verified.manifest).includes(process.env.PERSIM_MASTER_KEY!));
    damaged.prepare("UPDATE system_settings SET value='enc:v1:broken' WHERE key='proxyUrl'").run();
    damaged.close();
    const corrupt = buildFullRecoveryArchive({
      sqliteBuffer: readFileSync(verified.sqlitePath),
      assetsDir: join(staged, 'assets'),
      privateAssetsDir: join(staged, 'assets-private')
    });
    const invalid = await post(corrupt.archiveBuffer);
    assert.equal(invalid.statusCode, 400, invalid.body);
    assert.match(invalid.body, /解密/);
    assert.ok(existsSync(join(root, 'assets-private', 'stale')));
    const ok = await post(download.rawPayload);
    assert.equal(ok.statusCode, 200, ok.body);
    for (const name of ['assets', 'assets-private']) {
      assert.equal(existsSync(join(root, name, 'stale')), false);
      assert.ok(existsSync(join(root, name, 'nested', 'empty')));
      assert.equal(readFileSync(join(root, name, 'saved'), 'utf8'), 'source');
    }
    const legacy = join(root, 'legacy.sqlite');
    app.db.exec(`VACUUM INTO '${legacy}'`);
    delete process.env.PERSIM_MASTER_KEY;
    const legacyPack = buildFullRecoveryArchive({
      sqliteBuffer: readFileSync(legacy),
      assetsDir: join(root, 'assets')
    });
    assert.equal(legacyPack.manifest.masterKeyFingerprint, undefined);
    process.env.PERSIM_MASTER_KEY = 'different test recovery key';
    const legacyRejected = await post(legacyPack.archiveBuffer);
    assert.equal(legacyRejected.statusCode, 400, legacyRejected.body);
    assert.match(legacyRejected.body, /解密/);
    process.env.PERSIM_MASTER_KEY = 'independent test recovery key';
    const rawOk = await post(readFileSync(legacy));
    assert.equal(rawOk.statusCode, 200, rawOk.body);
    assert.ok(existsSync(join(root, 'assets-private', 'saved')));
    const legacyOk = await post(legacyPack.archiveBuffer);
    assert.equal(legacyOk.statusCode, 200, legacyOk.body);
    assert.equal(existsSync(join(root, 'assets-private', 'saved')), false);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
    if (key === undefined) delete process.env.PERSIM_MASTER_KEY;
    else process.env.PERSIM_MASTER_KEY = key;
  }
});

test('a modern local snapshot with an empty inventory clears later additions; export rejects missing attachment bytes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'restore-inventory-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false });
  try {
    for (const name of ['assets', 'assets-private']) mkdirSync(join(root, name), { recursive: true });
    const snapshot = await app.inject({
      method: 'POST',
      url: '/api/system/db-maintenance',
      payload: { createBackup: true }
    });
    assert.equal(snapshot.statusCode, 200, snapshot.body);
    const backupFilename = snapshot.json().backupFile;
    assert.equal(existsSync(join(root, 'backups', backupFilename + '.files')), false);
    for (const name of ['assets', 'assets-private']) {
      mkdirSync(join(root, name), { recursive: true });
      writeFileSync(join(root, name, 'later'), 'later');
    }
    const restore = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { backupFilename }
    });
    assert.equal(restore.statusCode, 200, restore.body);
    for (const name of ['assets', 'assets-private']) assert.equal(existsSync(join(root, name, 'later')), false);
    const copyDir = join(root, 'offsite');
    for (const name of ['assets', 'assets-private'])
      mkdirSync(join(root, name, 'nested', 'empty'), { recursive: true });
    const second = runSqliteMaintenance(app.db, join(root, 'app.sqlite'), { createBackup: true, copyDir }).backupFile!;
    for (const name of ['assets', 'assets-private']) {
      assert.ok(existsSync(join(copyDir, second + '.files', name, 'nested', 'empty')));
      rmSync(join(root, name, 'nested'), { recursive: true });
    }
    assert.ok(runRestoreDrill(join(copyDir, second)).ok);
    const nested = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { backupFilename: second }
    });
    assert.equal(nested.statusCode, 200, nested.body);
    for (const name of ['assets', 'assets-private']) assert.ok(existsSync(join(root, name, 'nested', 'empty')));
    const project = (
      await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '引用校验', slug: 'check-files' } })
    ).json().id;
    app.db
      .prepare(
        "INSERT INTO work_order_attachments(id,project_id,file_name,storage_path,created_at) VALUES('attachment',?,'source.txt','check-files/work-order-attachments/source.txt','now')"
      )
      .run(project);
    const unusable = await app.inject({ url: '/api/system/full-backup-download' });
    assert.ok(unusable.statusCode >= 400);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a legacy SQLite backup cannot replace the live database when the administrator TOTP secret cannot be decrypted', async () => {
  const root = mkdtempSync(join(tmpdir(), 'restore-2fa-'));
  const prior = process.env.SURIA_V2_SECRET;
  process.env.SURIA_V2_SECRET = 'fixture-signing-key-for-source';
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false });
  try {
    app.db
      .prepare(
        "INSERT INTO users(id,username,display_name,role,password_hash,totp_secret,totp_enabled_at,created_at) VALUES('user','owner','owner','admin',?,?,'t','t')"
      )
      .run(hashPassword('old-password'), encryptTotpSecret('JBSWY3DPEHPK3PXP'));
    const copy = join(root, 'legacy.sqlite');
    app.db.exec(`VACUUM INTO '${copy}'`);
    process.env.SURIA_V2_SECRET = 'fixture-signing-key-for-target';
    app.db.exec("UPDATE users SET display_name='live'");
    const res = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { sqliteBase64: readFileSync(copy).toString('base64') }
    });
    assert.equal(res.statusCode, 400, res.body);
    assert.match(res.body, /双因素/);
    assert.equal(app.db.prepare("SELECT display_name FROM users WHERE id='user'").get()?.display_name, 'live');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
    if (prior === undefined) delete process.env.SURIA_V2_SECRET;
    else process.env.SURIA_V2_SECRET = prior;
  }
});
