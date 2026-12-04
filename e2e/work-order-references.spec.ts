import { expect, test } from '@playwright/test';

test('新建工单时勾选参考需求和参考页面：选页面会自动关联所属需求，取消需求会一并取消其页面', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const pid = projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const reqs = await (await request.get('/api/projects/' + pid + '/requirements')).json();
  const requirements: Array<{ id: string; code: string }> = Array.isArray(reqs) ? reqs : reqs.requirements;
  const pagesRes = await (await request.get('/api/projects/' + pid + '/pages')).json();
  const pages: Array<{ id: string; code: string; requirementId: string }> = Array.isArray(pagesRes) ? pagesRes : pagesRes.pages;
  const withPages = requirements.filter(r => pages.some(p => p.requirementId === r.id));
  expect(withPages.length).toBeGreaterThanOrEqual(2);
  const [a, b] = withPages;
  const pageOf = (reqId: string) => pages.find(p => p.requirementId === reqId)!;

  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  const form = page.getByRole('dialog', { name: '新建协作工单' });
  await form.getByLabel('工单归属').selectOption('new');
  await form.getByPlaceholder(/客户扫码提交售后工单/).fill('参考已有实现整理结算页');
  await form.getByRole('button', { name: /关联参考需求与参考页面/ }).click();
  const search = form.getByPlaceholder('搜索要参考的需求编号或标题...');

  // Checking A expands it; picking B's page links B without checking it by hand.
  await search.fill(a.code);
  await form.getByRole('checkbox', { name: new RegExp(a.code) }).check();
  await form.getByRole('button', { name: new RegExp('^' + pageOf(a.id).code) }).click();
  await search.fill(b.code);
  await form.getByRole('button', { name: /^\d+ 页$/ }).click();
  await form.getByRole('button', { name: new RegExp('^' + pageOf(b.id).code) }).click();
  await expect(form.getByRole('checkbox', { name: new RegExp(b.code) })).toBeChecked();
  await expect(form.getByText('2 需求 · 2 页面')).toBeVisible();

  // Unchecking A drops A's page too.
  await search.fill(a.code);
  await form.getByRole('checkbox', { name: new RegExp(a.code) }).uncheck();
  await expect(form.getByText('1 需求 · 1 页面')).toBeVisible();

  const posted = page.waitForRequest(r => r.method() === 'POST' && /\/api\/projects\/[^/]+\/work-orders$/.test(r.url()));
  await form.getByRole('button', { name: /创建协作工单并生成/ }).click();
  const body = (await posted).postDataJSON();
  expect(body.linkedRequirementIds).toEqual([b.id]);
  expect(body.linkedPageIds).toEqual([pageOf(b.id).id]);
});

test('Esc 用于取消输入法候选时，新建工单弹窗保持打开、已填内容不丢', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  const form = page.getByRole('dialog', { name: '新建协作工单' });
  const goal = form.getByPlaceholder(/客户扫码提交售后工单/);
  await goal.fill('结算页改版');
  // Esc while an IME composition is open belongs to the input method, not to the dialog.
  await goal.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
  await expect(form).toBeVisible();
  await expect(goal).toHaveValue('结算页改版');
});
