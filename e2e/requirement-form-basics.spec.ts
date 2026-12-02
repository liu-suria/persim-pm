import { expect, test } from '@playwright/test';

test('新建需求的基础属性：文档模式、状态、优先级、所属产品端与置顶随提交保存', async ({ page, request }) => {
  const project = await request.post('/api/projects', { data: { name: '基础属性验证', slug: 'req-basics-' + Date.now() } });
  const pid = (await project.json()).id;
  const ep = await request.post('/api/projects/' + pid + '/endpoints', { data: { name: '门店端', kind: 'web_admin' } });
  expect(ep.ok(), await ep.text()).toBeTruthy();
  const epJson = await ep.json();
  const endpointId = (epJson.endpoint ?? epJson).id as string;

  await page.goto('/?project=' + pid + '&tab=requirements');
  await page.getByRole('button', { name: '新建需求', exact: true }).first().click();
  await page.getByPlaceholder(/输入清晰、具体的需求名称/).fill('门店排班调整');
  await page.getByRole('button', { name: /轻量变更单/ }).click();
  await page.locator('label', { hasText: '需求状态' }).locator('..').locator('select').selectOption('ready');
  await page.locator('label', { hasText: '优先级' }).locator('..').locator('select').selectOption('p0');
  await page.getByRole('button', { name: /门店端/ }).click();
  await page.getByLabel(/置顶该需求/).check();

  const saved = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/projects\/[^/]+\/requirements$/.test(r.url()));
  await page.keyboard.press('ControlOrMeta+s');
  const response = await saved;
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = response.request().postDataJSON();
  expect(body).toMatchObject({ title: '门店排班调整', docMode: 'quick_spec', reviewStatus: 'ready', priority: 'p0', pinned: true });
  expect(body.endpointIds).toEqual([endpointId]);
});
