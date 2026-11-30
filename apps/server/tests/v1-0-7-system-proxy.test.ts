import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { callBuiltinLlmJson } from '../src/modules/builtin-ai/core.js';
import { loadActiveLlmConfig } from '../src/modules/builtin-ai/model-config.js';
import { maskProxyUrl, outbound, readSystemProxyConfig, validateProxyUrl } from '../src/utils/outbound.js';

test('v1.0.7: System proxy settings masking (user+pass & username-only), audit redaction, RBAC & AI guard', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    // 1. Reject invalid proxy URLs
    for (const bad of ['ftp://proxy.local:21', 'http://proxy.local:7890/path', 'http://bad proxy:7890']) {
      const badRes = await app.inject({
        method: 'PATCH',
        url: '/api/system/settings',
        payload: { proxyUrl: bad },
      });
      assert.equal(badRes.statusCode, 400, `expected 400 for ${bad}`);
    }

    // 2. Save username-only token credential -> fully masked & stripped from audit log
    const tokenRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: { proxyUrl: 'http://secret-token@127.0.0.1:7890', proxyForGithub: true },
    });
    assert.equal(tokenRes.statusCode, 200);
    assert.equal(tokenRes.json().proxyUrl, 'http://****@127.0.0.1:7890');
    assert.ok(!JSON.stringify(tokenRes.json()).includes('secret-token'));

    // 3. Save proxy URL with user:pass -> masked as ****:****
    const saveRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: {
        proxyUrl: 'http://alice:s3cr3t@127.0.0.1:7890',
        proxyForGithub: true,
      },
    });
    assert.equal(saveRes.statusCode, 200);
    const saved = saveRes.json();
    assert.equal(saved.proxyConfigured, true);
    assert.equal(saved.proxyForGithub, true);
    assert.equal(saved.proxyUrl, 'http://****:****@127.0.0.1:7890');
    assert.ok(!JSON.stringify(saved).includes('alice'));
    assert.ok(!JSON.stringify(saved).includes('s3cr3t'));

    // 4. Reject editing port while leaving masked **** in place
    const badMaskEdit = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: { proxyUrl: 'http://****:****@127.0.0.1:9999' },
    });
    assert.equal(badMaskEdit.statusCode, 400);

    // 5. Re-PATCHing exact masked URL preserves original credentials in DB
    const reSaveRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: {
        proxyUrl: maskProxyUrl('http://alice:s3cr3t@127.0.0.1:7890'),
        proxyForGithub: false,
      },
    });
    assert.equal(reSaveRes.statusCode, 200);
    assert.equal(readSystemProxyConfig(app.db).proxyUrl, 'http://alice:s3cr3t@127.0.0.1:7890');
    assert.equal(readSystemProxyConfig(app.db).proxyForGithub, false);

    // 6. Explicit empty proxyUrl in proxy-test returns 400 (does not silently test stored proxy)
    const emptyTestRes = await app.inject({
      method: 'POST',
      url: '/api/system/proxy-test',
      payload: { proxyUrl: '' },
    });
    assert.equal(emptyTestRes.statusCode, 400);

    // 7. Audit log never stores username or password
    const auditRows = app.db
      .prepare("SELECT payload_json FROM audit_logs WHERE action = 'system_settings.updated'")
      .all() as Array<{ payload_json: string }>;
    assert.ok(auditRows.length >= 2);
    for (const row of auditRows) {
      assert.ok(!row.payload_json.includes('s3cr3t'), 'audit log must not contain proxy password');
      assert.ok(!row.payload_json.includes('secret-token'), 'audit log must not contain username-only token');
      assert.ok(!row.payload_json.includes('alice'), 'audit log must not contain proxy username');
    }

    // 8. Public /api/site-context must never expose proxyUrl or proxyForGithub
    const ctxRes = await app.inject({ method: 'GET', url: '/api/site-context' });
    assert.equal(ctxRes.statusCode, 200);
    const ctx = ctxRes.json();
    assert.equal('proxyUrl' in ctx, false);
    assert.equal('proxyForGithub' in ctx, false);

    // 9. AI model with useProxy=true loads system proxyUrl; clearing proxyUrl blocks live calls & tests
    const intRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        provider: 'llm',
        name: 'Overseas GPT',
        enabled: true,
        config: {
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1',
          apiKey: 'sk-test-1234',
          useProxy: true,
        },
      },
    });
    assert.equal(intRes.statusCode, 201);
    const intId = intRes.json().integration.id;

    const llmCfg = loadActiveLlmConfig(app, 'proj-any');
    assert.ok(llmCfg);
    assert.equal(llmCfg.useProxy, true);
    assert.equal(llmCfg.proxyUrl, 'http://alice:s3cr3t@127.0.0.1:7890');

    // Clear proxyUrl -> testing model AND runtime completion both fail-closed (never silently go direct)
    await app.inject({ method: 'PATCH', url: '/api/system/settings', payload: { proxyUrl: '' } });
    const testRes = await app.inject({ method: 'POST', url: `/api/integrations/${intId}/test`, payload: {} });
    assert.equal(testRes.statusCode, 200);
    assert.equal(testRes.json().ok, false);
    assert.match(testRes.json().message, /代理地址/);

    const llmCfgNoProxy = loadActiveLlmConfig(app, 'proj-any');
    assert.ok(llmCfgNoProxy);
    const runtimeRes = await callBuiltinLlmJson(llmCfgNoProxy, { systemPrompt: 's', userPrompt: 'u' });
    assert.equal(runtimeRes.ok, false);
    if (!runtimeRes.ok) {
      assert.equal(runtimeRes.status, 400);
      assert.match(runtimeRes.error, /代理地址/);
    }
  } finally {
    await app.close();
  }
});

