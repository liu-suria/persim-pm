import { expect, test } from '@playwright/test';
import { openProjectIntake, openRequirementSources } from './support/sections';

test('总览原话补充到需求后可从读取失败恢复，并回到同一原始反馈', async ({ page, request }) => {
  const project = await (
    await request.post('/api/projects', { data: { name: '反馈归因 ' + Date.now() } })
  ).json();
  const base = '/api/projects/' + project.id;
  const response = await request.post(base + '/requirements', { data: { title: '签收交接确认' } });
  expect(response.ok()).toBeTruthy();
  await page.goto('/?project=' + project.id + '&tab=overview');
  await openProjectIntake(page);
  const region = page.getByRole('region', { name: '先记原话' });
  await region.getByLabel('来源', { exact: true }).fill('东部门店');
  await region.getByLabel('原话', { exact: true }).fill('签收交接找不到接收人');
  await region.getByRole('button', { name: '收藏暂存' }).click();
  await region.getByLabel('查找相关记录').fill('签收交接确认');
  await region.getByRole('button', { name: '补充为证据' }).click();
  let fail = true;
  await page.route('**/intake?kind=requirement&target=*', (route) => {
    if (!fail) return route.continue();
    return route.fulfill({ status: 503, json: { error: '反馈来源暂时不可读' } });
  });
  await region.getByRole('link', { name: '查看已补充的需求' }).click();
  await openRequirementSources(page);
  const origin = page.getByRole('region', { name: '来源原话' });
  await expect(origin.getByRole('alert')).toContainText('反馈来源暂时不可读');
  fail = false;
  await origin.getByRole('button', { name: '重新读取来源原话' }).click();
  await expect(origin).toContainText('签收交接找不到接收人');
  await origin.getByRole('link', { name: /东部门店/ }).click();
  await openProjectIntake(page);
  await expect(region.getByRole('link', { name: '查看已补充的需求' })).toBeVisible();
});
