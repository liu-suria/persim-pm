import { expect, test } from '@playwright/test';

test('未提交的覆盖正文按项目和规则保留，离开工作台前可取消或放弃', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const a = projects.find((p: { slug: string }) => p.slug === 'persim-demo');
  const created = await request.post('/api/projects', { data: { name: '覆盖草稿隔离 ' + Date.now() } });
  expect(created.ok()).toBeTruthy();
  const b = await created.json();
  await page.goto('/?tab=skills');
  const title = page.getByText('核对发布范围', { exact: true });
  await title.click();
  const card = page.locator('[id^="method-rule-"]').filter({ has: title });
  const selector = card.getByLabel('适用项目');
  const editor = card.getByLabel('项目专用草稿');
  let writes = 0;
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/rule-overrides/')) writes++;
  });
  await selector.selectOption(a.id);
  const baseline = await editor.inputValue();
  const unsaved = '这段文字只属于第一个项目 ' + Date.now();
  await editor.fill(unsaved);
  await selector.selectOption(b.id);
  await expect(editor).not.toHaveValue(unsaved);
  const other = '另一个项目的未保存输入';
  await editor.fill(other);
  await selector.selectOption(a.id);
  await expect(editor).toHaveValue(unsaved);
  await card.getByRole('button', { name: '收起正文' }).click();
  await title.click();
  await expect(editor).toHaveValue(unsaved);
  await expect(card.getByText('当前为本页未保存的修改')).toBeVisible();
  const nav = page.getByRole('button', { name: '全部项目', exact: true }).first();
  await nav.click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: '留在当前页' }).click();
  await expect(editor).toHaveValue(unsaved);
  await selector.selectOption(b.id);
  await expect(editor).toHaveValue(other);
  await nav.click();
  await dialog.getByRole('button', { name: '放弃修改并继续' }).click();
  await expect(title).toHaveCount(0);
  await page.goto('/?tab=skills');
  await title.click();
  await selector.selectOption(a.id);
  await expect(editor).toHaveValue(baseline);
  expect(writes).toBe(0);
});

test('保存失败保留原输入，重试成功只清理提交的规则', async ({ page, request }) => {
  const created = await request.post('/api/projects', { data: { name: '规则草稿保存重试 ' + Date.now() } });
  expect(created.ok()).toBeTruthy();
  const project = await created.json();
  await page.goto('/?tab=skills');
  async function open(title: string) {
    const card = page.locator('[id^="method-rule-"]').filter({ has: page.getByText(title, { exact: true }) });
    await card.getByRole('button', { name: '展开全文' }).click();
    await card.getByLabel('适用项目').selectOption(project.id);
    return card;
  }
  const first = await open('核对发布范围');
  const second = await open('用事实定义用户问题');
  await second.getByLabel('项目专用草稿').fill('保留方法二的独立笔记');
  const input = first.getByLabel('项目专用草稿');
  const value = '发布前检查两个入口 ' + Date.now();
  await input.fill(value);
  let rejectNext = true;
  await page.route('**/rule-overrides/*', async (route) => {
    if (rejectNext && route.request().method() === 'PUT') {
      rejectNext = false;
      return route.fulfill({ status: 503, json: { error: '暂时不可保存' } });
    }
    return route.continue();
  });
  const save = first.getByRole('button', { name: '保存项目草稿' });
  await save.click();
  await expect(first.getByRole('status')).toContainText('暂时不可保存');
  await expect(input).toHaveValue(value);
  await expect(first.getByText('当前为本页未保存的修改')).toBeVisible();
  await save.click();
  await expect(first.getByRole('status')).toContainText('项目草稿已保存');
  await expect(first.getByText('当前为本页未保存的修改')).toHaveCount(0);
  await expect(second.getByLabel('项目专用草稿')).toHaveValue('保留方法二的独立笔记');
  await expect(second.getByText('当前为本页未保存的修改')).toBeVisible();
  await input.fill(value + ' ');
  await expect(save).toBeEnabled();
  await expect(first.getByRole('button', { name: 'AI 分析' })).toBeDisabled();
  await first.getByText('已保存的项目草稿', { exact: true }).click();
  await expect(first.locator('details p').filter({ hasText: value })).toBeVisible();
  await first.getByRole('button', { name: '撤销本地修改' }).click();
  await expect(input).toHaveValue(value);
});
