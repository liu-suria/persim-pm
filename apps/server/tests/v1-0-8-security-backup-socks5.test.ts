import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { decryptSecretValue, encryptSecretValue, isEncryptedSecret } from '../src/utils/secret-box.js';
import { outbound, validateProxyUrl } from '../src/utils/outbound.js';

test('v1.0.8: AES-256-GCM secret-box encrypts when PERSIM_MASTER_KEY is set & stays backward-compatible', () => {
  const prev = process.env.PERSIM_MASTER_KEY;
  try {
    delete process.env.PERSIM_MASTER_KEY;
    assert.equal(encryptSecretValue('plain-secret'), 'plain-secret');
    assert.equal(decryptSecretValue('plain-secret'), 'plain-secret');

    process.env.PERSIM_MASTER_KEY = 'super-strong-test-master-key-32bytes';
    const enc = encryptSecretValue('sk-live-secret-999');
    assert.equal(isEncryptedSecret(enc), true);
    assert.ok(!enc.includes('sk-live-secret-999'));
    assert.equal(decryptSecretValue(enc), 'sk-live-secret-999');
    // Legacy plaintext still decrypts cleanly
    assert.equal(decryptSecretValue('legacy-plain'), 'legacy-plain');
  } finally {
    if (prev === undefined) delete process.env.PERSIM_MASTER_KEY;
    else process.env.PERSIM_MASTER_KEY = prev;
  }
});

test('v1.0.8: Offsite backup config masking, encrypted storage & Web one-click DB restore', async () => {
  const prev = process.env.PERSIM_MASTER_KEY;
  process.env.PERSIM_MASTER_KEY = 'test-master-key-for-v108-suite';
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    // 1. Save S3 offsite config -> stored encrypted, returned masked
    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/system/offsite-backup',
      payload: {
        enabled: true,
        provider: 's3',
        endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
        region: 'ap-guangzhou',
        bucket: 'persim-bak',
        prefix: 'daily/',
        accessKeyId: 'AKID_TEST_123',
        secretAccessKey: 'SECRET_KEY_XYZ',
        intervalHours: 12,
      },
    });
    assert.equal(putRes.statusCode, 200);
    const body = putRes.json();
    assert.equal(body.encryptionEnabled, true);
    assert.equal(body.config.accessKeyId, '****');
    assert.equal(body.config.secretAccessKey, '****');

    const rawRow = app.db
      .prepare("SELECT value FROM system_settings WHERE key = 'offsiteBackupConfig'")
      .get() as { value: string };
    assert.equal(isEncryptedSecret(rawRow.value), true);
    assert.ok(!rawRow.value.includes('SECRET_KEY_XYZ'));

    // 2. Web restore rejects non-SQLite payload & path traversal filenames
    const badFileRes = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { sqliteBase64: Buffer.from('not-a-sqlite-file').toString('base64') },
    });
    assert.equal(badFileRes.statusCode, 400);

    const badNameRes = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { backupFilename: '../../etc/passwd' },
    });
    assert.equal(badNameRes.statusCode, 400);

    // 3. Redacted export must be REJECTED by restore (prevents admin lockout), while full VACUUM snapshot restores cleanly
    app.db
      .prepare("INSERT INTO system_settings (key, value, updated_at) VALUES ('siteName', 'RestoreTarget', '2026-01-01T00:00:00Z')")
      .run();
    const expRes = await app.inject({ method: 'GET', url: '/api/system/database-backup' });
    assert.equal(expRes.statusCode, 200);
    const redactedReject = await app.inject({
      method: 'POST',
      url: '/api/system/database-restore',
      payload: { sqliteBase64: expRes.rawPayload.toString('base64') },
    });
    assert.equal(redactedReject.statusCode, 400);
    assert.match(redactedReject.json().error, /脱敏导出/);

    // Full unredacted VACUUM INTO snapshot restores cleanly
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const tmpDir = mkdtempSync(join(tmpdir(), 'v108-full-'));
    try {
      const fullSnap = join(tmpDir, 'full.sqlite');
      app.db.exec(`VACUUM INTO '${fullSnap.replace(/'/g, "''")}'`);
      const fullBuf = readFileSync(fullSnap);
      app.db.prepare("UPDATE system_settings SET value = 'MutatedName' WHERE key = 'siteName'").run();
      const restoreRes = await app.inject({
        method: 'POST',
        url: '/api/system/database-restore',
        payload: { sqliteBase64: fullBuf.toString('base64') },
      });
      assert.equal(restoreRes.statusCode, 200);
      assert.equal(restoreRes.json().ok, true);
      const afterRow = app.db.prepare("SELECT value FROM system_settings WHERE key = 'siteName'").get() as { value: string };
      assert.equal(afterRow.value, 'RestoreTarget');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await app.close();
    if (prev === undefined) delete process.env.PERSIM_MASTER_KEY;
    else process.env.PERSIM_MASTER_KEY = prev;
  }
});

test('v1.0.8: Native SOCKS5 proxy handshake with username/password auth and HTTP forwarding', async () => {
  let sawAuthUser = '';
  let sawAuthPass = '';
  let sawTargetIp = '';
  let sawTargetPort = 0;

  const socksServer = net.createServer((socket) => {
    let stage: 'greeting' | 'auth' | 'connect' | 'http' = 'greeting';
    socket.on('data', (chunk) => {
      if (stage === 'greeting') {
        assert.equal(chunk[0], 0x05);
        socket.write(Buffer.from([0x05, 0x02])); // request username/password auth
        stage = 'auth';
      } else if (stage === 'auth') {
        const uLen = chunk[1]!;
        sawAuthUser = chunk.subarray(2, 2 + uLen).toString('utf8');
        const pLen = chunk[2 + uLen]!;
        sawAuthPass = chunk.subarray(3 + uLen, 3 + uLen + pLen).toString('utf8');
        socket.write(Buffer.from([0x01, 0x00])); // auth ok
        stage = 'connect';
      } else if (stage === 'connect') {
        assert.equal(chunk[0], 0x05);
        assert.equal(chunk[1], 0x01); // CONNECT
        assert.equal(chunk[3], 0x01); // IPv4
        sawTargetIp = `${chunk[4]}.${chunk[5]}.${chunk[6]}.${chunk[7]}`;
        sawTargetPort = chunk.readUInt16BE(8);
        socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 80]));
        stage = 'http';
      } else if (stage === 'http') {
        const body = JSON.stringify({ via: 'socks5' });
        socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
      }
    });
  });

  await new Promise<void>((resolve) => socksServer.listen(0, '127.0.0.1', resolve));
  const addr = socksServer.address();
  assert.ok(addr && typeof addr === 'object');
  const proxyUrl = validateProxyUrl(`socks5://suser:spass@127.0.0.1:${addr.port}`);

  try {
    const res = await outbound.fetch(
      'http://example.com/hello',
      { method: 'GET' },
      { proxyUrl, addresses: ['93.184.216.34'] }
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.via, 'socks5');
    assert.equal(sawAuthUser, 'suser');
    assert.equal(sawAuthPass, 'spass');
    assert.equal(sawTargetIp, '93.184.216.34');
    assert.equal(sawTargetPort, 80);
  } finally {
    await new Promise<void>((resolve) => socksServer.close(() => resolve()));
  }
});
