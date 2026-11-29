import assert from 'node:assert/strict';
import test from 'node:test';
import { formatStepInstruction, offlineDecisionExample, type WorkOrderStepInstruction } from '@persim/shared';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('the brief, workbench and MCP issue the same executable next step before and after handoff', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const response = await app.inject({ method: 'POST', url, payload });
    assert.ok(response.statusCode < 300, response.body);
    return response.json();
  };
  const project = (await post('/api/projects', { name: '接力', slug: 'live-instruction' })).id;
  for (const delegated of [false, true]) {
    const { workOrder } = await post('/api/projects/' + project + '/work-orders', {
      goal: '修改退款说明',
      workflowType: 'quick_fix',
      ...(delegated ? { delegation: { steps: { apply_fix: 'A' } } } : {})
    });
    const id = workOrder.id;
    const base = '/api/work-orders/' + id;
    const mcp = (tool: string, args: Record<string, unknown>, actor = 'A') => {
      const result = executeProductTool(
        app.db,
        tool,
        { workOrderId: id, ...args },
        { actor, credentialId: actor, source: 'session', workbenchRole: 'pm' },
        ''
      );
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    const current = async (actor = 'A'): Promise<WorkOrderStepInstruction> => {
      const brief = (await app.inject({ url: base + '/brief' })).json();
      const relay = mcp('get_work_order_relay', {}, actor);
      const view = (await app.inject({ url: base + '/executions' })).json();
      const guidance = relay.executionInstruction.conversationAndEvidence;
      assert.ok(guidance.includes(offlineDecisionExample(id, relay.executionInstruction.currentTaskId)));
      assert.match(guidance, /questionId、ownerReply/);
      assert.ok(brief.fullBrief.includes(guidance));
      if (brief.version) {
        assert.ok(brief.relayPrompt.includes(brief.version.id));
        assert.match(brief.relayPrompt, /get_work_order_brief/);
      } else {
        assert.ok(brief.relayPrompt.includes(guidance));
      }
      assert.deepEqual(view.nextInstruction, brief.executionInstruction);
      assert.equal(relay.executionInstruction.nextAction, formatStepInstruction(brief.executionInstruction));
      assert.deepEqual(relay.executionInstruction.command, view.nextInstruction.command);
      assert.doesNotMatch(brief.relayPrompt, /advance_work_order_task/);
      return view.nextInstruction;
    };
    let instruction = await current();
    assert.equal(instruction.command?.tool, delegated ? 'execute_work_order_step' : 'advance_work_order_task');
    mcp(instruction.command!.tool, instruction.command!.args);
    if (!delegated) continue;
    const active = mcp('get_work_order_relay', {}).stepExecutions.tasks.find(
      (t: { id: string }) => t.id === 'apply_fix'
    ).attempts[0];
    assert.match((await current()).text, new RegExp(active.id));
    mcp('execute_work_order_step', {
      taskId: 'apply_fix',
      action: 'handoff',
      attemptId: active.id,
      agent: 'B',
      summary: '已核对',
      evidence: '表单 A1'
    });
    const former = mcp('get_work_order_relay', {});
    assert.equal(former.executionInstruction.command, undefined);
    assert.match(former.executionInstruction.nextAction, /B/);
    instruction = await current('B');
    assert.equal(instruction.command?.args.agent, 'B');
    assert.equal(instruction.command?.args.previousAttemptId, active.id);
    mcp(instruction.command!.tool, instruction.command!.args, 'B');
  }
});

test('a later delegation block suppresses an unexecutable claim until the owner restores it', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', { name: '停派', slug: 'stopped' })).id;
  const id = (
    await post('/api/projects/' + project + '/work-orders', {
      goal: '修订',
      workflowType: 'quick_fix',
      delegation: { steps: { apply_fix: 'A' } }
    })
  ).workOrder.id;
  const base = '/api/work-orders/' + id + '/executions';
  const prefer = (preference: string) => post(base, { action: 'prefer', taskId: 'apply_fix', agent: 'A', preference });
  const blocked = await prefer('blocked');
  assert.equal(blocked.nextInstruction.command, undefined);
  assert.match(blocked.nextInstruction.text, /重新委派/);
  assert.equal((await prefer('normal')).nextInstruction.command.args.agent, 'A');
});

