import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { recoveryDirectories } from '../src/db/recovery-directories.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { buildFullRecoveryArchive, extractAndVerifyRecoveryArchive } from '../src/db/recovery-archive.js';
import { runTransaction } from '../src/db/connection.js';
import {
  dispatchOutboundWebhookEvent,
  enqueueOutboundWebhookEvent,
  processPendingWebhookDeliveries,
  queueTransactionalWebhook
} from '../src/modules/system/webhooks-and-updates.js';
import { outbound } from '../src/utils/outbound.js';

test('v1.0.15: Full recovery .tar.gz archive roundtrip & SHA-256 tamper rejection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-arc-'));
  try {
    const assetsDir = join(dir, 'assets');
    const privDir = join(dir, 'assets-private');
    mkdirSync(join(assetsDir, 'demo', 'materials'), { recursive: true });
    mkdirSync(join(privDir, 'demo', 'att'), { recursive: true });
    writeFileSync(join(assetsDir, 'demo', 'materials', 'readme.txt'), 'Demo material', 'utf8');
    writeFileSync(join(privDir, 'demo', 'att', 'note.txt'), 'secret-attachment', 'utf8');

    const fakeSqlite = Buffer.concat([Buffer.from('SQLite format 3\0', 'utf8'), Buffer.alloc(128, 7)]);
    const { archiveBuffer, manifest } = buildFullRecoveryArchive({
      sqliteBuffer: fakeSqlite,
      assetsDir,
      privateAssetsDir: privDir
    });
    assert.equal(manifest.format, 'persim-recovery-archive/v1');
    assert.equal(manifest.files.length, 3);

    const stage = join(dir, 'extracted');
    const verified = extractAndVerifyRecoveryArchive(archiveBuffer, stage);
    assert.equal(verified.fileCount, 3);
    assert.equal(readFileSync(join(stage, 'assets/demo/materials/readme.txt'), 'utf8'), 'Demo material');
    assert.equal(readFileSync(join(stage, 'assets-private/demo/att/note.txt'), 'utf8'), 'secret-attachment');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v1.0.15: Webhook persistent outbox records deliveries & supports manual retry', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  const origFetch = outbound.fetch;
  let calls = 0;
  try {
    await app.inject({
      method: 'POST',
      url: '/api/system/webhooks',
      payload: { name: 'Outbox Hook', url: 'https://hooks.example.com/outbox', events: ['release.published'] }
    });

    // First delivery fails (503) -> stays pending with attempts=1
    outbound.fetch = async () => {
      calls++;
      return new Response('unavailable', { status: calls === 1 ? 503 : 200 });
    };

    await dispatchOutboundWebhookEvent(app.db, 'release.published', { versionLabel: 'v1.0.15' });
    const list1 = await app.inject({ method: 'GET', url: '/api/system/webhooks/deliveries?limit=10' });
    assert.equal(list1.statusCode, 200);
    const deliveries1 = list1.json().deliveries as Array<{ id: string; status: string; attempts: number }>;
    assert.equal(deliveries1.length, 1);
    assert.equal(deliveries1[0]!.status, 'pending');
    assert.equal(deliveries1[0]!.attempts, 1);

    // Manual retry succeeds -> delivered with attempts=2
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/system/webhooks/deliveries/${deliveries1[0]!.id}/retry`,
      payload: {}
    });
    assert.equal(retryRes.statusCode, 200);
    const list2 = await app.inject({ method: 'GET', url: '/api/system/webhooks/deliveries?limit=10' });
    const deliveries2 = list2.json().deliveries as Array<{ status: string; attempts: number }>;
    assert.equal(deliveries2[0]!.status, 'delivered');
    assert.equal(deliveries2[0]!.attempts, 2);
  } finally {
    outbound.fetch = origFetch;
    await app.close();
  }
});

test('manual retry respects the active lease, retries its own row, and stale workers cannot overwrite delivery receipts', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  const orig = outbound.fetch,
    pending: Array<(status: number) => void> = [],
    ids: string[] = [];
  try {
    await app.inject({
      method: 'POST',
      url: '/api/system/webhooks',
      payload: { name: 'lease', url: 'https://hooks.example.org/test', events: ['release.published'] }
    });
    outbound.fetch = async (_url, init) => {
      ids.push(new Headers(init?.headers).get('X-Persim-Delivery-Id')!);
      return new Promise<Response>((resolve) => pending.push((status) => resolve(new Response('', { status }))));
    };
    const send = dispatchOutboundWebhookEvent(app.db, 'release.published', {});
    const id = ids[0]!;
    const retry = () =>
      app.inject({ method: 'POST', url: '/api/system/webhooks/deliveries/' + id + '/retry', payload: {} });
    assert.equal((await retry()).statusCode, 409);
    assert.equal(ids.length, 1);
    app.db.prepare("UPDATE outbound_webhook_deliveries SET next_retry_at='2000-01-01' WHERE id=?").run(id);
    const successor = processPendingWebhookDeliveries(app.db, 1);
    assert.deepEqual(ids, [id, id]);
    pending[1]!(200);
    await successor;
    pending[0]!(503);
    await send;
    assert.deepEqual(
      {
        ...app.db.prepare('SELECT status,attempts,last_status_code FROM outbound_webhook_deliveries WHERE id=?').get(id)
      },
      { status: 'delivered', attempts: 2, last_status_code: 200 }
    );
    assert.equal(app.db.prepare('SELECT last_status FROM outbound_webhooks').get()?.last_status, 200);
    assert.equal((await retry()).statusCode, 409);
    assert.throws(
      () =>
        runTransaction(app.db, () => {
          queueTransactionalWebhook(app.db, 'release.published', {});
          assert.equal(app.db.prepare('SELECT count(*) n FROM outbound_webhook_deliveries').get()?.n, 2);
          throw new Error('rollback');
        }),
      /rollback/
    );
    assert.equal(app.db.prepare('SELECT count(*) n FROM outbound_webhook_deliveries').get()?.n, 1);
    assert.equal(ids.length, 2);
    app.db
      .prepare(
        "UPDATE outbound_webhook_deliveries SET status='pending',delivered_at=NULL,lease_token='interrupted',next_retry_at='2000-01-01',attempts=max_attempts WHERE id=?"
      )
      .run(id);
    assert.equal(await processPendingWebhookDeliveries(app.db), 0);
    assert.equal(app.db.prepare('SELECT status FROM outbound_webhook_deliveries WHERE id=?').get(id)?.status, 'failed');
    const older = enqueueOutboundWebhookEvent(app.db, 'release.published', {});
    assert.equal(older, 1);
    app.db.prepare("UPDATE outbound_webhook_deliveries SET created_at='1999-01-01' WHERE id<>?").run(id);
    outbound.fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).get('X-Persim-Delivery-Id'), id);
      return new Response('ok');
    };
    assert.equal((await retry()).json().delivery.status, 'delivered');
    assert.equal(app.db.prepare('SELECT attempts FROM outbound_webhook_deliveries WHERE id<>?').get(id)?.attempts, 0);
  } finally {
    outbound.fetch = orig;
    await app.close();
  }
});

test('directory inventories bound and validate nested paths; archives predating directory inventories still unpack', () => {
  assert.throws(() => recoveryDirectories(['assets', 'assets/../elsewhere']), /路径/);
  assert.throws(() => recoveryDirectories(['assets/a/b']), /父目录/);
  assert.throws(() => recoveryDirectories(['assets', 'assets/q', 'assets/q']), /重复/);
  assert.throws(
    () => recoveryDirectories(['assets', ...Array.from({ length: 4000 }, (_, i) => 'assets/d' + i)]),
    /上限/
  );
  const root = mkdtempSync(join(tmpdir(), 'legacy-directory-format-'));
  try {
    const source = join(root, 'assets');
    mkdirSync(source);
    writeFileSync(join(source, 'a'), 'original');
    const { archiveBuffer, manifest } = buildFullRecoveryArchive({
      sqliteBuffer: Buffer.from('fixture'),
      assetsDir: source
    });
    const tar = gunzipSync(archiveBuffer);
    const body = Buffer.from(JSON.stringify(manifest, null, 2));
    const offset = tar.indexOf(body);
    assert.ok(offset >= 0);
    const { directories, ...oldManifest } = manifest;
    assert.deepEqual(directories, ['assets']);
    Buffer.from(JSON.stringify(oldManifest).padEnd(body.length)).copy(tar, offset);
    extractAndVerifyRecoveryArchive(gzipSync(tar), join(root, 'stage'));
    assert.equal(readFileSync(join(root, 'stage', 'assets', 'a'), 'utf8'), 'original');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
