import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import type { WorkOrderExecutionView } from '@persim/shared';

test('step handoff carries decisions on both sides of transfer, changed conditions and outstanding evidence after takeover', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>, code = 200) => {
    const result = await app.inject({ method: 'POST', url, payload });
    assert.equal(result.statusCode, code, result.body);
    return result.json();
  };
  const get = async (url: string) => (await app.inject({ url })).json();
  const project = (await post('/api/projects', { name: '接力', slug: 'handoff-changes' }, 201)).id;
  const req = (await post('/api/projects/' + project + '/requirements', { title: '资料' }, 201)).id;
  const id = (
    await post(
      '/api/projects/' + project + '/work-orders',
      { goal: '制作门店页面原型', requirementId: req, delegation: { steps: { prototype: 'A' } } },
      201,
    )
  ).workOrder.id;
  const path = '/api/work-orders/' + id;
  const confirm = (criteria: string[]) =>
    post(path + '/stage-action', { action: 'confirm_scope', scope: { acceptance: criteria } });
  const decide = async (word: string) => {
    const q = await post(path + '/decisions', {
      action: 'ask',
      taskId: 'prototype',
      question: word + '?',
      blocking: false,
    });
    await post(path + '/decisions', { action: 'answer', decisionId: q.id, answer: word });
  };
  const cmd = (action: string, args: Record<string, unknown>) =>
    post(path + '/executions', { taskId: 'prototype', action, ...args });
  const attempt = (result: WorkOrderExecutionView) => result.tasks.find((s) => s.id === 'prototype')!.attempts[0];
  await confirm(['原条件', '仍缺截图']);
  await decide('认领前已知');
  const first = attempt(await cmd('claim', { agent: 'A' }));
  await decide('移交之前的新决定');
  await cmd('handoff', { attemptId: first.id, agent: 'B', summary: '待查周四订单', evidence: '订单表第 12 行' });
  await confirm(['新验收条件', '仍缺截图']);
  await decide('等待接手期间的新决定');
  await cmd('claim', { agent: 'B', previousAttemptId: first.id });
  const frozen = path + '/brief?briefVersionId=' + first.version!.id;
  const original = await get(frozen);
  const material = await get(frozen + '&taskId=prototype');
  const summary = material.fullBrief.split('## 本步骤接手变化（实时）')[1];
  assert.ok(summary);
  for (const phrase of [
    '移交之前的新决定',
    '等待接手期间的新决定',
    '移除验收条件',
    '原条件',
    '新增验收条件',
    '新验收条件',
    '仍缺截图 · 未见',
    '待查周四订单',
  ])
    assert.ok(summary.includes(phrase), phrase);
  assert.ok(!summary.includes('认领前已知'));
  assert.ok(material.relayPrompt.endsWith(summary));
  assert.ok(!original.fullBrief.includes('等待接手期间的新决定'));
  const tool = (canViewPrd: boolean) =>
    executeProductTool(
      app.db,
      'get_work_order_relay',
      { workOrderId: id, taskId: 'prototype' },
      {
        actor: 'mcp:researcher',
        tokenId: 'dev',
        source: 'dev_token',
        tokenProjectId: project,
        projectScope: new Set([project]),
        canViewPrd,
      },
      '',
    );
  assert.equal(JSON.parse(tool(true).content[0].text).handoffChanges, '## 本步骤接手变化（实时）' + summary);
  assert.ok(!JSON.stringify(tool(false)).includes('待查周四订单'));
  assert.ok(!(await get(frozen + '&taskId=prd')).relayPrompt.includes('## 本步骤接手变化（实时）'));
});
