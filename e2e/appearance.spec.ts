import { expect, test, type Locator } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

// Canvas resolves the browser's actual RGB paint, including OKLCH, light-dark()
// and translucent cards. Composite through the element's containing surfaces.
async function paint(locator: Locator) {
  return locator.evaluate(node => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const luminance = () => {
      const rgb = context.getImageData(0, 0, 1, 1).data;
      const linear = [rgb[0], rgb[1], rgb[2]].map(byte => {
        const value = byte / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const draw = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    };
    draw('white');
    const ancestors: Element[] = [];
    for (let el: Element | null = node; el; el = el.parentElement) ancestors.push(el);
    for (const el of ancestors.reverse()) draw(getComputedStyle(el).backgroundColor);
    const background = luminance();
    draw(getComputedStyle(node).color);
    const foreground = luminance();
    return {
      background,
      contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
    };
  });
}

async function expectReadingSurface(locator: Locator, scheme: 'light' | 'dark') {
  await expect(async () => {
    const result = await paint(locator);
    if (scheme === 'dark') expect(result.background).toBeLessThan(0.12);
    else expect(result.background).toBeGreaterThan(0.8);
    expect(result.contrast).toBeGreaterThanOrEqual(4.5);
  }).toPass({ timeout: 3000 });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`表单保持草稿并跟随系统外观 · ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto('/?project=persim-demo&tab=work-orders');
    const create = page.getByRole('button', { name: '新建协作工单' }).first();
    await expect(create).toBeVisible();
    expect((await paint(create)).contrast).toBeGreaterThanOrEqual(4.5);
    await create.click();
    const dialog = page.getByRole('dialog', { name: '新建协作工单' });
    const goal = dialog.getByPlaceholder(/客户扫码提交售后工单/);
    await goal.fill('核对产品评审结果');
    for (const colorScheme of ['light', 'dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
      await expectReadingSurface(goal, colorScheme);
      expect((await paint(dialog.getByRole('button', { name: /创建协作工单并生成/ }))).contrast).toBeGreaterThanOrEqual(4.5);
      await expect(goal).toBeFocused();
      await expect(goal).toHaveValue('核对产品评审结果');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    }
  });
}

test('评审成员登录、正式首页与原型保持各自的外观边界', async ({ page, request }) => {
  await page.setViewportSize({ width: 830, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const slug = 'persim-demo';
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((item: { slug: string }) => item.slug === slug);
  const username = 'appearance-' + Date.now();
  const member = await request.post(`/api/projects/${project.id}/members`, {
    data: { username, displayName: '外观验证', role: 'pm', password: 'Password123!' },
  });
  expect(member.ok(), await member.text()).toBeTruthy();
  await confirmAllAndPublish(request, project.id);
  await page.goto('/?mode=formal-review&projectId=' + slug);
  const heading = page.getByRole('heading', { level: 1 });
  const login = page.getByLabel('成员账号');
  await expect(login).toBeVisible();
  for (const colorScheme of ['dark', 'light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
    await expectReadingSurface(heading, colorScheme);
    expect((await paint(login)).contrast).toBeGreaterThanOrEqual(4.5);
  }
  await login.fill(username);
  await page.getByLabel('登录密码').fill('Password123!');
  await page.getByLabel('登录密码').press('Enter');
  await expect(page).toHaveURL(/view=home/);
  const tab = page.locator('header button[data-tab-key]').first();
  await expect(tab).toBeVisible();
  expect((await paint(tab)).contrast).toBeGreaterThanOrEqual(4.5);
  const { pages } = await (await request.get(`/api/projects/${project.id}/review-data`)).json();
  await page.goto(`/?mode=formal-review&projectId=${slug}&view=requirements&page=${pages[0].id}`);
  const frame = page.locator('iframe[data-prototype-frame]').first();
  await expect(frame).toBeVisible();
  await expect(frame).toHaveCSS('color-scheme', 'light only');
  await expect(frame).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('访客口令页在两种外观下都有可读的输入框和提交按钮', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((item: { slug: string }) => item.slug === 'persim-demo');
  const response = await request.post(`/api/projects/${project.id}/guest-links`, {
    data: { label: '外观核验', passcode: '8642', scopeType: 'project' },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const link = await response.json();
  await page.goto(link.sharePath ?? link.link.sharePath);
  const input = page.getByLabel('访问口令');
  await expect(input).toBeVisible();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expectReadingSurface(input, colorScheme);
    expect((await paint(page.getByRole('button', { name: /验证/ }))).contrast).toBeGreaterThanOrEqual(4.5);
  }
});

test('浅色和深色项目标志都保留品牌底色与可读的首字', async ({ page, request }) => {
  for (const [initial, brandColor] of [['浅', '#ffffee'], ['深', '#192134']]) {
    const created = await request.post('/api/projects', {
      data: { name: initial + '色项目', slug: 'appearance-logo-' + Date.now(), brandColor },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const project = await created.json();
    await page.goto('/?project=' + project.id + '&tab=overview');
    const badge = page.locator('main').getByText(initial, { exact: true }).first();
    await expect(badge).toBeVisible();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      expect((await paint(badge)).contrast).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('浅色需求列表的选中编号和定稿按钮均可读', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?project=persim-demo&tab=requirements');
  const confirm = page.getByRole('button', { name: '定稿', exact: true }).first();
  await expect(confirm).toBeVisible();
  expect((await paint(confirm)).contrast).toBeGreaterThanOrEqual(4.5);
  const row = page.locator('main button').filter({ has: page.getByText(/^REQ-\d+$/) }).last();
  await row.click();
  await expect(row).toHaveAttribute('aria-current', 'true');
  const selected = row.getByText(/^REQ-\d+$/);
  await expect(selected).toBeVisible();
  expect((await paint(selected)).contrast).toBeGreaterThanOrEqual(4.5);
});
