import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { compareSemver, signWebhookPayload } from '../src/modules/system/webhooks-and-updates.js';

test('v1.0.11: Webhook HMAC-SHA256 signing, CRUD, secret encryption & semver comparison', async () => {
  assert.equal(compareSemver('1.0.12', '1.0.11'), 1);
  assert.equal(compareSemver('v1.0.11', '1.0.11'), 0);
  assert.equal(compareSemver('1.0.9', '1.0.11'), -1);

  const sig = signWebhookPayload('my-secret', '2026-11-27T00:00:00Z', '{"ok":true}');
  assert.match(sig, /^sha256=[a-f0-9]{64}$/);

  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/system/webhooks',
      payload: {
        name: 'CI Pipeline',
        url: 'https://hooks.example.com/persim',
        secret: 'whsec_12345',
        events: ['release.published', 'requirement.confirmed'],
        enabled: true,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const id = createRes.json().id;

    const listRes = await app.inject({ method: 'GET', url: '/api/system/webhooks' });
    assert.equal(listRes.statusCode, 200);
    const hooks = listRes.json().webhooks;
    assert.equal(hooks.length, 1);
    assert.equal(hooks[0].hasSecret, true);
    assert.ok(!JSON.stringify(hooks).includes('whsec_12345'));

    const delRes = await app.inject({ method: 'DELETE', url: `/api/system/webhooks/${id}` });
    assert.equal(delRes.statusCode, 200);
  } finally {
    await app.close();
  }
});
