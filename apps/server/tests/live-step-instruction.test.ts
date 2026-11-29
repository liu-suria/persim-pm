import assert from 'node:assert/strict';
import test from 'node:test';
import { formatStepInstruction, type WorkOrderStepInstruction } from '@persim/shared';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('the brief, workbench and MCP issue the same executable next step before and after handoff', async t => {
  const app = await createApp({dbPath:':memory:',seedDemo:false,requireAuth:false});
  t.after(() => app.close());
  const post = async (url:string,payload:Record<string,unknown>) => {
    const response = await app.inject({method:'POST',url,payload});
    assert.ok(response.statusCode < 300,response.body);
    return response.json();
  };
  const project = (await post('/api/projects',{name:'接力',slug:'live-instruction'})).id;
  for (const delegated of [false,true]) {
    const {workOrder} = await post('/api/projects/'+project+'/work-orders',{goal:'修改退款说明',workflowType:'quick_fix',
      ...(delegated ? {delegation:{steps:{apply_fix:'A'}}} : {})});
    const id = workOrder.id;
    const base = '/api/work-orders/'+id;
    const mcp = (tool:string,args:Record<string,unknown>,actor='A') => {
      const result = executeProductTool(app.db,tool,{workOrderId:id,...args},{actor,credentialId:actor,source:'session',workbenchRole:'pm'},'');
      assert.ok(!result.isError,result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    const current = async ():Promise<WorkOrderStepInstruction> => {
      const brief = (await app.inject({url:base+'/brief'})).json();
      const relay = mcp('get_work_order_relay',{});
      const view = (await app.inject({url:base+'/executions'})).json();
      assert.deepEqual(view.nextInstruction,brief.executionInstruction);
      assert.equal(relay.executionInstruction.nextAction,formatStepInstruction(brief.executionInstruction));
      assert.deepEqual(relay.executionInstruction.command,view.nextInstruction.command);
      assert.doesNotMatch(brief.relayPrompt,/advance_work_order_task/);
      return view.nextInstruction;
    };
    let instruction = await current();
    assert.equal(instruction.command?.tool,delegated ? 'execute_work_order_step':'advance_work_order_task');
    mcp(instruction.command!.tool,instruction.command!.args);
    if (!delegated) continue;
    const active = mcp('get_work_order_relay',{}).stepExecutions.tasks.find((t:{id:string})=>t.id==='apply_fix').attempts[0];
    assert.match((await current()).text,new RegExp(active.id));
    mcp('execute_work_order_step',{taskId:'apply_fix',action:'handoff',attemptId:active.id,agent:'B',summary:'已核对',evidence:'表单 A1'});
    instruction = await current();
    assert.equal(instruction.command?.args.agent,'B');
    assert.equal(instruction.command?.args.previousAttemptId,active.id);
    mcp(instruction.command!.tool,instruction.command!.args,'B');
  }
});
