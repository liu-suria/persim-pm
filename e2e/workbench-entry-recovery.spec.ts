import { expect, test } from '@playwright/test';
import { openCommandPalette } from './support/command-palette';

const emptySearch = { projects: [], requirements: [], pages: [], milestones: [], workOrders: [], devIssues: [], prompts: [] };

test('搜索在失去权限、断线及恢复时只显示当前查询返回的项目', async ({ page }) => {
  const projectName = '仅先前可见的项目';
  await page.route('**/api/projects', async route => {
    const first = (await (await route.fetch()).json()).projects[0];
    await route.fulfill({ json: { projects: [{ ...first, name: projectName }] } });
  });
  let status = 403;
  await page.route('**/api/search?**', route => route.fulfill({
    status,
    json: status === 200 ? emptySearch : { error: '暂不可读取' },
  }));
  await page.goto('/?tab=projects');
  await expect(page.getByText(projectName).first()).toBeVisible();
  await openCommandPalette(page);
  const palette = page.getByRole('dialog');
  const retry = palette.getByRole('button', { name: '重试' });
  await expect(palette.getByRole('alert')).toContainText('当前账号');
  status = 503;
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(palette.getByRole('alert')).toContainText('全局搜索暂时不可用');
  await expect(palette.getByText(projectName)).toHaveCount(0);
  status = 200;
  await retry.click();
  await expect(palette.getByRole('alert')).toHaveCount(0);
  await expect(palette.getByText(projectName)).toHaveCount(0);
  await palette.getByRole('button', { name: '项目', exact: true }).click();
  await expect(palette.getByText('暂无最近更新的记录')).toBeVisible();
});

for (const width of [1440, 390]) {
  test(`通知在 ${width}px 区分读取失败与空列表，刷新后可打开原通知`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    let status = 503;
    await page.route('**/api/notifications?**', route => route.fulfill({ status, json: status === 200 ? {
      items: [{ id: 'one', projectId: null, title: '资料已整理', isRead: true, createdAt: '2026-11-30T00:00:00Z' }], unreadCount: 0,
    } : { error: '读取失败' } }));
    await page.goto('/?tab=home');
    const bell = page.getByRole('button', { name: '站内通知', exact: true });
    await bell.click();
    const alert = page.getByRole('alert').filter({ hasText: '通知读取失败' });
    await expect(alert).toBeVisible();
    await expect(page.getByText(/暂无站内通知/)).toHaveCount(0);
    status = 200;
    await alert.getByRole('button', { name: '重试' }).click();
    await page.getByRole('button', { name: /资料已整理/ }).click();
    status = 403;
    await bell.click();
    await expect(alert).toBeVisible();
    await expect(page.getByRole('button', { name: /资料已整理/ })).toHaveCount(0);
  });
}

test('受限角色的主页、项目列表和移动菜单提供可执行操作', async ({ page }) => {
  const user = { id: 'scoped', username: 'r', displayName: '评审', role: 'reviewer', projectScopeMode: 'selected' };
  await page.route('**/api/auth/me', route => route.fulfill({ json: { authRequired: true, needsSetup: false, user } }));
  await page.goto('/?tab=home');
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: /新建.*项目/ })).toHaveCount(0);
  await page.goto('/?tab=projects');
  await expect(page.getByRole('heading', { name: '全部项目' })).toBeVisible();
  await expect(page.getByRole('button', { name: /新建项目|归档项目/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '菜单', exact: true }).click();
  await expect(page.getByText('更多功能与导航')).toBeVisible();
  await expect(page.getByRole('button', { name: '新建项目' })).toHaveCount(0);
  await page.goto('/?project=persim-demo&tab=materials');
  await expect(page.getByRole('button', { name: '菜单', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('项目创建回包丢失后能核对同一次提交并进入唯一的项目', async ({ page, request }) => {
  const name = '恢复项目-' + Date.now();
  const keys: string[] = [];
  await page.route('**/api/projects', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(route.request().postDataJSON().requestId);
    const response = await route.fetch();
    expect(response.status()).toBe(keys.length === 1 ? 201 : 200);
    if (keys.length === 1) return route.abort('failed');
    await route.fulfill({ response });
  });
  await page.goto('/?tab=projects');
  await page.locator('main').getByRole('button', { name: '新建项目' }).click();
  const dialog = page.getByRole('dialog', { name: '新建产品项目' });
  await dialog.getByLabel('项目名称 *').fill(name);
  await dialog.getByRole('button', { name: '创建项目' }).click();
  await expect(dialog.getByRole('alert')).toContainText('还未收到创建结果');
  await expect(dialog.getByLabel('项目名称 *')).toBeDisabled();
  await dialog.getByRole('button', { name: '核对此次创建' }).click();
  await expect(page).toHaveURL(/tab=overview/);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  const list = (await (await request.get('/api/projects')).json()).projects;
  expect(list.filter((p: { name: string }) => p.name === name)).toHaveLength(1);
});
