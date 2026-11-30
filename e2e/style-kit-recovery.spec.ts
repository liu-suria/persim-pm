import { expect, test } from '@playwright/test';

test('产品端主题读取失败后重试，保存的组件约定进入该端的 AI 速查表', async ({ page, context, request }) => {
  const project = (await (await request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo',
  );
  let unavailable = true;
  await page.route('**/projects/*/style-kit', (r) =>
    unavailable ? r.fulfill({ status: 503, json: { error: '主题读取暂不可用' } }) : r.continue(),
  );
  await page.goto('/?project=persim-demo&tab=settings&section=style-kit');
  await expect(page.getByText('当前项目尚未配置多端')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '重新读取视觉风格套件' })).toBeVisible();
  unavailable = false;
  await page.getByRole('button', { name: '重新读取视觉风格套件' }).click();
  const notes = page.getByPlaceholder(/所有金额统一右对齐/);
  const value = '收款回执需要展示门店编码 ' + Date.now();
  await notes.fill(value);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let endpointId = '';
  await page.route('**/endpoints/*/style-kit', async (r) => {
    endpointId = r.request().url().split('/').at(-2)!;
    await pending;
    return r.continue();
  });
  await page.getByRole('button', { name: /保存并同步/ }).click();
  try {
    await expect(notes).toBeDisabled();
  } finally {
    release();
  }
  await expect(notes).toBeEnabled();
  await expect(page.getByRole('button', { name: '保存并同步本产品端页面' })).toBeVisible();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: '复制 AI 组件规范' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(value);
  const kit = await (await request.get('/api/projects/' + project.id + '/style-kit')).json();
  expect(
    kit.endpoints.find((e: { endpoint: { id: string } }) => e.endpoint.id === endpointId).mcpGuide,
  ).toContain(value);
});
