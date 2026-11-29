import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createId, nowIso } from '../src/utils/ids.js';
import { createSlidingWindowLimiter } from '../src/utils/rate-limiter.js';

test('v1.0.10: Sliding-window rate limiter enforces limit and returns retryAfterSec', () => {
  const limiter = createSlidingWindowLimiter([
    { id: 'test-rule', methods: new Set(['POST']), pattern: /^\/api\/test$/, limit: 3, windowMs: 10_000 },
  ]);
  const t0 = 1_000_000;
  assert.equal(limiter.check('POST', '/api/test', 'ip:1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('POST', '/api/test', 'ip:1.2.3.4', t0 + 100).allowed, true);
  assert.equal(limiter.check('POST', '/api/test', 'ip:1.2.3.4', t0 + 200).allowed, true);
  const blocked = limiter.check('POST', '/api/test', 'ip:1.2.3.4', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.ok((blocked.retryAfterSec ?? 0) >= 9);
  // After window expires, allowed again
  assert.equal(limiter.check('POST', '/api/test', 'ip:1.2.3.4', t0 + 10_500).allowed, true);
});

test('v1.0.10: Global session management lists & revokes sessions cleanly', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const future = new Date(Date.now() + 86400_000).toISOString();
    const uid = createId('usr');
    app.db
      .prepare(`INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES (?, 'alice', 'Alice', 'hash', 'admin', ?)`)
      .run(uid, now);
    app.db.prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-1', ?, ?, ?)`).run(uid, future, now);
    app.db.prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-2', ?, ?, ?)`).run(uid, future, now);

    const listRes = await app.inject({ method: 'GET', url: '/api/system/sessions' });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.json().sessions.length, 2);

    const delRes = await app.inject({ method: 'DELETE', url: '/api/system/sessions/sid-1' });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().revokedCount, 1);

    const revAll = await app.inject({ method: 'POST', url: '/api/system/sessions/revoke-all', payload: { keepCurrent: false } });
    assert.equal(revAll.statusCode, 200);
    assert.equal(revAll.json().revokedCount, 1);
  } finally {
    await app.close();
  }
});

test('v1.0.10: Portable project bundle export & atomic ID-remapped import roundtrip', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const pid = createId('proj');
    const epId = createId('ep');
    const reqId = createId('req');
    const pgId = createId('pg');

    app.db
      .prepare(`INSERT INTO projects (id, slug, name, summary, status, created_at, updated_at) VALUES (?, 'src-proj', 'Source Project', 'Demo', 'active', ?, ?)`)
      .run(pid, now, now);
    app.db
      .prepare(`INSERT INTO endpoints (id, project_id, code, name, kind, status, created_at) VALUES (?, ?, 'EP-WEB', 'Web 端', 'web_admin', 'active', ?)`)
      .run(epId, pid, now);
    app.db
      .prepare(`INSERT INTO requirements (id, project_id, code, title, status, created_at, updated_at) VALUES (?, ?, 'REQ-1', '登录页', 'confirmed', ?, ?)`)
      .run(reqId, pid, now, now);
    app.db
      .prepare(`INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at) VALUES (?, ?, ?, ?, 'PG-1', '登录', ?, ?)`)
      .run(pgId, pid, reqId, epId, now, now);
    app.db
      .prepare(`INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at) VALUES (?, ?, 'page_html', ?, 'current', '<html><body>Login</body></html>', 'h1', ?)`)
      .run(createId('dr'), pid, pgId, now);

    const expRes = await app.inject({ method: 'GET', url: `/api/projects/${pid}/export/portable` });
    assert.equal(expRes.statusCode, 200);
    const bundle = expRes.json();
    assert.equal(bundle.format, 'persim-project-bundle/v1');
    assert.equal(bundle.pages.length, 1);

    assert.equal(bundle.manifest.included.find((row: {label:string}) => row.label==='需求').count, 1);
    const material = app.db.prepare(`INSERT INTO material_sources (id,project_id,owner,title,kind,origin,period,visibility)
      VALUES (?,?,'other-user',?,'interview','','',?)`);
    material.run('private-only',pid,'非授权原话','private');
    const afterPrivate=(await app.inject({url:`/api/projects/${pid}/export/portable`})).json();
    assert.deepEqual(afterPrivate.manifest,bundle.manifest);
    assert.doesNotMatch(JSON.stringify(afterPrivate),/非授权原话|private-only/);
    material.run('published-source',pid,'共同材料','project');
    const afterShared=(await app.inject({url:`/api/projects/${pid}/export/portable`})).json();
    assert.equal(afterShared.manifest.excluded.find((row:{label:string})=>row.label.startsWith('共享资料')).count,1);
    assert.doesNotMatch(JSON.stringify(afterShared),/共同材料/);
    // A v1 handoff created before manifests were introduced is still importable.
    delete bundle.manifest;
    const impRes = await app.inject({
      method: 'POST',
      url: '/api/projects/import-portable',
      payload: { bundle, newSlug: 'cloned-proj', newName: 'Cloned Project' },
    });
    assert.equal(impRes.statusCode, 201);
    const imp = impRes.json();
    assert.equal(imp.slug, 'cloned-proj');
    assert.notEqual(imp.projectId, pid);
    assert.equal(imp.counts.endpoints, 1);
    assert.equal(imp.counts.requirements, 1);
    assert.equal(imp.counts.pages, 1);
    assert.equal(imp.counts.drafts, 1);
  } finally {
    await app.close();
  }
});
