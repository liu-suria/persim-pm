import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { installBuiltinRules } from '../src/modules/knowledge/install-builtin-rules.js';
import { BUILTIN_KNOWLEDGE_RULES } from '../src/modules/knowledge/product-methods.js';

// Installed rule text from aa702e0, independent of the current seed.
const oldRules = {
  task_discovery_problem: '立项或调研时，写出具体用户、最近一次遇到问题的情境、当前替代办法及影响。关联访谈原话、工单或行为数据；缺少证据的判断标为假设。',
  task_discovery_choice: '决定优先级时，把候选方案与维持现状放在一起比较收益、成本和依赖。给出最小验证、继续或停止的阈值，以及本期暂缓项。',
  task_discovery_metric: '围绕用户实际获得价值的行为指定一个结果指标，写明公式、基线、观察窗口和质量护栏。基线缺失时说明如何采集。',
  task_engineering_plan: '跨模块改动列出依赖顺序、责任边界和逐步验证办法。重要取舍记录备选项、选择依据及会触发重评的条件。',
  task_prd_state: '涉及状态变化时，写明谁能执行、前置状态、目标状态以及失败后的可见结果。',
  task_prd_data: '涉及金额、时间或统计数据时，列出单位、数据来源、空值和边界样例。',
  task_release_recovery: '涉及数据或操作流程迁移时，写清生效时间、用户要做的事以及遇到问题时的恢复或求助路径。',
};