test('v1.0.7: outbound.fetch routes through HTTP proxy with auth, binds validated IP & blocks SSRF', async () => {
  let seenUrl = '';
  let seenHost = '';
  let seenProxyAuth = '';
  let connectSeenAuthority = '';
  const server = http.createServer((req, res) => {
    seenUrl = req.url ?? '';
    seenHost = String(req.headers.host ?? '');
    seenProxyAuth = String(req.headers['proxy-authorization'] ?? '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, proxied: true }));
  });
  server.on('connect', (req, clientSocket) => {
    connectSeenAuthority = req.url ?? '';
    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    clientSocket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const proxyUrl = validateProxyUrl(`http://u1:p2@127.0.0.1:${addr.port}`);

  try {
    // 1. Public HTTP target goes through proxy with Basic Proxy-Authorization & validated IP binding
    const res = await outbound.fetch(
      'http://example.com/v1/models',
      { method: 'GET' },
      { proxyUrl, addresses: ['93.184.216.34'] }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.proxied, true);
    assert.equal(seenUrl, 'http://93.184.216.34/v1/models');
    assert.equal(seenHost, 'example.com');
    assert.equal(seenProxyAuth, `Basic ${Buffer.from('u1:p2').toString('base64')}`);

    // 2. HTTPS target issues CONNECT to validated IP (never bypasses proxy)
    await assert.rejects(
      () =>
        outbound.fetch(
          'https://api.example.com/v1/models',
          { method: 'GET' },
          { proxyUrl, addresses: ['93.184.216.34'] }
        ),
      /代理隧道建立失败|代理拒绝/
    );
    assert.equal(connectSeenAuthority, '93.184.216.34:443');

    // 3. SSRF targets remain blocked even when proxyUrl is provided
    await assert.rejects(
      () => outbound.fetch('http://169.254.169.254/latest/meta-data/', { method: 'GET' }, { proxyUrl }),
      /禁止连接内网/
    );
    await assert.rejects(
      () => outbound.fetch('http://127.0.0.1:4200/api/health', { method: 'GET' }, { proxyUrl }),
      /禁止连接内网/
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
