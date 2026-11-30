import { confirmAllAndPublish } from './support/release';
import { issueDevToken } from './support/dev-token';
import { expect, test, type APIRequestContext } from '@playwright/test';

const SLUG = 'persim-demo';
const PASSWORD = 'Password123!';

async function projectId(request: APIRequestContext): Promise<string> {
  const list = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  return list.find(p => p.slug === SLUG)!.id;
}

// v2.7.10: review-site flows beyond login — annotations, guest links, dev tokens.
test.describe('review site collaboration', () => {
  test('a member annotates a page and replies; the workbench sees the thread', async ({ request, playwright, baseURL }) => {
    const pid = await projectId(request);
    await request.post(`/api/projects/${pid}/members`, {
      data: { username: 'e2e_reviewer', displayName: '评审员', role: 'pm', password: PASSWORD },
    });
    const pages = (await (await request.get(`/api/projects/${pid}/review-data`)).json()).pages as Array<{ id: string }>;

    const member = await playwright.request.newContext({ baseURL });
    expect((await member.post(`/api/projects/${pid}/review-login`, { data: { username: 'e2e_reviewer', password: PASSWORD } })).status()).toBe(200);
    const created = await member.post(`/api/projects/${pid}/annotations`, {
      data: { content: 'E2E 批注：按钮文案需改为「立即预约」', pageId: pages[0].id, targetType: 'prototype', xPct: 40, yPct: 60 },
    });
    expect(created.status()).toBe(201);
    const ann = await created.json();
    const annId = ann.annotation?.id ?? ann.id;
    const reply = await member.post(`/api/projects/${pid}/annotations/${annId}/comments`, { data: { content: '已确认' } });
    expect([200, 201]).toContain(reply.status());
    await member.dispose();

    const list = await (await request.get(`/api/projects/${pid}/annotations`)).text();
    expect(list).toContain('立即预约');
  });

  test('a passcode-protected guest link only opens with the right passcode', async ({ request, playwright, baseURL }) => {
    const pid = await projectId(request);
    const link = await (await request.post(`/api/projects/${pid}/guest-links`, { data: { label: 'E2E 访客', passcode: '8642', scopeType: 'project' } })).json();
    const path = (link.sharePath ?? link.link?.sharePath) as string;
    expect(path).toMatch(/^\/guest\//);

    const guest = await playwright.request.newContext({ baseURL });
    const gate = await guest.get(path);
    expect(gate.status()).toBe(200);
    expect(await gate.text()).toMatch(/口令|密码|passcode/i);
    // The e2e server runs with workbench auth off, so check the guest session itself.
    const before = await (await guest.get(`/api/projects/${pid}/review-data`)).json();
    expect(before.guestSession ?? null).toBeNull();
    const bad = await guest.post(`${path}/verify`, { form: { passcode: '0000' }, maxRedirects: 0 });
    expect(bad.status()).not.toBe(302);
    const ok = await guest.post(`${path}/verify`, { data: { passcode: '8642' }, maxRedirects: 0 });
    expect(ok.status()).toBe(302);
    const after = await (await guest.get(`/api/projects/${pid}/review-data`)).json();
    expect(after.guestSession).toBeTruthy();
    await guest.dispose();
  });

  test('a dev token reads the handoff with the project vocabulary', async ({ request, playwright, baseURL }) => {
    const pid = await projectId(request);
    const token = await issueDevToken(request, playwright, baseURL, pid, { label: 'e2e-agent', track: 'frontend' });
    const agent = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${token}` } });
    const handoff = await agent.get('/api/dev/handoff');
    expect(handoff.status()).toBe(200);
    const body = await handoff.json();
    expect(body.vocabulary.pageStatuses.some((s: { key: string }) => s.key === 'testing')).toBe(true);
    const anon = await playwright.request.newContext({ baseURL });
    expect((await anon.get('/api/dev/handoff')).status()).toBe(401);
    await agent.dispose();
    await anon.dispose();
  });
});

// v2.7.14: 按需求 groups start collapsed, toggle from the header, and open for deep links.
test.describe('review site requirements tree', () => {
  test('a deep link opens its requirement group and the tree behaves as an accordion', async ({ page, request }) => {
    const pid = await projectId(request);
    await request.post(`/api/projects/${pid}/members`, {
      data: { username: 'e2e_req_tree', displayName: '需求树', role: 'pm', password: PASSWORD },
    });
    await confirmAllAndPublish(request, pid);
    const data = await (await request.get(`/api/projects/${pid}/review-data`)).json();
    const reqs = data.requirements as Array<{ id: string; code: string }>;
    const pages = data.pages as Array<{ id: string; requirementId: string }>;

    await page.goto(`/?mode=formal-review&projectId=${SLUG}`);
    await page.getByPlaceholder('请输入账号').fill('e2e_req_tree');
    await page.getByPlaceholder('请输入密码').fill(PASSWORD);
    await page.getByPlaceholder('请输入密码').press('Enter');
    await expect(page).toHaveURL(/view=home/);

    // Deep link to a page: only its requirement opens.
    const target = pages.find(p => reqs.some(r => r.id === p.requirementId))!;
    const owner = reqs.find(r => r.id === target.requirementId)!;
    await page.goto(`/?mode=formal-review&projectId=${SLUG}&view=requirements&page=${target.id}`);
    const sidebar = page.locator('aside').first();
    const groups = sidebar.getByTestId('review-req-group');
    await expect(groups.first()).toBeVisible();
    await expect(sidebar.locator(`[data-testid="review-req-group"][data-req-code="${owner.code}"]`)).toHaveAttribute('data-expanded', 'true');
    await expect(sidebar.locator('[data-testid="review-req-group"][data-expanded="true"]')).toHaveCount(1);

    const group = sidebar.locator(`[data-req-code="${owner.code}"]`);
    const deepLink = page.url();
    await group.locator('button[aria-expanded]').click({ button: 'right' });
    await expect(page.getByRole('menu', { name: '修改需求状态' })).toBeVisible();
    await page.keyboard.press('Escape');
    const pageAction = group.getByRole('button', {name: /^修改.+的状态$/}).last();
    await pageAction.focus();
    await pageAction.press('Enter');
    await expect(page.getByRole('menu', { name: '修改页面状态' })).toBeVisible();
    expect(page.url()).toBe(deepLink);
    await page.keyboard.press('Escape');

    // Opening another group closes the deep-linked one (one open at a time).
    const other = sidebar.locator('[data-testid="review-req-group"]').filter({ hasNot: page.locator(`[data-req-code="${owner.code}"]`) });
    const otherGroup = sidebar.locator(`[data-testid="review-req-group"]:not([data-req-code="${owner.code}"])`).first();
    const header = otherGroup.locator('button[aria-expanded]').first();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar.locator(`[data-testid="review-req-group"][data-req-code="${owner.code}"]`)).toHaveAttribute('data-expanded', 'false');
    await expect(sidebar.locator('[data-testid="review-req-group"][data-expanded="true"]')).toHaveCount(1);
  });
});
