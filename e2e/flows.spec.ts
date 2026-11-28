import { expect, test } from '@playwright/test';

const SLUG = 'persim-demo';

// v2.7.7: UI flows beyond page rendering — the paths most likely to break in refactors.
test.describe('workbench flows', () => {
  test('quick-creates a requirement from the list pane', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=requirements`);
    // v2.18: the + button opens the requirement form (with the built-in AI helper) instead of an inline input.
    await page.getByRole('button', { name: '新建需求', exact: true }).click();
    await page.getByPlaceholder(/输入清晰、具体的需求名称/).fill('E2E 快速需求');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
    await expect(page.locator('main')).toContainText('E2E 快速需求');
  });

  test('creates an AI work order from the work order page', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=work-orders`);
    await page.getByRole('button', { name: '新建协作工单' }).first().click();
    const goal = page.getByPlaceholder(/客户扫码提交售后工单/);
    await goal.fill('E2E 协作工单：梳理师傅端接单异常提示');
    await page.locator('form button[type=submit]').click();
    await expect(page.getByText(/E2E 协作工单/).first()).toBeVisible();
  });

  test('admin creates a workbench account in system settings', async ({ page }) => {
    await page.goto('/?tab=system');
    await page.getByRole('button', { name: '工作台账号', exact: true }).click();
    await page.getByPlaceholder('字母 / 数字，2-40 位').fill('e2e_pm');
    await page.getByPlaceholder('至少 8 位').fill('Suria-Test-2026');
    await page.getByRole('button', { name: '创建账号' }).click();
    await expect(page.locator('main')).toContainText('@e2e_pm');
  });

  test('renames a custom status key and keeps entities on it', async ({ page, request }) => {
    const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
    const pid = projects.find(p => p.slug === SLUG)!.id;
    const cfg = (await (await request.get(`/api/projects/${pid}/status-configs`)).json()).statusConfigs;
    const custom = { ...cfg.page[0], key: 'e2e_walk', label: 'E2E 走查', isDefault: false };
    await request.put(`/api/projects/${pid}/status-configs`, {
      data: { page: [...cfg.page.filter((it: { key: string }) => it.key !== 'e2e_walk'), custom] },
    });

    await page.goto(`/?project=${SLUG}&tab=settings&section=status-config`);
    await page.getByText('页面状态').click();
    const row = page.locator('div.rounded-2xl', { has: page.locator('input[value="E2E 走查"]') }).first();
    await row.getByRole('button', { name: '微调' }).click();
    await row.getByRole('button', { name: '修改编码' }).click();
    // v2.14.x: an in-app dialog (pre-filled, selected) replaces the browser prompt.
    const dialog = page.getByRole('alertdialog');
    await dialog.locator('input').fill('e2e_walkthrough');
    await dialog.getByRole('button', { name: '改编码' }).click();
    await expect(page.getByText(/已将「e2e_walk」改为「e2e_walkthrough」/)).toBeVisible();
    const after = (await (await request.get(`/api/projects/${pid}/status-configs`)).json()).statusConfigs;
    expect(after.page.some((it: { key: string }) => it.key === 'e2e_walkthrough')).toBe(true);
  });
});

test('a project rule appears in the work order scene selected by its author', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((p: { slug: string }) => p.slug === SLUG);
  const requirement = '发布说明给出客服查询入口';
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: '新增规则', exact: true }).click();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: '保存规则' }) });
  await form.getByLabel('适用项目').selectOption(project.id);
  await form.getByLabel('适用场景').selectOption('release');
  await form.locator('textarea').fill(requirement);
  await form.getByRole('button', { name: '保存规则' }).click();
  await expect(form).toHaveCount(0);
  await page.goto('/?project=' + SLUG + '&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  await page.getByText('本次生效规则', { exact: false }).first().click();
  const preview = page.locator('details').filter({ has: page.locator('summary', { hasText: '本次生效规则' }) });
  await expect(preview).toContainText('明确状态流转');
  await expect(preview).not.toContainText(requirement);
  await page.getByLabel('适用场景').selectOption('release');
  if (!(await preview.locator('summary').evaluate(el => el.parentElement!.hasAttribute('open')))) {
    await preview.locator('summary').click();
  }
  await expect(preview).toContainText(requirement);
  await expect(preview).not.toContainText('明确状态流转');
});
