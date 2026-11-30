import { test, expect } from '@playwright/test';

test('工作台提交两条冻结条件，负责人只退回缺证据项', async ({ page }) => {
  const project = (await (await page.request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo'
  );
  const wo = (
    await (
      await page.request.post('/api/projects/' + project.id + '/work-orders', { data: { goal: '调查门店为什么漏单\n\n【Agent 执行纪律】核对原始记录' } })
    ).json()
  ).workOrder;
  const w = '/api/work-orders/' + wo.id;
  const r = await page.request.post(w + '/stage-action', {
    data: { action: 'confirm_scope', scope: { acceptance: ['核对白班', '核对夜班'] } }
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const version = (await (await page.request.get(w + '/brief')).json()).version.id;
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + wo.id);
  const scope = page.getByRole('region', { name: '验收对照 · 需求目标与范围' });
  await expect(scope.getByText('已定界', { exact: true })).toBeVisible();
  await expect(scope.getByText('调查门店为什么漏单', { exact: true })).toBeVisible();
  await expect(scope.getByRole('listitem').filter({ hasText: '核对夜班' })).toBeVisible();
  const agentInstructions = scope.getByText('【Agent 执行纪律】核对原始记录', { exact: true });
  await expect(agentInstructions).toBeHidden();
  await scope.getByText('给 Agent 的执行要求（系统自动附带）').click();
  await expect(agentInstructions).toBeVisible();
  await page.getByLabel('交付使用的简报版本').fill(version);
  const editor = page.getByRole('group', { name: '提交证据 · 1. 核对白班' });
  await expect(editor.getByLabel('对应产物').locator('option[value="report.content"]')).toHaveCount(0);
  await editor.getByLabel('证据位置').fill('访谈记录第一节');
  await editor.getByLabel('产物版本').fill('记录 v1');
  await editor.getByLabel('核验说明').fill('与晨班登记相符');
  await page.getByLabel('交付正文', { exact: true }).fill('白班结论');
  await editor.getByLabel('对应产物').selectOption('report.content');
  await expect(editor.getByLabel('对应产物').locator('option[value="report.reopenCondition"]')).toHaveCount(0);
  await page.getByLabel('证据来源', { exact: true }).fill('访谈记录');
  await page.getByLabel('反例或局限', { exact: true }).fill('夜班待查');
  await page.getByLabel('建议决定', { exact: true }).selectOption('continue');
  await page.getByRole('button', { name: '提交交付物', exact: true }).click();
  await page.getByLabel('第1项判断').selectOption('pass');
  await page.getByLabel('第2项判断').selectOption('revise');
  await page.getByLabel('第2项审核理由').fill('补夜班记录页码');
  await page.getByRole('button', { name: '仅退回所选缺口' }).click();
  await expect(page.getByRole('region', { name: '逐项验收' })).toContainText('补夜班记录页码');
  await expect(page.getByLabel('第1项判断')).toHaveCount(0);
  const saved = (await (await page.request.get(w + '/criterion-review')).json()).review;
  expect(saved.items.map((i: { verdict: string }) => i.verdict)).toEqual(['pass', 'revise']);
});
