import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

// v2.7.14 P1-6: with auth on, workbench audit / createdBy / confirmedBy fields come from the signed-in
// user, never from the request body. With auth off the old body-or-default behaviour stays.

const PWD = 'Suria-Test-2026';

function cookieOf(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function seed(app: FastifyInstance, headers: Record<string, string>) {
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json();
  };
  const project = await call('POST', '/api/projects', { name: '操作人测试', slug: `actor-${Date.now()}` });
  const req = await call('POST', `/api/projects/${project.id}/requirements`, {
    title: '审计操作人',
    initialPrdMarkdown: '# 初稿',
    updatedBy: 'spoofed-boss'
  });
  const save = async (content: string, extra: object = {}) => {
    const url = `/api/drafts/requirement_prd/${req.id}`;
    const { revision } = await call('GET', url);
    return call('PUT', url, { content, expectedRevision: revision, ...extra });
  };
  return { call, save, projectId: project.id as string, reqId: req.id as string };
}

describe('v2.7.14 workbench actor identity', () => {
  it('ignores spoofed actor fields and records the signed-in user', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: PWD } });
      assert.equal(setup.statusCode, 201, setup.body);
      const admin = { cookie: cookieOf(setup.headers['set-cookie']) };
      const created = await app.inject({
        method: 'POST',
        url: '/api/workbench-users',
        headers: admin,
        payload: { username: 'liupm', displayName: '刘产品', role: 'pm', password: PWD }
      });
      assert.equal(created.statusCode, 201, created.body);
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'liupm', password: PWD } });
      assert.equal(login.statusCode, 200, login.body);
      const pm = { cookie: cookieOf(login.headers['set-cookie']) };

      const { call, save, projectId, reqId } = await seed(app, pm);

      // Draft save + milestone confirm with spoofed updatedBy / confirmedBy.
      const draft = await save('# 第二稿', { updatedBy: 'spoofed-boss' });
      const milestone = await call('POST', `/api/drafts/requirement_prd/${reqId}/confirm`, {
        expectedRevision: draft.revision,
        confirmedBy: 'spoofed-boss'
      });
      assert.equal(milestone.confirmedBy, '刘产品');
      const row = app.db.prepare('SELECT confirmed_by FROM milestones WHERE id = ?').get(milestone.id) as { confirmed_by: string };
      assert.equal(row.confirmed_by, '刘产品');
      const drafts = app.db
        .prepare('SELECT DISTINCT updated_by FROM working_drafts WHERE entity_id = ?')
        .all(reqId) as Array<{ updated_by: string }>;
      assert.deepEqual(drafts.map(d => d.updated_by), ['刘产品']);

      // Knowledge rule change log.
      const rule = await call('POST', '/api/knowledge/rules', { projectId, title: '规则', content: '内容', changedBy: 'spoofed-boss' });
      const versions = app.db.prepare('SELECT changed_by FROM rule_versions WHERE rule_id = ?').all(rule.rule.id) as Array<{ changed_by: string }>;
      assert.ok(versions.length > 0);
      assert.ok(versions.every(v => v.changed_by === '刘产品'), JSON.stringify(versions));

      // Workbench annotation: author + delete audit.
      const ann = await call('POST', '/api/annotations', { projectId, content: '这里要改', authorName: 'spoofed-boss', authorRole: 'admin' });
      const annRow = app.db.prepare('SELECT author_name, author_role FROM annotations WHERE id = ?').get(ann.annotation.id) as {
        author_name: string;
        author_role: string;
      };
      assert.deepEqual({ ...annRow }, { author_name: '刘产品', author_role: 'pm' });
      await call('DELETE', `/api/annotations/${ann.annotation.id}`);
      const audit = app.db
        .prepare("SELECT actor FROM audit_logs WHERE action = 'annotation.deleted' AND entity_id = ?")
        .get(ann.annotation.id) as { actor: string };
      assert.equal(audit.actor, '刘产品');

      // Nothing anywhere was attributed to the spoofed name.
      const spoofed = app.db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE actor = 'spoofed-boss'").get() as { c: number };
      assert.equal(spoofed.c, 0);
    } finally {
      await app.close();
    }
  });

  it('keeps body-supplied actor when auth is off (local dev / legacy tests)', async () => {
    const app = await createApp({ dbPath: ':memory:' });
    try {
      const { call, save, reqId } = await seed(app, {});
      const draft = await save('# 第二稿');
      const named = await call('POST', `/api/drafts/requirement_prd/${reqId}/confirm`, {
        expectedRevision: draft.revision,
        confirmedBy: '本地测试'
      });
      assert.equal(named.confirmedBy, '本地测试');
      const draft2 = await save('# 第三稿');
      const unnamed = await call('POST', `/api/drafts/requirement_prd/${reqId}/confirm`, { expectedRevision: draft2.revision });
      assert.equal(unnamed.confirmedBy, 'pm');
    } finally {
      await app.close();
    }
  });
});
