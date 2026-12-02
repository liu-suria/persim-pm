import { expect, test } from '@playwright/test';

test('preview, choose one section, and retry a lost import response without duplicating the requirement', async ({
  page,
  request,
}) => {
  const p = await request.post('/api/projects', {
    data: { name: '供应链评审', slug: 'doc-import-' + Date.now() },
  });
  expect(p.ok(), await p.text()).toBeTruthy();
  const project = (await p.json()).id;
  await page.goto('/?project=' + project + '&tab=requirements');
  await page.getByRole('button', { name: '从文档导入需求' }).click();
  const dialog = page.getByRole('dialog', { name: '从文档导入需求' });
  await dialog.getByLabel(/选择 Markdown/).setInputFiles({
    name: '需求.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 建单\n提交采购单\n## 签收\n核对数量'),
  });
  await dialog.getByRole('button', { name: '预览拆分结果' }).click();
  await dialog.getByRole('checkbox', { name: /建单/ }).uncheck();
  let lost = false;
  await page.route('**/requirements/import-document', async (route) => {
    if (lost || route.request().postDataJSON()?.preview) return route.continue();
    lost = true;
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort('failed');
  });
  await dialog.getByRole('button', { name: '导入 1 条需求' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: '导入 1 条需求' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /签收/ }).first()).toBeVisible();
  const list = await (await request.get('/api/projects/' + project + '/requirements')).json();
  expect(list.requirements.map((r: { title: string }) => r.title)).toEqual(['签收']);
});

test('one command palette opens an active method rule and its deep link survives refresh', async ({
  page,
  request,
}) => {
  const result = await request.get('/api/search?kind=rule');
  const rule = (await result.json()).rules[0];
  expect(rule?.title).toBeTruthy();
  await page.goto('/');
  await expect(page.getByRole('button', { name: /全局搜索项目或需求/ })).toBeVisible();
  const input = page.getByPlaceholder(/搜索项目、需求/);
  // A cold dev server may reload the page once after optimizing dependencies, dropping a key press.
  await expect(async () => {
    if (!(await input.count())) await page.keyboard.press('Control+k');
    await expect(input).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await input.fill(rule.title);
  await page.locator('[data-palette-row]').filter({hasText: rule.title}).click();
  await expect(page).toHaveURL(new RegExp('target=' + rule.id));
  const selected = page.locator('[id="method-rule-' + rule.id + '"]');
  await expect(selected).toBeVisible();
  await page.reload();
  await expect(selected).toBeVisible();
});

test('QA retries a failed read, uses the current acceptance criteria and preserves verified cases on regeneration', async ({
  page,
  request,
}) => {
  const project = (
    await (await request.post('/api/projects', { data: { name: '盘点', slug: 'qa-retry-' + Date.now() } })).json()
  ).id;
  const base = '/api/projects/' + project + '/requirements';
  const requirement = (await (await request.post(base, { data: { title: '盘点签收' } })).json()).id;
  const criterion = await request.post(base + '/' + requirement + '/acceptance-items', {
    data: { title: '签收必须核对条码' },
  });
  expect(criterion.ok(), await criterion.text()).toBeTruthy();
  await page.route('**/qa-cases', (route) => route.fulfill({ status: 503, json: { error: '清单暂不可用' } }), {
    times: 1,
  });
  await page.goto('/?project=' + project + '&tab=requirements&req=' + requirement);
  await page.getByRole('button', { name: 'PRD 文档', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: '清单暂不可用' });
  await alert.getByRole('button', { name: '重试' }).click();
  const generate = page.getByRole('button', { name: '一键生成 QA 清单' });
  await generate.click();
  const title = page.getByText('签收必须核对条码', { exact: true });
  await expect(title).toHaveCount(1);
  const card = title.locator('../../..');
  await card.getByRole('button', { name: '标记通过', exact: true }).click();
  await expect(card.getByText('通过', { exact: true })).toBeVisible();
  await generate.click();
  await expect(page.getByText('清单已包含本次生成的用例')).toBeVisible();
  await expect(title).toHaveCount(1);
  await expect(card.getByText('通过', { exact: true })).toBeVisible();
});
