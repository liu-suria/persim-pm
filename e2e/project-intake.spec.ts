import { expect, test } from '@playwright/test';
test('从项目总览收藏原话，稍后创建调查并从工单返回原始反馈', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=overview');
  const region = page.getByRole('region', { name: '先记原话' }),
    source = '杭州试点 ' + Date.now(),
    quote = '交接时常找不到当班签收原件';
  await region.getByLabel('来源', { exact: true }).fill(source);
  await region.getByLabel('原话', { exact: true }).fill(quote);
  await region.getByRole('button', { name: '收藏暂存' }).click();
  await region.getByRole('button', { name: '稍后处理' }).click();
  await page.reload();
  await region.getByRole('button', { name: new RegExp(source) }).click();
  await region.getByLabel('调查目标').fill('调查交接时找不到签收原件的原因');
  await region.getByRole('button', { name: '创建调查工单' }).click();
  await region.getByRole('link', { name: '查看调查工单' }).click();
  const origin = page.getByRole('region', { name: '来源原话' });
  await expect(origin).toContainText(quote);
  await origin.getByRole('link', { name: /查看原始记录/ }).click();
  await expect(region.getByRole('link', { name: '查看调查工单' })).toBeVisible();
});
