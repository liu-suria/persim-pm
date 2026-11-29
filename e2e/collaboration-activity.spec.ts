import { expect, test } from '@playwright/test';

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
