import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Opens the workbench command palette and returns its search input. A cold dev server may reload
 * the page once after optimizing dependencies and drop a single key press, so the shortcut is
 * repeated until the palette is there.
 */
export async function openCommandPalette(page: Page): Promise<Locator> {
  const input = page.getByPlaceholder(/搜索项目、需求/);
  await expect(async () => {
    if (!(await page.getByRole('dialog').count())) await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  return input;
}
