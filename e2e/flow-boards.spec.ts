import { confirmAllAndPublish } from './support/release';
import { expect, test, type APIRequestContext } from '@playwright/test';
async function post(request: APIRequestContext, url: string, data: Record<string, unknown>) {
  const res = await request.post(url, { data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}
async function setup(request: APIRequestContext) {
  const project = await post(request, '/api/projects', { name: '流程校验', slug: 'board-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '售后核对', initialPrdMarkdown: '# 确认签收' });
  const endpoint = await post(request, base + '/endpoints', {
    name: '移动端',
    kind: 'miniprogram',
    code: 'mobile',
    codePrefix: 'M',
  });
  const screen = await post(request, '/api/requirements/' + req.id + '/pages', {
    title: '确认签收',
    endpointId: endpoint.id,
  });
  return { project, base, req, endpoint, screen, boards: base + '/requirements/' + req.id + '/flows' };
}

test('mobile blueprint navigation, incremental conflict resolution, binding and archived reading', async ({
  page,
  request,
}) => {
  const { project, req, base, boards } = await setup(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?project=' + project.id);
  await page.getByRole('button', { name: '菜单', exact: true }).click();
  await page.getByRole('button', { name: '主流程库', exact: true }).click();
  await page.getByLabel('新建主流程名称').fill('售后处理');
  await page.getByRole('button', { name: '创建主流程' }).click();
  const card = page.getByRole('region', { name: '项目主流程 售后处理' });
  await card.getByRole('button', { name: '编辑主流程' }).click();
  await card.getByLabel('主流程名称', { exact: true }).fill('我的流程');
  const blueprint = (await (await request.get(base + '/project-flows')).json()).projectFlows[0];
  expect(
    (
      await request.put(base + '/project-flows/' + blueprint.id, {
        data: { expectedUpdatedAt: blueprint.updatedAt, description: '同事补充' },
      })
    ).ok(),
  ).toBeTruthy();
  await card.getByRole('button', { name: '保存', exact: true }).click();
  await expect(card.getByText(/最新内容.*同事补充/)).toBeVisible();
  await expect(card.getByLabel('主流程名称', { exact: true })).toHaveValue('我的流程');
  await card.getByRole('button', { name: '基于最新版本继续编辑' }).click();
  const payload = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith(blueprint.id));
  await card.getByRole('button', { name: '保存', exact: true }).click();
  expect(Object.keys((await payload).postDataJSON()).sort()).toEqual(['expectedUpdatedAt', 'title']);
  const saved = page.getByRole('region', { name: '项目主流程 我的流程' });
  await expect(saved.getByText('同事补充')).toBeVisible();
  await saved.getByLabel('绑定到需求').selectOption(req.id);
  await saved.getByRole('button', { name: '绑定', exact: true }).click();
  await saved.getByRole('button', { name: /售后核对/ }).click();
  await expect(page.getByRole('region', { name: '流程编排' })).toBeVisible();
  const board = (await (await request.get(boards)).json()).flows[0];
  await expect(page).toHaveURL(new RegExp('flow=' + board.id));
  await page.reload();
  const title = page.getByLabel('流程标题', { exact: true });
  await title.fill('本地标题');
  expect(
    (
      await request.put(boards + '/' + board.id, {
        data: { expectedUpdatedAt: board.updatedAt, description: '远端说明' },
      })
    ).ok(),
  ).toBeTruthy();
  await page.getByRole('button', { name: '保存编排' }).click();
  await expect(page.getByText(/最新标题.*远端说明/)).toBeVisible();
  await expect(title).toHaveValue('本地标题');
  await page.getByRole('button', { name: '基于最新版本继续编辑' }).click();
  await expect(page.getByLabel('流程说明', { exact: true })).toHaveValue('远端说明');
  await page.getByRole('button', { name: '保存编排' }).click();
  await expect(page.getByRole('button', { name: '保存编排' })).toBeDisabled();
  await post(request, base + '/archive-readonly', { archived: true });
  await page.reload();
  await expect(page.getByRole('region', { name: '流程详情' })).toContainText('本地标题');
  await expect(page.getByRole('button', { name: '保存编排' })).toHaveCount(0);
  await page.goto('/?project=' + project.id + '&tab=flows');
  await expect(page.getByRole('button', { name: /售后核对/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '编辑主流程' })).toHaveCount(0);
});

test('node upgrade replays the same request after a lost response and never creates a third version', async ({
  page,
  request,
}) => {
  const { project, req, endpoint, screen, boards } = await setup(request);
  const { flow } = await post(request, boards, {
    title: '入库确认',
    endpointId: endpoint.id,
    nodes: [{ pageId: screen.id, nodeRole: 'reused' }],
  });
  await page.goto('/?project=' + project.id + '&tab=requirements&req=' + req.id + '&sub=flows&flow=' + flow.id);
  const payloads: Record<string, string>[] = [];
  await page.route('**/nodes/*/upgrade', async (route) => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok(), await committed.text()).toBeTruthy();
      await route.abort('failed');
    } else await route.continue();
  });
  const upgrade = page.getByRole('button', { name: '生成新版本并切换' });
  await upgrade.click();
  await expect(page.getByRole('region', { name: '流程编排' }).getByRole('alert')).toBeVisible();
  await upgrade.click();
  await expect(page.getByText(/已生成新版本.*并更新当前节点/)).toBeVisible();
  expect(payloads).toHaveLength(2);
  expect(payloads[0]).toEqual(payloads[1]);
  expect(payloads[0].expectedSourcePageId).toBe(screen.id);
  expect(payloads[0].requestId).toBeTruthy();
  const current = (await (await request.get(boards)).json()).flows[0];
  expect(current.nodes[0].page.versionNum).toBe(2);
});

test('read failures can retry, a reviewer sees the board without a write action, and review never falls back to another endpoint', async ({
  page,
  request,
}) => {
  const { project, base, req, endpoint, screen, boards } = await setup(request);
  const { flow } = await post(request, boards, {
    title: '仅移动端适用',
    endpointId: endpoint.id,
    nodes: [{ pageId: screen.id }],
  });
  const other = await post(request, base + '/endpoints', {
    name: '运营移动端',
    kind: 'miniprogram',
    code: 'other',
    codePrefix: 'Z',
  });
  const otherPage = await post(request, '/api/requirements/' + req.id + '/pages', {
    title: '运营受理',
    endpointId: other.id,
  });
  await page.route('**/api/auth/me', (r) =>
    r.fulfill({
      json: {
        authRequired: true,
        authenticated: true,
        needsSetup: false,
        user: { id: 'viewer', displayName: '审阅人', username: 'viewer', role: 'reviewer' },
      },
    }),
  );
  await page.route('**/requirements/*/flows', (r) =>
    r.fulfill({ status: 503, json: { error: '画板读取暂不可用' } }),
  );
  await page.goto('/?project=' + project.id + '&tab=requirements&sub=flows&req=' + req.id + '&flow=' + flow.id);
  await expect(page.getByRole('alert').filter({ hasText: '画板读取暂不可用' })).toBeVisible();
  await page.unroute('**/requirements/*/flows');
  await page
    .getByRole('alert')
    .filter({ hasText: '画板读取暂不可用' })
    .getByRole('button', { name: '重试' })
    .click();
  await expect(page.getByRole('region', { name: '流程详情' })).toContainText('确认签收');
  await expect(page.getByRole('button', { name: '保存编排' })).toHaveCount(0);
  for (const pg of [screen, otherPage]) {
    const path = '/api/drafts/page_html/' + pg.id;
    const draft = await (await request.get(path)).json();
    expect(
      (
        await request.put(path, {
          data: { content: '<html><body>' + pg.title + '</body></html>', expectedRevision: draft.revision },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await confirmAllAndPublish(request, project.id);
  const password = 'Fixture-Review-84!';
  await post(request, base + '/members', {
    username: 'board-reader',
    displayName: '画板评审',
    role: 'pm',
    password,
  });
  await post(page.request, base + '/review-login', { username: 'board-reader', password });
  const review = '/?mode=formal-review&projectId=' + project.slug + '&view=requirements&req=' + req.id + '&page=';
  await page.goto(review + screen.id);
  await expect(page.getByRole('heading', { name: '仅移动端适用' })).toBeVisible();
  const frame = page.locator('iframe[data-prototype-frame="' + screen.id + '"]').first();
  await expect(frame).toHaveAttribute('sandbox', /allow-scripts/);
  expect(await frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
  await page.goto(review + otherPage.id);
  await expect(page.locator('[aria-label="原型工具栏"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: '仅移动端适用' })).toHaveCount(0);
  await expect(page.locator('iframe[data-prototype-frame="' + otherPage.id + '"]').first()).toBeVisible();
});

test('a board output opens its own requirement, including an old receipt without an owner', async ({
  page,
  request,
}) => {
  const { project, base, req, boards } = await setup(request);
  const { flow } = await post(request, boards, { title: '跨需求画板' });
  const different = await post(request, base + '/requirements', { title: '工单原归属' });
  const { workOrder } = await post(request, base + '/work-orders', {
    goal: '核对跨需求画板',
    requirementId: different.id,
  });
  const orderUrl = '/?project=' + project.id + '&tab=work-orders&wo=' + workOrder.id;
  let legacy = false;
  await page.route('**/api/projects/*/work-orders', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const order = body.workOrders.find((item: { id: string }) => item.id === workOrder.id);
    order.pipeline = {
      ...order.pipeline,
      outputs: [
        {
          type: 'requirement_flow',
          id: flow.id,
          title: flow.title,
          updatedAt: flow.updatedAt,
          ...(!legacy ? { requirementId: req.id } : {}),
        },
      ],
    };
    await route.fulfill({ response, json: body });
  });
  for (const oldReceipt of [false, true]) {
    legacy = oldReceipt;
    await page.goto(orderUrl);
    await page
      .getByRole('region', { name: '需求流程画板产物' })
      .getByRole('button', { name: '跨需求画板' })
      .click();
    await expect(page.getByRole('region', { name: '流程编排' })).toBeVisible();
    const url = new URL(page.url());
    expect(url.searchParams.get('flow')).toBe(flow.id);
    expect(url.searchParams.get('req')).toBe(req.id);
  }
});