test('a scoped delegate is not handed an inaccessible archived brief as the executable claim', async (t) => {
  const { executions } = await import('../src/modules/work-orders/step-executions.js');
  const { readOrder } = await import('../src/modules/work-orders/work-order-commands.js');
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', { name: '旧版范围', slug: 'earlier-coverage' })).id;
  const base = '/api/projects/' + project;
  const a = (await post(base + '/requirements', { title: '签收' })).id;
  const b = (await post(base + '/requirements', { title: '财务' })).id;
  const id = (
    await post(base + '/work-orders', {
      goal: '调查漏签收的原因',
      requirementId: a,
      linkedRequirementIds: [b],
      delegation: { steps: { report: 'A' } }
    })
  ).workOrder.id;
  const wo = '/api/work-orders/' + id;
  await post(wo + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['核对登记'] } });
  const reduced = await app.inject({ method: 'PATCH', url: wo, payload: { linkedRequirementIds: [] } });
  assert.equal(reduced.statusCode, 200, reduced.body);
  const scoped = executions(app.db, readOrder(app.db, id), { allowedRequirementIds: new Set([a]) });
  assert.equal(scoped.currentVersion, null);
  const step = scoped.tasks.find((t) => t.id === 'report')!;
  assert.equal(step.instruction.command, undefined);
  assert.match(step.instruction.text, /可见范围/);
});

test('relay instructions choose a step the calling credential can actually continue', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const p = (await post('/api/projects', {name: '接手身份', slug: 'handoff-identity'})).id;
  const id = (await post('/api/projects/' + p + '/work-orders', { goal: '修改退款说明', workflowType: 'quick_fix',
    delegation: {steps: {apply_fix:'甲', self_check:'乙'}} })).workOrder.id;
  const invoke = (actor: string, tool: string, args: Record<string, unknown> = {}, key = actor) => {
    const result = executeProductTool(app.db,tool,{workOrderId:id,...args},
      {actor,source:'dev_token',tokenId:key,tokenProjectId:p,projectScope:new Set([p])},'');
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const relay = (actor: string, args = {}, key = actor) => invoke(actor,'get_work_order_relay',args,key);
  const claim = relay('甲').executionInstruction.command;
  invoke('甲',claim.tool,claim.args);
  const teammate = relay('乙');
  assert.equal(teammate.executionInstruction.currentTaskId,'self_check');
  assert.equal(teammate.executionInstruction.command.args.agent,'乙');
  const otherStep = teammate.stepExecutions.tasks.find((step: {id:string}) => step.id === 'apply_fix');
  assert.match(otherStep.instruction.text,/甲.*已认领/);
  assert.doesNotMatch(otherStep.instruction.text,/attemptId=/);
  // A display-name collision must still respect the original credential.
  const collision = relay('甲', {agent:'甲'}, '同名但独立凭据');
  assert.equal(collision.executionInstruction.command,undefined);
  assert.match(collision.executionInstruction.nextAction,/已认领/);
  // A shared connector can declare its actual delegation without assuming another live claim.
  assert.equal(relay('共享连接器',{agent:'乙'}).executionInstruction.command.args.agent,'乙');
  assert.match(relay('甲').executionInstruction.nextAction,/attemptId=/);
  const asSecond = relay('共享连接器',{agent:'乙'},'甲').executionInstruction.command;
  invoke('共享连接器',asSecond.tool,asSecond.args,'甲');
  const ambiguous = relay('共享连接器',{},'甲');
  assert.equal(ambiguous.executionInstruction.command,undefined);
  assert.match(ambiguous.executionInstruction.nextAction,/多个 Agent/);
  assert.doesNotMatch(ambiguous.executionInstruction.nextAction,/attemptId=/);
  assert.equal(relay('共享连接器',{agent:'乙'},'甲').executionInstruction.currentTaskId,'self_check');
});
