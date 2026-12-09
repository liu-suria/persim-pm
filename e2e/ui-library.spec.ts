import { expect, test, type APIRequestContext } from '@playwright/test';

const SLUG = 'persim-demo';

async function ids(request: APIRequestContext) {
  const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  const pid = projects.find(p => p.slug === SLUG)!.id;
  const libs = (await (await request.get(`/api/projects/${pid}/ui-libraries`)).json()).endpoints as Array<{
    endpoint: { id: string; name: string; kind: string };
  }>;
  const admin = libs.find(l => l.endpoint.kind === 'desktop')!.endpoint;
  return { pid, admin };
}

// v2.15 project UI template library: create → edit with live preview → publish → export → re-import.
test.describe('UI template library', () => {
  test('creates from the starter pack, previews with the endpoint theme and publishes', async ({ page, request }) => {
    const { pid, admin } = await ids(request);
    await page.goto(`/?project=${SLUG}&tab=settings&section=ui-library`);
    await page.getByRole('tab', { name: new RegExp(admin.name) }).click();
    await page.getByRole('button', { name: '创建界面库' }).click();
    await expect(page.getByText('未发布，AI 暂不使用')).toBeVisible();

    await page.getByRole('button', { name: /筛选栏/ }).click();
    const frame = page.frameLocator('iframe[title="控件预览"]');
    await expect(frame.getByRole('button', { name: '查询' })).toBeVisible();
    // The preview uses the endpoint theme: the primary button is painted with --ui-primary.
    const kit = await (await request.get(`/api/projects/${pid}/style-kit`)).json();
    const primary = kit.endpoints.find((e: { endpoint: { id: string } }) => e.endpoint.id === admin.id).styleKit.tokens.primary as string;
    const bg = await frame.getByRole('button', { name: '查询' }).evaluate(el => getComputedStyle(el).backgroundColor);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(primary.slice(i, i + 2), 16));
    expect(bg).toBe(`rgb(${r}, ${g}, ${b})`);

    // A raw colour is rejected with a located message and nothing is saved.
    const purpose = page.getByLabel('用途');
    await purpose.fill('列表页顶部筛选');
    await expect(page.getByLabel('专属 CSS 样式')).toHaveCount(0);
    await page.getByRole('button', { name: /开发者源码 HTML/ }).click();
    await page.getByLabel('专属 CSS 样式').fill('.x { color: #ff0000; }');
    await page.getByRole('button', { name: '保存草稿' }).click();
    await expect(page.getByRole('alert')).toContainText('写死的颜色');
    await page.getByLabel('专属 CSS 样式').fill('.x { color: var(--ui-danger); }');
    await page.getByRole('button', { name: '保存草稿' }).click();
    await expect(page.getByText('已保存草稿')).toBeVisible();

    await page.getByRole('button', { name: '发布 v1' }).click();
    await page.getByRole('textbox').last().fill('首版');
    await page.getByRole('button', { name: '发布', exact: true }).click();
    await expect(page.getByText('v1 生效中').first()).toBeVisible();

    await page.getByRole('button', { name: '一键补全标准控件' }).click();
    await expect(page.getByText('标准业务控件与场景页已全部齐备，无需补全')).toBeVisible();
    await expect(page.getByText(/AI 自运转协同就绪度/)).toBeVisible();

    const exported = await (await request.get(`/api/projects/${pid}/endpoints/${admin.id}/ui-library/export?version=1`)).json();
    expect(exported.version).toBe(1);
    expect(exported.components.find((c: { code: string }) => c.code === 'admin.filter-bar').css).toContain('var(--ui-danger)');
    const dry = await request.post(`/api/projects/${pid}/endpoints/${admin.id}/ui-library/import`, {
      data: { document: exported, mode: 'replace', dryRun: true }
    });
    expect(dry.ok()).toBeTruthy();
    const report = (await dry.json()).report;
    expect(report.added).toEqual([]);
    expect(report.updated).toEqual([]);
    expect(report.removed).toEqual([]);
  });
});

test('renders the endpoint atomic control library with live palette and endpoint switching', async ({ page }) => {
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: '端级原子控件库', exact: true }).click();
  await expect(page.getByText('端级原子控件库（移动端 + PC 管理后台共 14 类标准控件）')).toBeVisible();
  await expect(page.getByText('顶部导航栏')).toBeVisible();
  await expect(page.getByText('下划线标签栏')).toBeVisible();
  await page.getByRole('button', { name: '移动端 APP' }).click();
  await expect(page.getByText('无胶囊')).toBeVisible();
});

test('a deep-linked library tab stays in view when the header narrows without scrolling the page', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?project=persim-demo&tab=settings&section=ui-library');
  const tab = page.getByRole('tab', { name: '界面模板库', exact: true });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const inStrip = () => tab.evaluate(el => {
    const item = el.getBoundingClientRect();
    const strip = el.parentElement!.getBoundingClientRect();
    return item.left >= strip.left - 1 && item.right <= strip.right + 1;
  });
  expect(await inStrip()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(inStrip).toBe(true);
  await page.reload();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(inStrip).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
