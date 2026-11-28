import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { BUILTIN_KNOWLEDGE_RULES } from '../src/modules/knowledge/product-methods.js';

test('initial installation seeds one version per rule and restarting preserves local changes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'builtin-install-'));
  const open = () => createApp({ dbPath: join(dir, 'db.sqlite'), requireAuth: false, seedDemo: false });
  let app = await open();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const versions = () => app.db.prepare('SELECT COUNT(*) AS n FROM rule_versions').get()?.n;
  assert.equal(versions(), BUILTIN_KNOWLEDGE_RULES.length);
  for (const rule of BUILTIN_KNOWLEDGE_RULES) {
    const row = app.db.prepare('SELECT content, task_stage FROM knowledge_rules WHERE id=?').get(rule.id);
    assert.equal(row?.content, rule.content);
    assert.equal(row?.task_stage, rule.scene);
  }

  const rule = BUILTIN_KNOWLEDGE_RULES[0];
  const url = '/api/knowledge/rules/' + rule.id;
  const edit = await app.inject({ method: 'PATCH', url, payload: { content: '团队编辑', enabled: false } });
  assert.equal(edit.statusCode, 200, edit.body);
  const editedVersions = versions();
  await app.close();
  app = await open();
  const row = app.db.prepare('SELECT content, enabled FROM knowledge_rules WHERE id=?').get(rule.id);
  assert.equal(row?.content, rule.content);
  const list = await app.inject({ url: '/api/knowledge/rules' });
  assert.equal(list.json().rules.find((r: {id: string}) => r.id === rule.id)?.review?.content, '团队编辑');
  assert.equal(row?.enabled, 0);
  assert.equal(versions(), editedVersions);
  const reset = await app.inject({ method: 'POST', url: url + '/reset' });
  assert.equal(reset.statusCode, 200, reset.body);
  assert.equal(reset.json().rule.content, rule.content);
  assert.equal(reset.json().rule.enabled, true);
});
