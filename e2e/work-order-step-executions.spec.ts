import { test, expect } from '@playwright/test';
import { openWorkOrderProcess } from './support/sections';

test('a PM delegates a research step, hands off the recorded evidence and judges the named execution', async ({
  page,
}) => {
  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  await page.getByPlaceholder(/客户扫码提交售后工单/).fill('调查门店为什么漏单');
  await page.getByText('委派 Agent（选填）', { exact: true }).click();
  await page.getByLabel('研究结论 · Agent').fill('访谈员');
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/projects\/[^/]+\/work-orders$/.test(r.url()),
  );
  await page.getByRole('button', { name: /创建协作工单并生成/ }).click();
  const id = (await (await created).json()).workOrder.id;
  const successor = '复核员-' + id;
  await page.getByRole('button', { name: '进入协作工单详情' }).click();
  await page
    .getByRole('button', { name: /确认交付范围/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: '确认本单交付范围' });
  await dialog.getByLabel(/验收条件/).fill('核对两次漏单记录');
  await dialog.getByRole('button', { name: '确认并开始执行' }).click();
  await openWorkOrderProcess(page);
  await page.getByText('步骤委派与执行记录', { exact: true }).click();
  const panel = page
    .locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: '步骤委派与执行记录' }) })
    .first();
  await panel.getByLabel('工单步骤').selectOption('report');
  await expect(panel.getByLabel('Agent 名称')).toHaveValue('访谈员');
  await panel.getByRole('button', { name: '记录认领' }).click();
  await panel.getByLabel('已完成内容、剩余事项').fill('访谈完成，待核对第二组');
  await panel.getByLabel('证据与产物位置').fill('记录 A01');
  await panel.getByLabel('Agent 名称').fill(successor);
  await panel.getByRole('button', { name: '交接给所填 Agent' }).click();
  await panel.getByRole('button', { name: '记录认领' }).click();
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  const decisions = '/api/work-orders/' + id + '/decisions';
  const asked = await page.request.post(decisions,{data:{action:'ask',taskId:'report',question:'复核哪组？',blocking:false}});
  const answer = await page.request.post(decisions,{data:{action:'answer',decisionId:(await asked.json()).id,answer:'晚班组'}});
  expect(answer.ok()).toBeTruthy();
  for(const name of ['复制此步接力指令']) {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await panel.getByRole('button',{name}).click();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await expect.poll(clipboard).toContain('新增负责人决定');
    const text = await clipboard();
    expect(text).toContain('晚班组');
    expect(text).toContain('待核对第二组');
    expect(text).toContain('核对两次漏单记录 · 未见');
  }
  await panel.getByLabel('已完成内容、剩余事项').fill('两组均已核对');
  await panel.getByLabel('证据与产物位置').fill('A01 与 B02');
  await panel.getByRole('button', { name: '提交本步执行' }).click();
  await panel.getByLabel('核对条件').selectOption('核对两次漏单记录');
  await panel.getByLabel('判定依据').fill('两份记录都附带订单号');
  await panel.getByRole('button', { name: '保存人工判定' }).click();
  await expect(panel.locator('article').getByText(/通过 · 核对两次漏单记录/)).toBeVisible();
  await panel.getByText('本项目同类步骤 · 最近 90 天').click();
  await expect(panel.getByLabel(successor + '的委派偏好').locator('..')).toContainText('首次通过 1/1');
  await panel.getByLabel(successor + '的委派偏好').selectOption('blocked');
  await expect(panel.getByLabel(successor + '的委派偏好')).toHaveValue('blocked');
  await expect(panel.locator('a[href*="' + id + '"]').first()).toHaveAttribute('href', new RegExp(id));
});
