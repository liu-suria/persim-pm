import { confirmAllAndPublish } from './support/release';
import { issueDevToken } from './support/dev-token';
import { expect, test } from '@playwright/test';

const SLUG = 'persim-demo';
const PASSWORD = 'Password123!';
const API = 'http://127.0.0.1:4300';

const variantHtml = (label: string, color: string) =>
  `<!doctype html><html><body style="margin:0;background:${color};font:24px sans-serif"><h1>主视觉 ${label}</h1></body></html>`;

// v2.7.13: the 2–3 draft hero visuals from "先出 2~3 版主视觉小样" are compared side by side
// on the review site, and a reviewer's preference is stored as a page annotation.
test('a reviewer compares draft hero visuals side by side and records a preference', async ({
  page,
  request,
  playwright,
  baseURL,
}) => {
  const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  const pid = projects.find(p => p.slug === SLUG)!.id;
  await request.post(`/api/projects/${pid}/members`, {
    data: { username: 'e2e_hero', displayName: '主视觉评审', role: 'pm', scopeType: 'project', password: PASSWORD },
  });
  const reviewData = await (await request.get(`/api/projects/${pid}/review-data?lite=1`)).json();
  // A seeded requirement with a PRD: releases carry confirmed requirements only, and other specs may
  // add empty requirements first.
  const listed = await (await request.get(`/api/projects/${pid}/requirements`)).json();
  const seeded = (Array.isArray(listed) ? listed : listed.requirements) as Array<{ id: string; code: string }>;
  const requirementId = (seeded.find(r => r.code === 'REQ-001') ?? (reviewData.requirements as Array<{ id: string }>)[0]).id;

  // The AI delivers the variants as sub-screens of one page (style-a/b/c.html), via MCP.
  const token = await issueDevToken(request, playwright, baseURL, pid, { track: 'product', label: 'e2e-hero' });
  const mcp = await playwright.request.newContext({ baseURL: API, extraHTTPHeaders: { authorization: `Bearer ${token}` } });
  const created = await mcp.post('/mcp', {
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'create_or_update_page',
        arguments: {
          projectId: pid,
          requirementId,
          code: 'E2E-HERO',
          title: '首屏主视觉小样',
          entryFile: 'style-a.html',
          content: variantHtml('A', '#fde68a'),
          entries: [
            { code: 'STYLE-A', title: '风格 A · 暖色', file: 'style-a.html', html: variantHtml('A', '#fde68a') },
            { code: 'STYLE-B', title: '风格 B · 冷色', file: 'style-b.html', html: variantHtml('B', '#bfdbfe') },
            { code: 'STYLE-C', title: '风格 C · 极简', file: 'style-c.html', html: variantHtml('C', '#e5e7eb') },
          ],
        },
      },
    },
  });
  const rpc = await created.json();
  expect(rpc.result?.isError, JSON.stringify(rpc)).toBeFalsy();
  const pageId = (JSON.parse(rpc.result.content[0].text).page?.id ?? JSON.parse(rpc.result.content[0].text).pageId) as string;
  expect(pageId).toBeTruthy();
  await mcp.dispose();
  // The formal review site serves the activated release snapshot.
  await confirmAllAndPublish(request, pid, 'e2e hero');

  await page.goto(`/?mode=formal-review&projectId=${SLUG}`);
  await page.getByPlaceholder('请输入账号').fill('e2e_hero');
  await page.getByPlaceholder('请输入密码').fill(PASSWORD);
  await page.getByPlaceholder('请输入密码').press('Enter');
  await expect(page).toHaveURL(/view=home/);

  await page.goto(`/?mode=formal-review&projectId=${SLUG}&view=pages&page=${pageId}`);
  await page.getByRole('button', { name: '主视觉小样对比 (3)' }).click();

  const dialog = page.getByRole('dialog', { name: '主视觉小样对比' });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/compare=hero/);
  const cards = dialog.getByTestId('hero-variant-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText('方案 A');
  await expect(cards.nth(2)).toContainText('style-c.html');

  // Equal scale: every variant frame is laid out at the same size.
  const frames = dialog.locator('iframe');
  await expect(frames).toHaveCount(3);
  const boxes = await Promise.all([0, 1, 2].map(i => frames.nth(i).boundingBox()));
  for (const box of boxes) {
    expect(box).not.toBeNull();
    expect(Math.abs(box!.width - boxes[0]!.width)).toBeLessThan(1);
    expect(Math.abs(box!.height - boxes[0]!.height)).toBeLessThan(1);
  }

  await dialog.getByRole('button', { name: '选择方案 B为首选' }).click();
  await dialog.getByPlaceholder(/补充说明（可选）/).fill('冷色更贴近品牌，按钮再加粗');
  await dialog.getByRole('button', { name: '提交首选' }).click();
  await expect(page.getByText('已记录首选：方案 B')).toBeVisible();
  await expect(cards.nth(1)).toContainText('我的选择');
  await expect(cards.nth(1)).toContainText('1 人首选');
  await expect(dialog.getByLabel('已记录的首选')).toContainText('主视觉评审 首选 方案 B：冷色更贴近品牌，按钮再加粗');

  // The workbench reads the same record from the page's annotations.
  const annotations = (await (await request.get(`/api/projects/${pid}/annotations?pageId=${pageId}`)).json())
    .annotations as Array<{ category: string; entryName: string; content: string; authorName: string }>;
  const pick = annotations.find(a => a.category === 'style_pick');
  expect(pick).toMatchObject({ entryName: 'style-b.html', authorName: '主视觉评审' });
  expect(pick!.content).toContain('首选「方案 B」');

  // The link with ?compare=hero reopens the comparison; Escape closes it.
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(cards.nth(1).getByRole('button', { name: '选择方案 B为首选' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/compare=hero/);
});
