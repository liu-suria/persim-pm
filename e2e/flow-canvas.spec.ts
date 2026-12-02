import { expect, test, type APIRequestContext } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

async function post(request: APIRequestContext, url: string, data: Record<string, unknown>) {
  const res = await request.post(url, { data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

type SavedNode = { id: string; pageId?: string | null; nodeKind?: string; nodeLabel?: string; posX?: number | null; posY?: number | null; branches?: SavedNode[] };
type SavedFlow = { nodes: SavedNode[]; edges?: Array<{ sourceNodeId: string; targetNodeId: string; conditionLabel?: string }> };
const flatten = (nodes: SavedNode[]): SavedNode[] => nodes.flatMap(n => [n, ...flatten(n.branches ?? [])]);
async function readFlow(request: APIRequestContext, boards: string): Promise<SavedFlow & { all: SavedNode[] }> {
  const flow = ((await (await request.get(boards)).json()).flows as SavedFlow[])[0];
  return { ...flow, all: flatten(flow.nodes) };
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

test('主流程画布：可编辑成员添加入口框（连向首屏）与判断菱形，画布显示并保存到流程', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '画布编辑', slug: 'canvas-edit-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title: '接单列表', endpointId: endpoint.id });
  const path = '/api/drafts/page_html/' + pg.id;
  const draft = await (await request.get(path)).json();
  expect((await request.put(path, { data: { content: '<html><body>接单</body></html>', expectedRevision: draft.revision } })).ok()).toBeTruthy();
  const boards = base + '/requirements/' + req.id + '/flows';
  await post(request, boards, { title: '签收流程', endpointId: endpoint.id, nodes: [{ pageId: pg.id }] });
  await confirmAllAndPublish(request, project.id);
  const password = 'Canvas-Editor-2468!';
  await post(request, base + '/members', { username: 'canvas-editor', role: 'pm', password });
  await post(page.request, base + '/review-login', { username: 'canvas-editor', password });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?mode=formal-review&projectId=' + project.slug + '&view=requirements&req=' + req.id + '&page=' + pg.id);
  await page.getByRole('button', { name: '+ 入口' }).click();
  await page.getByPlaceholder('入口名称（如：首页 Banner / 服务包）').fill('首页 Banner');
  const target = page.locator('select').filter({ has: page.locator('option', { hasText: '暂不连线' }) });
  const firstScreen = await target.locator('option').nth(1).getAttribute('value');
  await target.selectOption(firstScreen!);
  await page.getByRole('button', { name: '添加到流程图' }).click();
  await expect(page.getByText('首页 Banner').first()).toBeVisible();

  await page.getByRole('button', { name: '+ 判断 ◇' }).click();
  await page.getByPlaceholder('判断问题（如：是否有默认地址？）').fill('是否已签收？');
  await page.keyboard.press('Enter');
  await expect(page.getByText('是否已签收？').first()).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /失败|错误/ })).toHaveCount(0);

  const flow = await readFlow(request, boards);
  const entryNode = flow.all.find(n => n.nodeKind === 'entry' && n.nodeLabel === '首页 Banner');
  const decisionNode = flow.all.find(n => n.nodeKind === 'decision' && n.nodeLabel === '是否已签收？');
  const screenNode = flow.all.find(n => n.pageId === pg.id);
  expect(entryNode && decisionNode && screenNode, JSON.stringify(flow)).toBeTruthy();
  expect(flow.edges ?? []).toContainEqual(expect.objectContaining({ sourceNodeId: entryNode!.id, targetNodeId: screenNode!.id }));
});

test('主流程画布：选中入口框后手动连线到首屏，拖动保存坐标，重置排布清除坐标', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '画布连线', slug: 'canvas-link-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title: '接单列表', endpointId: endpoint.id });
  const path = '/api/drafts/page_html/' + pg.id;
  const draft = await (await request.get(path)).json();
  expect((await request.put(path, { data: { content: '<html><body>接单</body></html>', expectedRevision: draft.revision } })).ok()).toBeTruthy();
  const boards = base + '/requirements/' + req.id + '/flows';
  await post(request, boards, { title: '签收流程', endpointId: endpoint.id, nodes: [{ pageId: pg.id }] });
  await confirmAllAndPublish(request, project.id);
  const password = 'Canvas-Linker-2468!';
  await post(request, base + '/members', { username: 'canvas-linker', role: 'pm', password });
  await post(page.request, base + '/review-login', { username: 'canvas-linker', password });
  const entryOf = async () => {
    const flow = await readFlow(request, boards);
    const entry = flow.all.find(n => n.nodeKind === 'entry' && n.nodeLabel === '消息推送');
    const screen = flow.all.find(n => n.pageId === pg.id);
    return { flow, entry, screen };
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?mode=formal-review&projectId=' + project.slug + '&view=requirements&req=' + req.id + '&page=' + pg.id);
  await page.getByRole('button', { name: '+ 入口' }).click();
  await page.getByPlaceholder('入口名称（如：首页 Banner / 服务包）').fill('消息推送');
  await page.getByRole('button', { name: '添加到流程图' }).click();
  const entry = page.getByTitle('消息推送', { exact: true });
  await expect(entry).toBeVisible();

  // Select the entry box, open its link editor and link it to the first screen with a condition.
  await entry.click();
  await page.getByRole('button', { name: '连线', exact: true }).click();
  const targetSelect = page.getByLabel('目标节点');
  const options = await targetSelect.locator('option').allTextContents();
  const screenOption = options.find(o => o.includes('接单列表') || o.includes('W-001'));
  expect(screenOption, options.join(' | ')).toBeTruthy();
  await targetSelect.selectOption({ label: screenOption! });
  await page.getByPlaceholder('条件（如：有 / 无）').fill('有新单');
  await page.getByRole('button', { name: '添加连线' }).click();
  await expect.poll(async () => {
    const { flow, entry, screen } = await entryOf();
    return (flow.edges ?? []).some(e => e.sourceNodeId === entry?.id && e.targetNodeId === screen?.id && e.conditionLabel === '有新单');
  }).toBe(true);

  // Drag the entry box: the new position is saved; resetting the layout clears it.
  await page.getByRole('button', { name: '连线', exact: true }).click();
  const box = (await entry.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => {
    const { entry } = await entryOf();
    return typeof entry?.posX === 'number' && typeof entry?.posY === 'number';
  }).toBe(true);
  await page.getByRole('button', { name: '重置排布' }).click();
  await expect.poll(async () => {
    const { flow } = await entryOf();
    return flow.all.every(n => n.posX == null && n.posY == null);
  }).toBe(true);
});
