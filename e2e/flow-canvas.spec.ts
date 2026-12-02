import { expect, test, type APIRequestContext } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

async function post(request: APIRequestContext, url: string, data: Record<string, unknown>) {
  const res = await request.post(url, { data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

test('主流程画布：两屏流程在评审站以真机流程图呈现，可缩放、复位、切换屏旁批注视图', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '画布验证', slug: 'canvas-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const screens = [];
  for (const title of ['接单列表', '签收确认']) {
    const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title, endpointId: endpoint.id });
    const path = '/api/drafts/page_html/' + pg.id;
    const draft = await (await request.get(path)).json();
    expect((await request.put(path, { data: { content: '<html><body>' + title + '</body></html>', expectedRevision: draft.revision } })).ok()).toBeTruthy();
    screens.push(pg);
  }
  await post(request, base + '/requirements/' + req.id + '/flows', {
    title: '签收流程', endpointId: endpoint.id,
    nodes: [{ pageId: screens[0].id }, { pageId: screens[1].id }],
  });
  await confirmAllAndPublish(request, project.id);
  const password = 'Canvas-Review-2468!';
  await post(request, base + '/members', { username: 'canvas-reader', role: 'pm', password });
  await post(page.request, base + '/review-login', { username: 'canvas-reader', password });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?mode=formal-review&projectId=' + project.slug + '&view=requirements&req=' + req.id + '&page=' + screens[0].id);
  const modes = page.getByRole('group', { name: '流程视图模式' });
  await expect(modes).toBeVisible();
  await expect(page.getByText('2 主步骤 · 2 屏')).toBeVisible();
  await expect(page.getByText(/W-001-v1\s*接单列表/).first()).toBeVisible();
  await expect(page.getByText(/W-002-v1\s*签收确认/).first()).toBeVisible();
  await expect(page.getByText('流程闭环终点')).toBeVisible();

  // Zoom steps by 10 between 40% and 150%; the middle button resets to 100%.
  const reset = page.getByTitle('重置为 100%');
  await expect(reset).toHaveText('100%');
  await page.getByTitle('放大画布').click();
  await expect(reset).toHaveText('110%');
  for (let i = 0; i < 7; i++) await page.getByTitle('缩小画布').click();
  await expect(reset).toHaveText('40%');
  await expect(page.getByTitle('缩小画布')).toBeDisabled();
  await reset.click();
  await expect(reset).toHaveText('100%');

  // A member who may edit gets the quick-edit actions on the flowchart view only.
  await expect(page.getByRole('button', { name: '+ 入口' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重置排布' })).toBeVisible();

  // The global navigation follows the chosen step.
  const nav = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: '全局流程导航' }) });
  await expect(nav).toContainText('1/2');
  await nav.getByRole('button', { name: /2 W-002-v1/ }).click();
  await expect(nav).toContainText('2/2');
  await expect(nav).toContainText('W-002-v1 · 签收确认');

  await modes.getByRole('button', { name: '屏旁批注' }).click();
  await expect(page.getByRole('button', { name: '+ 入口' })).toHaveCount(0);
  await expect(page.getByText(/签收确认/).first()).toBeVisible();
  await modes.getByRole('button', { name: '真机流程图' }).click();
  await expect(page.getByRole('button', { name: '+ 入口' })).toBeVisible();
});
