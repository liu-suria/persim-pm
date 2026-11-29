import { expect, test } from '@playwright/test';

test('手机菜单能在拖动中取消，重复开关不会留下可交互的旧面板', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?project=persim-demo&tab=settings');
  const button = page.getByRole('button', { name: '菜单', exact: true });
  await button.click();
  const live = page.locator('.ui-overlay-bottom:not(.ui-overlay-exiting)');
  const handle = live.locator('[data-sheet-handle]');
  await handle.click({ trial: true });
  const box = await handle.boundingBox();
  expect(box).toBeTruthy();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 4);
  await page.mouse.up();
  await expect(handle).toBeVisible();
  await live.getByRole('button', { name: '关闭', exact: true }).click();
  await button.click();
  await expect(handle).toBeVisible();
  await expect(page.locator('.ui-overlay-bottom.ui-overlay-exiting')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await live.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.ui-overlay-bottom')).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('项目移入回收站后，键盘可暂停提示并在恢复失败后原地重试', async ({ page, request }) => {
  const name = '撤销交互 ' + Date.now();
  const slug = 'ux-undo-' + Date.now();
  const result = await request.post('/api/projects', { data: { name, slug } });
  expect(result.ok(), await result.text()).toBeTruthy();
  await page.clock.install();
  await page.goto('/?project=' + slug + '&tab=settings&section=profile');
  await page.getByRole('button', { name: '移入回收站' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
  await dialog.getByRole('button', { name: '移入回收站' }).click();
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  await undo.focus();
  await page.clock.fastForward(8000);
  await expect(undo).toBeFocused();
  let attempts = 0;
  await page.route('**/projects/*/restore', route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { error: '恢复暂不可用' } })
    : route.continue());
  await undo.press('Enter');
  const retry = page.getByRole('button', { name: '重试', exact: true });
  await expect(retry).toBeVisible();
  await retry.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '已恢复项目' })).toContainText(name);
  expect(attempts).toBe(2);
});
