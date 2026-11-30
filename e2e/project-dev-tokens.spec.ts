import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { DevTokenCreateResponse } from '@persim/shared';

type Issued = DevTokenCreateResponse;

async function project(request: APIRequestContext) {
  const slug = 'dev-handoff-' + crypto.randomUUID().slice(0, 8);
  const res = await request.post('/api/projects', { data: { name: slug, slug } });
  expect(res.ok()).toBeTruthy();
  return { id: (await res.json()).id as string, slug };
}

function settings(slug: string) { return '/?project=' + slug + '&tab=settings&section=dev'; }

async function signIn(page: Page, role: 'pm' | 'reviewer' = 'pm') {
  const username = 'token_' + role + '_' + crypto.randomUUID().slice(0, 8);
  const credentials = { username, password: 'Persim-Test-2026' };
  expect((await page.request.post('/api/workbench-users', { data: { ...credentials, role } })).ok()).toBeTruthy();
  expect((await page.request.post('/api/auth/login', { data: credentials })).ok()).toBeTruthy();
}

async function startIssue(page: Page, label: string) {
  await page.getByRole('button', { name: '生成开发令牌', exact: true }).click();
  await page.getByPlaceholder('例如：Cursor 前端 Agent 令牌').fill(label);
  await page.getByRole('button', { name: '立即生成' }).click();
}

async function issue(page: Page, label: string): Promise<Issued> {
  const response = page.waitForResponse(r => r.url().endsWith('/dev-tokens') && r.request().method() === 'POST');
  await startIssue(page, label);
  const res = await response;
  expect(res.status()).toBe(201);
  const issued: Issued = await res.json();
  await expect.poll(() => hasSecret(page, issued.token)).toBe(true);
  return issued;
}

function row(page: Page, item: Issued['item']) {
  return page.getByText(item.tokenPrefix + '••••••••', { exact: true }).locator('xpath=../../..');
}

async function revoke(page: Page, token: Issued['item']) {
  await row(page, token).getByRole('button', { name: '撤销', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '撤销令牌', exact: true }).click();
}

async function handoff(request: APIRequestContext, token: string) {
  const response = await request.get('/api/dev/handoff', { headers: { Authorization: 'Bearer ' + token } });
  return response.status();
}

async function hasSecret(page: Page, token: string) {
  return page.locator('body').evaluate((body, value) => body.textContent?.includes(value) ?? false, token);
}

test('revocation retires only the signed receipt and its handoff; same-name tokens keep distinct identities', async ({ page, request }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const first = await issue(page, '开发交接');
  const second = await issue(page, '开发交接');
  await expect.poll(() => hasSecret(page, first.token)).toBe(false);
  expect(await handoff(request, first.token)).toBe(200);
  expect(await handoff(request, second.token)).toBe(200);
  await revoke(page, first.item);
  await expect(row(page, first.item)).toContainText('已撤销');
  expect(await hasSecret(page, second.token)).toBe(true);
  expect(await handoff(request, first.token)).toBe(401);
  expect(await handoff(request, second.token)).toBe(200);
  await revoke(page, second.item);
  await expect(row(page, second.item)).toContainText('已撤销');
  expect(await hasSecret(page, second.token)).toBe(false);
  expect((await page.locator('pre').allTextContents()).filter(x => x.includes('<DEV_TOKEN>')).length).toBe(3);
  expect(await handoff(request, second.token)).toBe(401);
  expect((await page.request.get('/api/projects/' + p.id + '/contracts')).status()).toBe(200);
  await page.reload();
  await expect(row(page, second.item)).toContainText('已撤销');
  expect(await hasSecret(page, second.token)).toBe(false);
});

test('failed revocation rechecks the server before restoring a secret or showing a retry', async ({ page, request }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const issued = await issue(page, '迟到回执');
  const path = '/api/projects/' + p.id + '/dev-tokens';
  let committed = false, statusUnavailable = false;
  await page.route('**' + path, route => statusUnavailable
    ? route.fulfill({ status: 503, json: { error: '暂时无法核对令牌' } })
    : route.continue());
  await page.route('**' + path + '/*/revoke', async route => {
    if (committed) {
      expect((await route.fetch()).ok()).toBeTruthy();
      statusUnavailable = true;
    }
    return route.fulfill({ status: 503, json: { error: '未收到撤销回执' } });
  });
  await revoke(page, issued.item);
  await expect(page.getByText('未收到撤销回执', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '复制令牌', exact: true })).toBeVisible();
  expect(await handoff(request, issued.token)).toBe(200);
  committed = true;
  await revoke(page, issued.item);
  const error = page.getByRole('alert').filter({ hasText: '暂时无法核对令牌' });
  await expect(error).toBeVisible();
  expect(await hasSecret(page, issued.token)).toBe(false);
  statusUnavailable = false;
  await error.getByRole('button', { name: '重试' }).click();
  await expect(row(page, issued.item)).toContainText('已撤销');
  expect(await hasSecret(page, issued.token)).toBe(false);
  expect(await handoff(request, issued.token)).toBe(401);
});

