import { expect, test } from '@playwright/test';

test('lost publish response, page reload and interrupted polling preserve the confirmed snapshot; next publish creates a new one', async ({
  page,
  request,
}) => {
  const { id } = await (await request.post('/api/projects', { data: { name: '恢复候选发布' } })).json();
  const base = '/api/projects/' + id;
  const keys: string[] = [];
  await page.route('**/snapshots?async=1', async (route) => {
    keys.push(route.request().postDataJSON().requestId);
    if (keys.length === 2) return route.abort('failed');
    const response = await route.fetch();
    if (keys.length === 1) return route.abort('failed');
    return route.fulfill({ response });
  });
  await page.goto('/?project=' + id + '&tab=delivery&sub=snapshots');
  const label = page.getByPlaceholder('例如：v2.1.0-评审定稿');
  await label.fill('R-test');
  await page.getByText('立即设为正式发布版', { exact: true }).click();
  await page.getByRole('button', { name: '仅生成已定稿快照' }).click();
  const status = page.getByRole('region', { name: '本次发布结果' });
  await expect(status).toContainText('暂时查不到');
  await page.reload();
  await expect(status).toContainText('快照已生成');
  expect(keys).toHaveLength(1);
  await page.route('**/snapshots/publish-requests/*', (route) =>
    route.fulfill({ status: 503, json: { error: '状态暂不可读' } }),
  );
  await page.reload();
  await expect(status).toContainText('暂时查不到');
  await page.unroute('**/snapshots/publish-requests/*');
  await status.getByRole('button', { name: '重新查询此次发布' }).click();
  await expect(status).toContainText('快照已生成');
  expect((await (await request.get(base + '/snapshots')).json()).snapshots).toHaveLength(1);
  await status.getByRole('button', { name: '发起下一次发布' }).click();
  await expect(label).toHaveValue('R-test');
  await page.getByRole('button', { name: '仅生成已定稿快照' }).click();
  await expect(status).toContainText('暂时查不到');
  await page.reload();
  await expect(status).toContainText('暂未找到此次发布');
  expect(keys).toHaveLength(2);
  await status.getByRole('button', { name: '按原确认重新提交' }).click();
  await expect(status).toContainText('快照已生成');
  expect(keys[2]).toBe(keys[1]);
  expect(keys.at(-1)).not.toBe(keys[0]);
  expect((await (await request.get(base + '/snapshots')).json()).snapshots).toHaveLength(2);
});
