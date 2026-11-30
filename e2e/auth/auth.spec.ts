import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/**
 * v2.7.13: the whole sign-in surface with SURIA_V2_AUTH=1 (the production mode), which the main
 * suite (auth off) cannot reach: first-run admin setup, login / wrong password, per-project
 * workbench scope, and enrolling two-step verification by QR code.
 */
const ADMIN = { username: 'owner', password: 'Tangerine-Harbor-71' };
const PM = { username: 'scoped-pm', password: 'Copper-Meadow-42' };

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input.replace(/\s+/g, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totp(secret: string, now = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function signIn(page: Page, username: string, password: string, otp?: string) {
  await page.goto('/');
  await page.getByPlaceholder('请输入用户名').fill(username);
  await page.getByPlaceholder('请输入密码').fill(password);
  if (otp) {
    await page.getByRole('button', { name: '进入工作台' }).click();
    await page.getByPlaceholder('身份验证器 App 中的 6 位数字').fill(otp);
  }
  await page.getByRole('button', { name: '进入工作台' }).click();
}

test.describe.configure({ mode: 'serial' });

test('API is closed before anyone signs in', async ({ request }) => {
  expect((await request.get('/api/projects')).status()).toBe(401);
  const me = await (await request.get('/api/auth/me')).json();
  expect(me.needsSetup ?? me.setupRequired ?? true).toBeTruthy();
});

test('first run creates the admin through the setup screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('首次启用访问保护')).toBeVisible();
  // v2.18.3: a protected deployment's first admin needs the operator's one-time setup credential.
  await page.getByPlaceholder('部署时设置的 SURIA_V2_SETUP_TOKEN').fill('e2e-setup-token-not-for-production');
  await page.getByPlaceholder('例如：owner 或 admin').fill(ADMIN.username);
  await page.getByPlaceholder('至少 8 位，避免常见密码').fill(ADMIN.password);
  await page.getByPlaceholder('再次输入密码').fill(ADMIN.password);
  await page.getByRole('button', { name: '初始化工作台' }).click();
  await expect(page.locator('main')).toBeVisible();
  expect((await page.request.get('/api/projects')).status()).toBe(200);
});

test('wrong password is rejected, the right one signs in', async ({ page }) => {
  await signIn(page, ADMIN.username, 'not-the-password');
  await expect(page.getByPlaceholder('请输入密码')).toBeVisible();
  await expect(page.locator('form')).toContainText('用户名或密码错误');
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.locator('main')).toBeVisible();
});

test('a project-scoped account only sees its projects', async ({ page, browser }) => {
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.locator('main')).toBeVisible();
  const mk = async (slug: string) =>
    (await (await page.request.post('/api/projects', { data: { name: `范围-${slug}`, slug } })).json()).id as string;
  const allowed = await mk('scope-allowed');
  const hidden = await mk('scope-hidden');
  const created = await page.request.post('/api/workbench-users', {
    data: { ...PM, role: 'pm', projectIds: [allowed] },
  });
  expect(created.status(), await created.text()).toBe(201);

  const ctx = await browser.newContext();
  const pm = await ctx.newPage();
  await signIn(pm, PM.username, PM.password);
  await expect(pm.locator('main')).toBeVisible();
  const projects = (await (await pm.request.get('/api/projects')).json()).projects as Array<{ id: string }>;
  expect(projects.map(p => p.id)).toEqual([allowed]);
  expect((await pm.request.get(`/api/projects/${hidden}/requirements`)).status()).toBe(403);
  expect((await pm.request.get('/api/workbench-users')).status()).toBe(403);
  await pm.goto('/?tab=skills');
  await pm.getByRole('button',{name:'新增规则',exact:true}).click();
  const draft = pm.getByRole('dialog');
  await draft.getByLabel('草稿正文').fill('核对本项目验收需求');
  await expect(draft.getByRole('button',{name:'保存草稿'})).toBeDisabled();
  await draft.getByLabel('适用项目').selectOption(allowed);
  await draft.getByRole('button',{name:'保存草稿'}).click();
  await expect(draft.getByText('草稿已保存',{exact:true})).toBeVisible();
  const reader = { username: 'rule-reader',password:'Desk-Reader-2032' };
  const readerCreated = await page.request.post('/api/workbench-users',{data:{...reader,role:'designer',projectIds:[allowed]}});
  expect(readerCreated.ok(),await readerCreated.text()).toBeTruthy();
  const readerCtx = await browser.newContext();
  try {
    const view = await readerCtx.newPage();
    await signIn(view, reader.username, reader.password);
    await expect(view.locator('main')).toBeVisible();
    await view.goto('/?tab=skills');
    const builtin = view.getByText('核对发布范围',{exact:true});
    await builtin.click();
    await view.getByLabel('适用项目').selectOption(allowed);
    await expect(view.getByText('项目当前状态：继承全局规则')).toBeVisible();
    await expect(view.getByRole('button',{name:'新增规则',exact:true})).toHaveCount(0);
    await expect(view.getByLabel('项目专用草稿')).toHaveCount(0);
  } finally { await readerCtx.close(); }
  await ctx.close();
});

test('two-step verification enrols by QR code and is then required', async ({ page, browser }) => {
  await signIn(page, ADMIN.username, ADMIN.password);
  await expect(page.locator('main')).toBeVisible();
  await page.goto('/?tab=system');
  await page.getByRole('button', { name: '设置两步验证' }).click();
  const qr = page.getByRole('img', { name: /两步验证二维码/ });
  await expect(qr).toBeVisible();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(qr.locator('rect')).toHaveCSS('fill', 'rgb(255, 255, 255)');
    await expect(qr.locator('path')).toHaveCSS('fill', 'rgb(28, 25, 23)');
  }
  const secret = (await page.locator('code').filter({ hasText: /^[A-Z2-7 ]{16,}$/ }).first().innerText()).trim();
  await page.getByPlaceholder('App 显示的 6 位验证码').fill(totp(secret));
  await page.getByRole('button', { name: '验证并开启' }).click();
  await expect(page.getByRole('button', { name: '关闭两步验证' })).toBeVisible();

  const ctx = await browser.newContext();
  const again = await ctx.newPage();
  await signIn(again, ADMIN.username, ADMIN.password);
  await expect(again.getByPlaceholder('身份验证器 App 中的 6 位数字')).toBeVisible();
  await again.getByPlaceholder('身份验证器 App 中的 6 位数字').fill(totp(secret));
  await again.getByRole('button', { name: '进入工作台' }).click();
  await expect(again.locator('main')).toBeVisible();
  expect((await again.request.get('/api/projects')).status()).toBe(200);
  await ctx.close();
});