test('copying an externally revoked token rechecks live authority before touching the clipboard', async ({ page, request }) => {
  const p = await project(request);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => { document.documentElement.dataset.copied = 'yes'; return Promise.resolve(); },
    } });
  });
  await signIn(page);
  await page.goto(settings(p.slug));
  const issued = await issue(page, '外部撤销');
  expect((await page.request.post('/api/projects/' + p.id + '/dev-tokens/' + issued.item.id + '/revoke', { data: {} })).ok()).toBeTruthy();
  await page.getByRole('button', { name: '复制 CLI 命令' }).click();
  await expect(row(page, issued.item)).toContainText('已撤销');
  expect(await hasSecret(page, issued.token)).toBe(false);
  expect(await page.locator('html').getAttribute('data-copied')).toBeNull();
});

test('archiving allows a PM to revoke an existing credential while a read-only member can only inspect it', async ({ page, request, browser, baseURL }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const issued = await issue(page, '归档交接');
  const context = await browser.newContext({ baseURL });
  try {
    const viewer = await context.newPage();
    await signIn(viewer, 'reviewer');
    await viewer.goto(settings(p.slug));
    await expect(row(viewer, issued.item)).toContainText('生效中');
    await expect(row(viewer, issued.item).getByRole('button', { name: '撤销' })).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: '生成开发令牌' })).toHaveCount(0);
    expect((await request.post('/api/projects/' + p.id + '/archive-readonly', { data: { archived: true } })).ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByText(/此项目已只读归档/)).toBeVisible();
    await expect(page.getByRole('button', { name: '生成开发令牌' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '添加代码仓库' })).toHaveCount(0);
    await revoke(page, issued.item);
    await expect(row(page, issued.item)).toContainText('已撤销');
    await viewer.getByRole('button', { name: '刷新令牌' }).click();
    await expect(row(viewer, issued.item)).toContainText('已撤销');
    expect(await handoff(request, issued.token)).toBe(401);
  } finally {
    await context.close();
  }
});

