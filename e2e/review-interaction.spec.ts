import { expect, test } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

test('移动端登录校验可键盘恢复，慢原型持续显示真实加载状态', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const slug = 'persim-demo';
  const { projects } = await (await request.get('/api/projects')).json();
  const pid = projects.find((p: { slug: string }) => p.slug === slug).id;
  const member = 'review-motion-' + Date.now();
  const created = await request.post('/api/projects/' + pid + '/members', {
    data: { username: member, displayName: '移动端评审', role: 'pm', password: 'Password123!' },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await confirmAllAndPublish(request, pid);
  const { pages } = await (await request.get('/api/projects/' + pid + '/review-data')).json();
  await page.goto('/?mode=formal-review&projectId=' + slug);
  const user = page.getByLabel('成员账号'),
    password = page.getByLabel('登录密码');
  await user.press('Enter');
  await expect(user).toBeFocused();
  await expect(user).toHaveAccessibleDescription('请输入账号');
  await user.fill(member);
  await user.press('Enter');
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription('请输入密码');
  await page.route(
    /\/review-data\?lite=1/,
    (route) => route.fulfill({ status: 503, json: { error: '评审数据暂时不可用' } }),
  );
  await password.fill('Password123!');
  await password.press('Enter');
  const failure = page.getByRole('alert').filter({ hasText: '评审数据暂时不可用' });
  await expect(failure).toBeVisible();
  await page.unroute(/\/review-data\?lite=1/);
  await failure.getByRole('button', { name: '重试' }).press('Enter');
  await expect(page).toHaveURL(/view=home/);
  const jump = page.getByRole('button', { name: '快速跳转' });
  await jump.press('Enter');
  const dialog = page.getByRole('dialog', { name: '快速跳转' });
  const search = dialog.getByRole('combobox');
  await expect(search).toBeFocused();
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', 'review-jump-option-1');
  await search.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(jump).toBeFocused();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/review-pages/*/render*', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/?mode=formal-review&projectId=' + slug + '&view=requirements&page=' + pages[0].id, {
      waitUntil: 'domcontentloaded',
    });
    const veil = page.getByRole('status').filter({ hasText: '正在加载原型' });
    await expect(veil).toBeVisible();
    await expect.poll(() => veil.evaluate((el) => getComputedStyle(el.parentElement!).transitionProperty)).toBe('none');
    await expect(page.getByRole('button', { name: '重新加载原型' })).toBeVisible({ timeout: 12000 });
    await page.getByRole('button', { name: '重新加载原型' }).focus();
    await page.keyboard.press('Enter');
    await expect(veil).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator('iframe[aria-busy=false]').first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '正在加载原型' })).toHaveCount(0);
});
