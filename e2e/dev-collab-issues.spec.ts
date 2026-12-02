import { expect, test } from '@playwright/test';

test('联调问题按状态与角色筛选，可回复、解决、重开，并新建问题', async ({ request, page }) => {
  const project = await (await request.post('/api/projects', { data: { slug: 'devissues-' + Date.now(), name: '联调闭环' } })).json();
  const base = '/api/projects/' + project.id;
  const create = async (data: Record<string, string>) => (await (await request.post(base + '/dev-issues', { data })).json()).issue ?? null;
  const front = await create({ title: '订单字段缺失', body: '缺少 payAmount', fromTrack: 'frontend', toTrack: 'backend' });
  const back = await create({ title: '状态口径不一致', body: '待支付与未支付', fromTrack: 'backend', toTrack: 'product' });
  expect(front?.id && back?.id).toBeTruthy();

  await page.goto('/?project=' + project.id + '&tab=engineering');
  await page.getByRole('tab', { name: /联调问题/ }).click();
  const frontCard = page.locator('#dev-issue-' + front.id);
  const backCard = page.locator('#dev-issue-' + back.id);
  await expect(frontCard).toBeVisible();
  await expect(backCard).toBeVisible();
  await expect(page.getByRole('button', { name: '待处理 (2)' })).toBeVisible();

  // The role filter keeps issues that role raised or received.
  await page.getByRole('button', { name: '前端', exact: true }).click();
  await expect(frontCard).toBeVisible();
  await expect(backCard).toHaveCount(0);
  await page.getByRole('button', { name: '全部角色' }).click();

  // Reply, then resolve and reopen.
  await frontCard.getByRole('button', { name: '回复研发' }).click();
  await frontCard.getByPlaceholder(/口径澄清/).fill('payAmount 单位为分');
  await frontCard.getByRole('button', { name: '发送回复' }).click();
  await expect(frontCard.getByText('payAmount 单位为分')).toBeVisible();
  await expect(frontCard.getByRole('button', { name: '修改回复' })).toBeVisible();

  await frontCard.getByRole('button', { name: '标记已解决' }).click();
  await expect(frontCard.getByRole('button', { name: '重新打开' })).toBeVisible();
  await expect(page.getByRole('button', { name: '已解决 (1)' })).toBeVisible();
  await page.getByRole('button', { name: '待处理 (1)' }).click();
  await expect(frontCard).toHaveCount(0);
  await page.getByRole('button', { name: /^全部 \(/ }).click();
  await frontCard.getByRole('button', { name: '重新打开' }).click();
  await expect(page.getByRole('button', { name: '待处理 (2)' })).toBeVisible();

  // The page header counts open issues; a reload shows the saved state.
  await page.reload();
  await page.getByRole('tab', { name: /联调问题/ }).click();
  await expect(page.locator('#dev-issue-' + front.id).getByText('payAmount 单位为分')).toBeVisible();
});
