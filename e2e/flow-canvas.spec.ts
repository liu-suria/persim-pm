import { expect, test, type APIRequestContext } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';
import { saveOneScreenDraftsViaMcp } from './support/v2-page';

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

test('主流程画布：两屏流程在评审站以流程画板呈现，可缩放、复位、跟随全局导航、切换单屏交互，评审成员无编辑入口', async ({ page, request, playwright, baseURL }) => {
  const project = await post(request, '/api/projects', { name: '画布验证', slug: 'canvas-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const screens = [];
  for (const title of ['接单列表', '签收确认']) {
    const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title, endpointId: endpoint.id });
    screens.push(pg);
  }
  await saveOneScreenDraftsViaMcp(request, playwright, baseURL, project.id, screens);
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
  const modes = page.getByRole('group', { name: '移动端原型视图' });
  await expect(modes).toBeVisible();
  await expect(page.getByText('2 步 · 2 屏')).toBeVisible();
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

  // The board layout is saved through workbench-only routes, so a review member on the frozen
  // release gets no quick edits or layout reset (editing is covered in the live preview below).
  await expect(page.getByRole('button', { name: '+ 入口' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '重置排布' })).toHaveCount(0);

  // The global navigation follows the chosen step.
  await page.getByTitle('展开右侧全局流程导航').click();
  const nav = page.locator('aside').filter({ has: page.getByRole('heading', { name: '全局流程导航' }) });
  await expect(nav).toBeVisible();
  await nav.getByTitle(/^点击定位：W-002-v1/).click();
  await expect(nav).toContainText('W-002-v1 · 签收确认');
  // The navigation pane lists the closing step too; fold it so the view checks below see the board only.
  await nav.getByTitle('收起全局导航').click();
  await expect(nav).toHaveCount(0);

  await modes.getByRole('button', { name: '单屏交互' }).click();
  await expect(page.getByText('流程闭环终点')).toHaveCount(0);
  // The mode switch keeps the page being reviewed (the first screen); check the prototype itself, not
  // a neighbour's title on the next-screen button.
  const single = page.locator('iframe[data-prototype-frame="' + screens[0].id + '"]').filter({ visible: true }).first();
  await expect(single.contentFrame().locator('main')).toHaveText('接单列表');
  await modes.getByRole('button', { name: '流程画板' }).click();
  // A hidden copy of the closing marker can sit in the DOM beside the visible board; count the visible one.
  await expect(page.getByText('流程闭环终点').filter({ visible: true })).toHaveCount(1);
});

test('主流程画布：工作台编辑者在实时预览添加入口框（连向首屏）与判断菱形，画布显示并保存到流程', async ({ page, request, playwright, baseURL }) => {
  const project = await post(request, '/api/projects', { name: '画布编辑', slug: 'canvas-edit-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title: '接单列表', endpointId: endpoint.id });
  await saveOneScreenDraftsViaMcp(request, playwright, baseURL, project.id, [pg]);
  const boards = base + '/requirements/' + req.id + '/flows';
  await post(request, boards, { title: '签收流程', endpointId: endpoint.id, nodes: [{ pageId: pg.id }] });
  await confirmAllAndPublish(request, project.id);

  await page.setViewportSize({ width: 1440, height: 900 });
  // Quick edits save through workbench-only routes, so they are made in the workbench's live preview
  // (a local workbench without sign-in), not by a review member on the frozen release.
  await page.goto('/preview/' + project.slug + '?view=requirements&req=' + req.id + '&page=' + pg.id);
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

test('主流程画布：选中入口框后手动连线到首屏，拖动保存坐标，重置排布清除坐标', async ({ page, request, playwright, baseURL }) => {
  const project = await post(request, '/api/projects', { name: '画布连线', slug: 'canvas-link-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后签收', initialPrdMarkdown: '# 售后签收' });
  const endpoint = await post(request, base + '/endpoints', { name: '师傅端', kind: 'miniprogram', code: 'worker', codePrefix: 'W' });
  const pg = await post(request, '/api/requirements/' + req.id + '/pages', { title: '接单列表', endpointId: endpoint.id });
  await saveOneScreenDraftsViaMcp(request, playwright, baseURL, project.id, [pg]);
  const boards = base + '/requirements/' + req.id + '/flows';
  await post(request, boards, { title: '签收流程', endpointId: endpoint.id, nodes: [{ pageId: pg.id }] });
  await confirmAllAndPublish(request, project.id);
  const entryOf = async () => {
    const flow = await readFlow(request, boards);
    const entry = flow.all.find(n => n.nodeKind === 'entry' && n.nodeLabel === '消息推送');
    const screen = flow.all.find(n => n.pageId === pg.id);
    return { flow, entry, screen };
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  // Quick edits save through workbench-only routes, so they are made in the workbench's live preview
  // (a local workbench without sign-in), not by a review member on the frozen release.
  await page.goto('/preview/' + project.slug + '?view=requirements&req=' + req.id + '&page=' + pg.id);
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
  const before = await entryOf();
  await page.getByRole('button', { name: '重置排布' }).click();
  await expect.poll(async () => {
    const { flow } = await entryOf();
    return flow.all.every(n => n.posX == null && n.posY == null);
  }).toBe(true);
  // Resetting clears coordinates only: the same entry, screen and link are still there.
  const after = await entryOf();
  expect(after.entry?.id).toBe(before.entry?.id);
  expect(after.screen?.id).toBe(before.screen?.id);
  expect(after.flow.all.map(n => n.id).sort()).toEqual(before.flow.all.map(n => n.id).sort());
  expect(after.flow.edges ?? []).toContainEqual(
    expect.objectContaining({ sourceNodeId: before.entry!.id, targetNodeId: before.screen!.id, conditionLabel: '有新单' }),
  );
});
