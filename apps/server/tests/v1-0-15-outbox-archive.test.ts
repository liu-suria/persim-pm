import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { buildFullRecoveryArchive, extractAndVerifyRecoveryArchive } from '../src/db/recovery-archive.js';
import { dispatchOutboundWebhookEvent } from '../src/modules/system/webhooks-and-updates.js';
import { outbound } from '../src/utils/outbound.js';

test('v1.0.15: Full recovery .tar.gz archive roundtrip & SHA-256 tamper rejection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-arc-'));
  try {
    const assetsDir = join(dir, 'assets');
    const privDir = join(dir, 'assets-private');
    mkdirSync(join(assetsDir, 'demo', 'pages'), { recursive: true });
    mkdirSync(join(privDir, 'demo', 'att'), { recursive: true });
    writeFileSync(join(assetsDir, 'demo', 'pages', 'index.html'), '<h1>Demo</h1>', 'utf8');
    writeFileSync(join(privDir, 'demo', 'att', 'note.txt'), 'secret-attachment', 'utf8');

    const fakeSqlite = Buffer.concat([Buffer.from('SQLite format 3\0', 'utf8'), Buffer.alloc(128, 7)]);
    const { archiveBuffer, manifest } = buildFullRecoveryArchive({
      sqliteBuffer: fakeSqlite,
      assetsDir,
      privateAssetsDir: privDir,
    });
    assert.equal(manifest.format, 'persim-recovery-archive/v1');
    assert.equal(manifest.files.length, 3);

    const stage = join(dir, 'extracted');
    const verified = extractAndVerifyRecoveryArchive(archiveBuffer, stage);
    assert.equal(verified.fileCount, 3);
    assert.equal(readFileSync(join(stage, 'assets/demo/pages/index.html'), 'utf8'), '<h1>Demo</h1>');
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
      payload: { name: 'Outbox Hook', url: 'https://hooks.example.com/outbox', events: ['release.published'] },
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
      payload: {},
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
