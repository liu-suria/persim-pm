import { test, expect } from '@playwright/test';

test('the prototype comparison follows one pointer and ignores movement after cancellation', async ({ page }) => {
  await page.route('**/api/drafts/page_html/*', (route) =>
    route.fulfill({
      json: {
        current: { content: '<p>new</p>' },
        previous: { content: '<p>old</p>' },
      },
    }),
  );
  await page.goto('/?project=persim-demo&tab=requirements');
  await page
    .getByRole('button', { name: /家电清洗预约下单/ })
    .first()
    .click();
  await page
    .getByRole('button', { name: /原型页面/ })
    .first()
    .click();
  await page.getByRole('button', { name: '版本与管理' }).first().click();
  await page.getByRole('button', { name: '版本对比', exact: true }).click();
  const slider = page.getByRole('slider', { name: '拖动对比分界线' });
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 24);
  await page.mouse.down();
  const bounds = await slider.evaluate((el) => el.parentElement!.getBoundingClientRect().toJSON());
  await page.mouse.move(bounds.x + bounds.width * 0.8, box.y + 24);
  await expect(slider).toHaveAttribute('aria-valuenow', '80');
  await slider.dispatchEvent('pointermove', { pointerId: 9, clientX: bounds.x + bounds.width * 0.25 });
  await slider.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await expect(slider).toHaveAttribute('aria-valuenow', '80');
  await slider.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.move(bounds.x + bounds.width * 0.1, box.y + 24);
  await page.mouse.up();
  await expect(slider).toHaveAttribute('aria-valuenow', '80');
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await slider.press('ArrowRight');
  await expect(page.getByRole('slider', { name: '对比滑块百分比' })).toHaveValue('1');
});

test('filtering a long PRD diff preserves its rows and the original line numbers', async ({ page }) => {
  const original = Array.from({ length: 256 }, (_, i) => '原文段落 ' + i).join('\n');
  await page.route('**/api/drafts/requirement_prd/*', (route) =>
    route.fulfill({ json: { current: { content: '新增条件\n' + original }, previous: { content: original } } }),
  );
  await page.goto('/?project=persim-demo&tab=requirements');
  await page.getByRole('button', { name: 'PRD 文档', exact: true }).click();
  await page.getByRole('button', { name: '文档工具' }).click();
  await page.getByRole('button', { name: '版本对比', exact: true }).click();
  const last = page.getByText('原文段落 255', { exact: true });
  const originalNode = await last.elementHandle();
  const filter = page.getByLabel('仅显示变更行');
  await filter.check();
  await expect(last).toBeHidden();
  await expect(page.getByText('新增条件', { exact: true })).toBeVisible();
  await filter.uncheck();
  await expect.poll(() => last.evaluate((el) => {
    const scroller = el.closest<HTMLElement>('.overflow-y-auto')!;
    scroller.scrollTop = scroller.scrollHeight;
    const line = el.getBoundingClientRect(), viewport = scroller.getBoundingClientRect();
    return line.height > 0 && line.top >= viewport.top && line.bottom <= viewport.bottom;
  })).toBeTruthy();
  expect(await last.evaluate((el, saved) => el === saved, originalNode)).toBeTruthy();
  await expect(last.locator('..')).toContainText('256257');
});
