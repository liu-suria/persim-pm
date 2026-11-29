import { expect, test } from '@playwright/test';
import { issueDevToken } from './support/dev-token';

test('the coordinator opens the recorded Agent step from the global activity list', async ({ page, request }) => {
  async function post(url: string, data: Record<string, unknown>) {
    const res = await request.post(url, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  }
  const project = (await post('/api/projects', { name: '夜班接力', slug: 'shift-' + Date.now() })).id;
  const agent = '夜班核对员';
  const { workOrder } = await post('/api/projects/' + project + '/work-orders', {
    goal: '修改夜班签收',
    workflowType: 'quick_fix',
    delegation: { steps: { apply_fix: agent } }
  });
  await page.goto('/');
  const board = page.getByRole('region', { name: '协作动态' });
  await board.getByLabel('协作动态状态').selectOption('assigned');
  const assigned = board.getByRole('link', { name: /修改夜班签收/ });
  await expect(assigned).toContainText('已派出，待认领');
  await expect(assigned).toContainText(agent);
  await post('/api/work-orders/' + workOrder.id + '/executions', { action: 'claim', taskId: 'apply_fix', agent });
  await page.reload();
  await board.getByLabel('协作动态状态').selectOption('executing');
  await board.getByRole('link', { name: /修改夜班签收/ }).click();
  await expect(page).toHaveURL(new RegExp(workOrder.id));
  await expect(page.getByLabel('工单步骤')).toHaveValue('apply_fix');
  await expect(page.getByLabel('Agent 名称')).toHaveValue(agent);
});

test('甲的原会话答复随交接送到乙，首页区分阅读、恢复工作和交付', async ({ page, request, playwright, baseURL }, info) => {
  const project = (await (await request.post('/api/projects', {
    data: { name: '门店交接验收', slug: 'handover-' + Date.now() }
  })).json()).id;
  const title = '修改晚班的签收说明';
  const { workOrder } = await (await request.post('/api/projects/' + project + '/work-orders', {
    data: { goal: title, workflowType: 'quick_fix', delegation: { steps: { apply_fix: '甲' } } }
  })).json();
  const id = workOrder.id, taskId = 'apply_fix';
  const tokenA = await issueDevToken(request, playwright, baseURL, project, {label:'甲', track:'product'});
  const tokenB = await issueDevToken(request, playwright, baseURL, project, {label:'乙', track:'product'});
  async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
    const response = await request.post(String(info.config.metadata.apiURL) + '/mcp', {
      headers: { authorization: 'Bearer ' + token },
      data: { jsonrpc:'2.0', id:1, method:'tools/call', params:{name,arguments:{workOrderId:id,...args}} }
    });
    const { result } = await response.json();
    expect(result.isError, result.content[0].text).toBeFalsy();
    return JSON.parse(result.content[0].text);
  }
  await page.goto('/');
  const board = page.getByRole('region',{name:'协作动态'});
  const row = board.getByRole('link',{name:new RegExp(title)});
  async function state(key:string, text:string) {
    await board.getByLabel('协作动态状态').selectOption(key);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(row).toContainText(text);
  }
  await state('assigned','甲');
  const first = (await tool(tokenA,'get_work_order_relay')).executionInstruction.command;
  const claimed = await tool(tokenA,first.tool,first.args);
  const a = claimed.tasks.find((step:{id:string})=>step.id===taskId).attempts[0].id;
  expect((await tool(tokenB,'get_work_order_relay')).executionInstruction.nextAction).toMatch(/甲.*已认领/);
  const {questionId} = await tool(tokenA,'record_work_order_conversation',{taskId,decisionQuestion:'核对哪个班次？'});
  const reply = {questionId,ownerReply:'只查夜班，以每日盘点表为准',externalMessageId:id+'/turn/3'};
  await tool(tokenA,'record_work_order_conversation',reply);
  await tool(tokenA,'record_work_order_conversation',reply);
  await tool(tokenA,'get_work_order_relay');
  await state('answered','甲');
  await tool(tokenA,'record_work_order_conversation',{taskId,summary:'已核对盘点表第 12 行'});
  await state('resumed','甲');
  await tool(tokenA,'execute_work_order_step',{action:'handoff',taskId,attemptId:a,agent:'乙',summary:'已核对门店 A，请补门店 B',evidence:'盘点表第 12 行'});
  await state('handoff','乙');
  const b = await tool(tokenB,'get_work_order_relay');
  expect(b.handoffChanges).toContain(reply.ownerReply);
  expect(b.handoffChanges).toContain('请补门店 B');
  expect(b.ownerDecisions.filter((q:{id:string})=>q.id===questionId)).toHaveLength(1);
  const accepted = await tool(tokenB,b.executionInstruction.command.tool,b.executionInstruction.command.args);
  const bId = accepted.tasks.find((step:{id:string})=>step.id===taskId).attempts[0].id;
  await tool(tokenB,'execute_work_order_step',{action:'deliver',taskId,attemptId:bId,summary:'已补齐门店 B',evidence:'盘点表第 13 行'});
  await state('review','乙');
  await row.click();
  await expect(page.getByLabel('工单步骤')).toHaveValue(taskId);
});