test('an issuance receipt arriving after project navigation cannot populate another project’s handoff', async ({ page, request }) => {
  const first = await project(request), next = await project(request);
  await signIn(page);
  await page.goto(settings(first.slug));
  const issued = Promise.withResolvers<Issued>();
  const release = Promise.withResolvers<void>();
  await page.route('**/api/projects/' + first.id + '/dev-tokens', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const res = await route.fetch();
    issued.resolve(await res.json());
    await release.promise;
    return route.fulfill({ response: res });
  });
  try {
    await startIssue(page, '只属于原项目');
    const data = await issued.promise;
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByTitle(first.slug, { exact: true }).first().click();
    await page.getByPlaceholder('快速切换项目...').fill(next.slug);
    await page.getByRole('button', { name: new RegExp(next.slug) }).click();
    await page.getByRole('button', { name: '项目设置', exact: true }).click();
    await page.getByRole('button', { name: '仓库与开发接入' }).click();
    const returned = page.waitForResponse(r => r.url().includes(first.id + '/dev-tokens') && r.request().method() === 'POST');
    release.resolve();
    await returned;
    await expect(page.getByText(/暂无开发接入令牌/)).toBeVisible();
    expect(await hasSecret(page, data.token)).toBe(false);
    await expect(page.getByText('只属于原项目', { exact: true })).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

test('a second workbench tab revokes the one-time disclosure without putting any secret into its list', async ({ page, request, context }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const issued = await issue(page, '跨标签交接');
  const manager = await context.newPage();
  await manager.goto(settings(p.slug));
  await expect(row(manager, issued.item)).toContainText('生效中');
  expect(await hasSecret(manager, issued.token)).toBe(false);
  await revoke(manager, issued.item);
  await expect(row(page, issued.item)).toContainText('已撤销');
  expect(await hasSecret(page, issued.token)).toBe(false);
});

test('losing project access erases the one-time secret even if a later metadata read succeeds', async ({ page, request }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const issued = await issue(page, '已收回权限');
  let forbidden = true;
  await page.route('**/api/projects/' + p.id + '/dev-tokens', route => forbidden
    ? route.fulfill({ status: 403, json: { error: '已失去项目访问权限' } }) : route.continue());
  await page.getByRole('button', { name: '刷新令牌' }).click();
  const error = page.getByRole('alert').filter({ hasText: '已失去项目访问权限' });
  await expect(error).toBeVisible();
  expect(await hasSecret(page, issued.token)).toBe(false);
  forbidden = false;
  await error.getByRole('button', { name: '重试' }).click();
  await expect(row(page, issued.item)).toContainText('生效中');
  expect(await hasSecret(page, issued.token)).toBe(false);
});

test('a signed issuance reply cannot reveal its credential after an intervening denial of project access', async ({ page, request }) => {
  const p = await project(request);
  await signIn(page);
  await page.goto(settings(p.slug));
  const created = Promise.withResolvers<Issued>();
  const release = Promise.withResolvers<void>();
  let denied = false;
  await page.route('**/api/projects/' + p.id + '/dev-tokens', async route => {
    if (route.request().method() === 'POST') {
      const res = await route.fetch();
      created.resolve(await res.json());
      await release.promise;
      return route.fulfill({ response: res });
    }
    if (denied) return route.fulfill({ status: 403, json: { error: '项目访问已收回' } });
    return route.continue();
  });
  try {
    await startIssue(page, '迟到的签发');
    const issued = await created.promise;
    await page.getByRole('button', { name: '取消', exact: true }).click();
    denied = true;
    await page.getByRole('button', { name: '刷新令牌' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '项目访问已收回' })).toBeVisible();
    denied = false;
    const reread = page.waitForResponse(r => r.url().endsWith('/dev-tokens') && r.request().method() === 'GET');
    release.resolve();
    await reread;
    await expect(row(page, issued.item)).toContainText('生效中');
    expect(await hasSecret(page, issued.token)).toBe(false);
  } finally {
    release.resolve();
  }
});

for (const legacy of [false, true]) {
  test((legacy ? 'legacy' : 'current') + ' signed handoff cannot be reused after switching to a different authorised PM', async ({ page, request }) => {
    const p = await project(request);
    await signIn(page);
    if (legacy) {
      await page.route('**/api/projects/' + p.id + '/dev-tokens', async route => {
        const res = await route.fetch();
        const data = await res.json();
        delete data.viewer;
        return route.fulfill({ response: res, json: data });
      });
    }
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: () => { document.documentElement.dataset.copied = 'yes'; return Promise.resolve(); },
      } });
    });
    await page.goto(settings(p.slug));
    const first = await issue(page, '首位签发人');
    if (legacy) expect(first.viewer).toBeUndefined();
    else {
      const session = await (await page.request.get('/api/auth/me')).json();
      expect(first.viewer).toEqual({ userId: session.user.id });
    }
    await page.getByRole('button', { name: '复制令牌', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-copied', 'yes');
    await page.locator('html').evaluate(el => { delete el.dataset.copied; });
    await signIn(page);
    await page.getByRole('button', { name: '复制 CLI 命令' }).click();
    await expect.poll(() => hasSecret(page, first.token)).toBe(false);
    expect(await page.locator('html').getAttribute('data-copied')).toBeNull();
    await expect(row(page, first.item)).toContainText('生效中');
    const second = await issue(page, '新签发人');
    expect(await hasSecret(page, second.token)).toBe(true);
    expect(await handoff(request, first.token)).toBe(200);
    expect(await handoff(request, second.token)).toBe(200);
  });
}

test('an account-free legacy workbench still delivers a locally issued receipt', async ({ page, request }) => {
  const p = await project(request);
  const fixture: Issued = { token: 'local-only-fixture-value', item: {
    id: 'local-token', projectId: p.id, label: '本地交接', track: 'product', tokenPrefix: 'local-prefix',
    revokedAt: null, lastUsedAt: null, createdAt: new Date().toISOString(),
  } };
  let created = false;
  await page.route('**/api/auth/me', route => route.fulfill({ json: { authenticated: false, user: null, needsSetup: true, authRequired: false } }));
  await page.route('**/api/projects/' + p.id + '/dev-tokens', route => {
    if (route.request().method() === 'POST') {
      created = true;
      return route.fulfill({ status: 201, json: fixture });
    }
    return route.fulfill({ json: { tokens: created ? [fixture.item] : [] } });
  });
  await page.goto(settings(p.slug));
  await issue(page, '本地交接');
  await expect(page.getByRole('button', { name: '复制令牌', exact: true })).toBeVisible();
});

test('mobile settings deep links reveal the current section without scrolling the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [section, label] of [['dev', '仓库与开发接入'], ['notifications', '通知规则']]) {
    await page.goto('/?project=persim-demo&tab=settings&section=' + section);
    const active = page.getByRole('button', { name: label, exact: true });
    await expect(active).toHaveAttribute('aria-current', 'page');
    await expect(active).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});