test('startup revises untouched rules atomically and preserves project preferences and rollbacks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'builtin-upgrade-'));
  const open = () => createApp({ dbPath: join(dir, 'db.sqlite'), requireAuth: false, seedDemo: false });
  let app = await open();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const projectResponse = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '覆盖测试', slug: 'upgrade-project' } });
  assert.equal(projectResponse.statusCode, 201, projectResponse.body);
  const project = projectResponse.json().id;
  for (const [id, content] of Object.entries(oldRules)) {
    app.db.prepare('UPDATE knowledge_rules SET content=? WHERE id=?').run(content, id);
    app.db.prepare('UPDATE rule_versions SET content=? WHERE rule_id=?').run(content, id);
  }
  app.db.prepare("DELETE FROM persim_meta WHERE key IN ('product-method-content-v2','product-method-stages-v1')").run();
  app.db.exec(`UPDATE knowledge_rules SET task_stage=NULL WHERE id='task_discovery_problem';
    DELETE FROM rule_versions WHERE rule_id='task_engineering_plan';
    UPDATE knowledge_rules SET title='本地标题' WHERE id='task_discovery_choice';
    UPDATE knowledge_rules SET task_stage='review' WHERE id='task_discovery_metric';
    UPDATE knowledge_rules SET enabled=0 WHERE id='task_prd_state';
    UPDATE knowledge_rules SET content='本地正文' WHERE id='task_prd_data';`);
  const id = 'task_discovery_problem';
  const current = BUILTIN_KNOWLEDGE_RULES.find(seed => seed.id === id)!.content;
  const read = (key: string) => app.db.prepare('SELECT * FROM knowledge_rules WHERE id=?').get(key)!;
  const history = () => app.db.prepare('SELECT content FROM rule_versions WHERE rule_id=? ORDER BY version').all(id).map(r => r.content);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/projects/' + project + '/rule-overrides/' + id,
    payload: { enabled: true, content: '项目正文' } })).statusCode, 200);
  const hidden = 'task_engineering_plan';
  assert.equal((await app.inject({ method: 'PUT', url: '/api/projects/' + project + '/rule-overrides/' + hidden,
    payload: { enabled: false } })).statusCode, 200);
  const rollback = (key: string) => app.inject({ method: 'POST', url: '/api/knowledge/rules/' + key + '/rollback',
    payload: { version: 1, changedBy: 'system' } });
  assert.equal((await rollback('task_release_recovery')).statusCode, 200);

  app.db.exec(`CREATE TRIGGER fail_revision BEFORE INSERT ON rule_versions WHEN NEW.rule_id='task_discovery_problem'
    BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
  assert.throws(() => installBuiltinRules(app.db), /simulated failure/);
  assert.equal(read(id).content, oldRules[id]);
  assert.deepEqual(history(), [oldRules[id]]);
  assert.equal(app.db.prepare("SELECT key FROM persim_meta WHERE key='product-method-content-v2'").get(), undefined);
  app.db.exec('DROP TRIGGER fail_revision');
  await app.close();
  app = await open();
  assert.equal(read(id).content, current);
  assert.equal(read(id).task_stage, 'discovery');
  assert.deepEqual(history(), [oldRules[id], current]);
  assert.equal(read('task_discovery_choice').content, oldRules.task_discovery_choice);
  assert.equal(read('task_discovery_choice').title, '本地标题');
  assert.equal(read('task_discovery_metric').content, oldRules.task_discovery_metric);
  assert.equal(read('task_discovery_metric').task_stage, 'review');
  assert.equal(read('task_prd_state').content, oldRules.task_prd_state);
  assert.equal(read('task_prd_state').enabled, 0);
  assert.equal(read('task_prd_data').content, '本地正文');
  assert.equal(read('task_release_recovery').content, oldRules.task_release_recovery);
  const preview = await app.inject({ url: '/api/projects/' + project + '/task-rules?scene=discovery' });
  assert.equal(preview.json().rules.find((r: { id: string }) => r.id === id).content, '项目正文');

  const engineering = await app.inject({ url: '/api/projects/' + project + '/task-rules?scene=engineering' });
  assert.ok(!engineering.json().rules.some((r: { id: string }) => r.id === hidden));
  const engineeringVersions = app.db.prepare('SELECT content FROM rule_versions WHERE rule_id=? ORDER BY version').all(hidden);
  assert.deepEqual(engineeringVersions.map(v => v.content), [oldRules[hidden], BUILTIN_KNOWLEDGE_RULES.find(seed => seed.id === hidden)!.content]);

  installBuiltinRules(app.db);
  assert.deepEqual(history(), [oldRules[id], current]);
  assert.equal((await rollback(id)).statusCode, 200);
  await app.close();
  app = await open();
  assert.equal(read(id).content, oldRules[id]);
  assert.deepEqual(history(), [oldRules[id], current, oldRules[id]]);
});

test('bulk reset by system protects only rules present at reset time', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const reset = await app.inject({ method: 'POST', url: '/api/knowledge/rules/reset-builtins', payload: { changedBy: 'system' } });
  assert.equal(reset.statusCode, 200, reset.body);
  const protectedId = 'task_discovery_problem';
  const laterId = 'task_engineering_plan';
  // Reconstruct the old release's text. The later rule has only its installation snapshot.
  app.db.prepare('DELETE FROM rule_versions WHERE rule_id=? AND version>1').run(laterId);
  for (const id of [protectedId, laterId] as const) {
    app.db.prepare('UPDATE knowledge_rules SET content=? WHERE id=?').run(oldRules[id], id);
    app.db.prepare('UPDATE rule_versions SET content=? WHERE rule_id=?').run(oldRules[id], id);
  }
  app.db.prepare("DELETE FROM persim_meta WHERE key='product-method-content-v2'").run();
  installBuiltinRules(app.db);
  const row = (id: string) => app.db.prepare('SELECT content FROM knowledge_rules WHERE id=?').get(id);
  assert.equal(row(protectedId)?.content, oldRules[protectedId]);
  assert.equal(row(laterId)?.content, BUILTIN_KNOWLEDGE_RULES.find(seed => seed.id === laterId)!.content);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM rule_versions WHERE rule_id=?').get(protectedId)?.n, 2);
});

test('a disabled pre-stage built-in gets its original stage when re-enabled', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const id = 'knw_builtin_v271_endpoint_delivery';
  const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '旧库', slug: 'legacy-rules' } })).json().id;
  const url = '/api/knowledge/rules/' + id;
  assert.equal((await app.inject({ method: 'PATCH', url, payload: { enabled: false } })).statusCode, 200);
  app.db.prepare('UPDATE knowledge_rules SET task_stage=NULL WHERE id=?').run(id);
  app.db.prepare("DELETE FROM persim_meta WHERE key IN ('product-method-content-v2','product-method-stages-v1')").run();
  installBuiltinRules(app.db);
  const row = app.db.prepare('SELECT enabled, task_stage FROM knowledge_rules WHERE id=?').get(id);
  assert.equal(row?.enabled, 0);
  assert.equal(row?.task_stage, 'prototype');
  assert.equal((await app.inject({ method: 'PATCH', url, payload: { enabled: true } })).statusCode, 200);
  async function visible(scene: string) {
    const preview = await app.inject({ url: '/api/projects/' + project + '/task-rules?scene=' + scene });
    return preview.json().rules.some((r: { id: string }) => r.id === id);
  }
  assert.equal(await visible('prototype'), true);
  assert.equal(await visible('release'), false);
});

test('databases with the first content migration receive only the two revised applicability conditions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'builtin-upgrade-v2-'));
  const open = () => createApp({ dbPath: join(dir, 'db.sqlite'), requireAuth: false, seedDemo: false });
  let app = await open();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const intermediate = {
    task_prd_state: '写明谁能触发状态变化、前置条件、目标状态及失败时的反馈。多个条件共同决定结果时，逐项检查遗漏和冲突；用一次合法流转和一次被拒流转验证。',
    task_release_recovery: '迁移时按受影响角色写明生效时间、旧新入口、用户操作和求助路径，用一条旧记录走通迁移。停用功能时分别说明停止使用和最后导出数据的日期，以及可用替代方案。',
  };
  const total = () => Number(app.db.prepare('SELECT COUNT(*) AS n FROM rule_versions').get()?.n);
  const seedCount = BUILTIN_KNOWLEDGE_RULES.length;
  assert.equal(total(), seedCount);
  app.db.prepare('UPDATE persim_meta SET key=? WHERE key=?').run('product-method-content-v1', 'product-method-content-v2');
  for (const [id, content] of Object.entries(intermediate)) {
    app.db.prepare('UPDATE knowledge_rules SET content=? WHERE id=?').run(content, id);
    app.db.prepare('UPDATE rule_versions SET content=? WHERE rule_id=?').run(content, id);
  }
  await app.close();
  app = await open();
  for (const [id, content] of Object.entries(intermediate)) {
    const history = app.db.prepare('SELECT content FROM rule_versions WHERE rule_id=? ORDER BY version').all(id);
    assert.deepEqual(history.map(row => row.content), [content, BUILTIN_KNOWLEDGE_RULES.find(r => r.id === id)!.content]);
  }
  assert.equal(total(), seedCount + 2);
  const rollback = await app.inject({ method: 'POST', url: '/api/knowledge/rules/task_prd_state/rollback', payload: { version: 1 } });
  assert.equal(rollback.statusCode, 200, rollback.body);
  await app.close();
  app = await open();
  assert.equal(total(), seedCount + 3);
  assert.equal(app.db.prepare("SELECT content FROM knowledge_rules WHERE id='task_prd_state'").get()?.content, intermediate.task_prd_state);
});
