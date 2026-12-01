import { expect, test, type Page } from '@playwright/test';

/**
 * v2.7.10 visual regression. CI screenshots these pages on the PR base and on the PR head and
 * fails on any pixel difference (see .github/workflows/ci.yml `visual`). Locally:
 *   npm run test:visual -- --update-snapshots   # baseline from the current code
 *   npm run test:visual                          # compare after your change
 */
const SLUG = 'persim-demo';
const PAGES: Array<[string, string]> = [
  ['home', '/'],
  ['projects', '/?tab=projects'],
  ['overview', `/?project=${SLUG}&tab=overview`],
  ['requirements', `/?project=${SLUG}&tab=requirements`],
  ['page-graph', `/?project=${SLUG}&tab=page-graph`],
  ['work-orders', `/?project=${SLUG}&tab=work-orders`],
  ['review-delivery', `/?project=${SLUG}&tab=review-delivery`],
  ['engineering', `/?project=${SLUG}&tab=engineering`],
  ['settings-profile', `/?project=${SLUG}&tab=settings`],
  ['settings-status', `/?project=${SLUG}&tab=settings&section=status-config`],
  ['settings-dictionaries', `/?project=${SLUG}&tab=settings&section=dictionaries`],
  ['skills', '/?tab=skills'],
  ['system', '/?tab=system'],
];

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: '*{caret-color:transparent !important}' });
  await page.waitForTimeout(600);
  // Normalise time-dependent text (seed timestamps, "3 分钟前") so base vs head runs compare.
  await page.evaluate(() => {
    const re = /\d{4}[/-]\d{1,2}[/-]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}|\d{2}-\d{2}\s+\d{1,2}:\d{2}|\b\d{1,2}:\d{2}\b|\d+\s*(?:秒|分钟|小时|天)前|刚刚/g;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.nodeValue ?? '';
      if (re.test(t)) n.nodeValue = t.replace(re, '0000-00-00');
      re.lastIndex = 0;
    }
  });
}

for (const [name, path] of PAGES) {
  test(`workbench ${name}`, async ({ page }) => {
    await page.goto(path);
    await settle(page);
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, animations: 'disabled', maxDiffPixelRatio: 0.002 });
  });
}

test('review site requirements view', async ({ page, request }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  const pid = projects.find(p => p.slug === SLUG)!.id;
  await request.post(`/api/projects/${pid}/members`, {
    data: { username: 'visual_admin', displayName: '视觉回归', role: 'admin', password: 'Password123!' },
  });
  await page.goto(`/?mode=formal-review&projectId=${SLUG}`);
  await page.getByPlaceholder('请输入账号').fill('visual_admin');
  await page.getByPlaceholder('请输入密码').fill('Password123!');
  await page.getByPlaceholder('请输入密码').press('Enter');
  await page.waitForURL(/view=home/);
  await page.goto(`/?mode=formal-review&projectId=${SLUG}&view=requirements`);
  await settle(page);
  await expect(page).toHaveScreenshot('review-requirements.png', { fullPage: true, animations: 'disabled', maxDiffPixelRatio: 0.002 });
});
