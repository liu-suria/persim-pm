import { expect, test } from '@playwright/test';

test('新建需求保存期间锁定本次输入，失败后保留输入并允许重试', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=requirements');
  await page.getByRole('button', { name: '新建需求', exact: true }).click();
  const title = page.getByPlaceholder(/输入清晰、具体的需求名称/);
  const name = '保存恢复验证 ' + Date.now();
  await title.fill(name);
  let release!: () => void;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route('**/api/projects/*/requirements', async (route) => {
    if (route.request().method() === 'POST' && ++requests === 1) {
      await response;
      return route.fulfill({ status: 503, json: { error: '稍后重试保存' } });
    }
    return route.continue();
  });
  const pending = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/requirements'));
  await title.evaluate((el) => {
    const form = (el as HTMLInputElement).form!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await pending;
  try {
    await expect(title).toBeDisabled({ timeout: 3000 });
    await page.keyboard.press('Escape');
  } finally {
    release();
  }
  await expect(page.getByText('稍后重试保存')).toBeVisible();
  expect(requests).toBe(1);
  await expect(title).toHaveValue(name);
  await title.fill(name + ' 重试');
  await page.getByRole('button', { name: '创建需求', exact: true }).click();
  await expect(title).toHaveCount(0);
  expect(requests).toBe(2);
  await expect(page.locator('main')).toContainText(name + ' 重试');
});

test('编辑时取消丢弃保留输入，保存只更新当前项目选中的需求', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((p: { slug: string }) => p.slug === 'persim-demo');
  const name = '编辑恢复验证 ' + Date.now();
  const created = await request.post('/api/projects/' + project.id + '/requirements', {
    data: { title: name },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json();
  await page.goto('/?project=' + project.slug + '&tab=requirements&req=' + id);
  await page.getByRole('button', { name: '编辑需求定义' }).click();
  const title = page.getByPlaceholder(/输入清晰、具体的需求名称/);
  await expect(title).toHaveValue(name);
  await title.fill(name + ' 修改');
  await title.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
  await expect(title).toHaveValue(name + ' 修改');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(title).toHaveCount(0);
  const list = await (await request.get('/api/projects/' + project.id + '/requirements')).json();
  expect(list.requirements.find((r: { id: string }) => r.id === id).title).toBe(name + ' 修改');
});

test('浏览器返回另一需求后，上一需求的放弃确认不会关闭当前编辑器', async ({ page, request }) => {
  const project = (await (await request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo',
  );
  const create = async (prefix: string) => {
    const title = prefix + Date.now();
    const response = await request.post('/api/projects/' + project.id + '/requirements', { data: { title } });
    expect(response.ok()).toBeTruthy();
    return { title, id: (await response.json()).id };
  };
  const b = await create('返回后的需求 ');
  const a = await create('原先的需求 ');
  await page.goto('/?project=persim-demo&tab=requirements&req=' + b.id);
  await page.getByText(a.title, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(a.id));
  await page.getByRole('button', { name: '编辑需求定义' }).click();
  const title = page.getByPlaceholder(/输入清晰、具体的需求名称/);
  await title.fill(a.title + ' 修改');
  await title.press('Escape');
  const discard = page.getByRole('alertdialog').getByRole('button', { name: '放弃修改' });
  await expect(discard).toBeVisible();
  await page.goBack();
  await expect(title).toHaveValue(b.title);
  await discard.click();
  await expect(discard).toHaveCount(0);
  await title.fill(b.title + ' 继续编辑');
  await expect(title).toHaveValue(b.title + ' 继续编辑');
});
