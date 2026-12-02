import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PageGraphResponse } from '../apps/web/src/lib/api-types';

const graphPath = '**/page-graph?**';
const exportPath = '**/menu-blueprint?**';
const graphPage = '/?project=persim-demo&tab=page-graph';

function graph(title: string, view: 'live' | 'published', release = 'R1', endpointId = 'web'): PageGraphResponse {
  return {
    view, publishedVersionId: 'snap-' + release, publishedVersionLabel: release,
    versionEndpoints: [{ id: endpointId, name: endpointId, code: endpointId, kind: 'desktop', brandColor: '#a55' }],
    versionRequirements: [{ id: 'r1', code: 'R1', title: '核对菜单' }],
    nodes: [{
      id: 'pg', projectId: 'demo', endpointId, endpointCode: 'WEB', endpointKind: 'desktop', endpointName: endpointId,
      requirementId: 'r1', requirementCode: 'R1', requirementTitle: '核对菜单', code: 'P1', title,
      entryFile: 'index.html', menuPath: '设置', canonicalKey: 'screen', sourcePageId: null, updatedAt: '',
      confirmedVersion: 1, reviewStatus: 'ready', inDegree: 0, outDegree: 0, isOrphan: true, isDeadEnd: true,
    }],
    edges: [], health: {
      totalNodes: 1, totalEdges: 0, orphanCount: 1, deadEndCount: 1, brokenCount: 0,
      orphanPageIds: ['pg'], deadEndPageIds: ['pg'], brokenLinks: [],
    },
    menuTree: [], menuPathsByEndpoint: {},
  };
}

test('failed reads keep fields and data together, retry the failed filter, and honor the served version', async ({ page }) => {
  let initialFailure = true, filterFailure = true;
  const calls: string[] = [];
  await page.route(graphPath, async route => {
    const query = new URL(route.request().url()).searchParams;
    calls.push(query.toString());
    if (initialFailure || (filterFailure && query.get('requirementId'))) {
      return route.fulfill({ status: 503, json: { error: initialFailure ? '图谱尚不可用' : '需求筛选失败' } });
    }
    return route.fulfill({ json: graph(query.get('requirementId') ? '筛选后的页面' : '完整页面', 'published') });
  });
  await page.goto(graphPage);
  const json = page.getByRole('button', { name: 'JSON', exact: true });
  const retry = page.getByRole('alert').getByRole('button', { name: '重试' });
  await expect(page.getByRole('alert')).toContainText('图谱尚不可用');
  await expect(page.getByText('当前项目暂无原型页面')).toHaveCount(0);
  await expect(json).toBeDisabled();
  initialFailure = false;
  await retry.click();
  await expect(page.getByRole('radio', { name: '已发布 R1' })).toBeChecked();
  const requirement = page.getByLabel('按需求筛选');
  await requirement.selectOption('r1');
  await expect(page.getByRole('alert')).toContainText('需求筛选失败');
  await expect(requirement).toHaveValue('');
  await expect(page.getByText('完整页面', { exact: true })).toBeVisible();
  filterFailure = false;
  await retry.click();
  await expect(page.getByText('筛选后的页面', { exact: true })).toBeVisible();
  await expect(requirement).toHaveValue('r1');
  expect(calls.slice(-2)).toEqual(['source=published&requirementId=r1', 'source=published&requirementId=r1']);
});

test('older graph and download replies cannot overwrite or export the newly selected view', async ({ page }) => {
  let slow = true;
  const heldGraph = Promise.withResolvers<void>();
  const heldExport = Promise.withResolvers<void>();
  await page.route(graphPath, async route => {
    const source = new URL(route.request().url()).searchParams.get('source');
    if (source === 'published' && slow) await heldGraph.promise;
    return route.fulfill({ json: graph(source === 'published' ? '发布内容' : '草稿内容', source === 'published' ? 'published' : 'live') });
  });
  await page.route(exportPath, async route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('format') === 'markdown') await heldExport.promise;
    return route.fulfill({ body: query.toString() });
  });
  const downloads: string[] = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.goto(graphPage);
  const published = page.getByRole('radio', { name: '已发布 R1' });
  const draft = page.getByRole('radio', { name: '草稿' });
  const json = page.getByRole('button', { name: 'JSON', exact: true });
  try {
    const staleRead = page.waitForRequest(r => r.url().includes('page-graph?source=published'));
    await published.click();
    await staleRead;
    await expect(json).toBeDisabled();
    await draft.click();
    await expect(page.getByText('草稿内容', { exact: true })).toBeVisible();
    heldGraph.resolve();
    const oldDownload = page.waitForRequest(r => r.url().includes('menu-blueprint?format=markdown'));
    await page.getByRole('button', { name: '导出菜单路由 MD' }).click();
    await oldDownload;
    slow = false;
    await published.click();
    await expect(page.getByText('发布内容', { exact: true })).toBeVisible();
    heldExport.resolve();
    const done = page.waitForEvent('download');
    await json.click();
    const file = await done;
    expect(file.suggestedFilename()).toBe('persim-demo-menu-blueprint.json');
    expect(await readFile((await file.path())!, 'utf8')).toBe('format=json&source=published&versionId=snap-R1');
    expect(downloads).toEqual(['persim-demo-menu-blueprint.json']);
  } finally {
    heldGraph.resolve();
    heldExport.resolve();
  }
});

test('a refused snapshot export stays unavailable until the newly published graph can be loaded', async ({ page }) => {
  let release = 'R1', offline = false;
  await page.route(graphPath, route => {
    if (offline) return route.fulfill({ status: 503, json: { error: '新版图谱暂时无法读取' } });
    return route.fulfill({ json: graph('已确认的' + release, 'published', release) });
  });
  const exports: string[] = [];
  await page.route(exportPath, route => {
    const query = new URL(route.request().url()).searchParams;
    exports.push(query.get('versionId') || '');
    if (query.get('versionId') === 'snap-R1') {
      offline = true;
      return route.fulfill({ status: 409, json: { error: '已发布版本有更新' } });
    }
    return route.fulfill({ body: '# 新版菜单\n' });
  });
  const downloads: string[] = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.goto(graphPage);
  const md = page.getByRole('button', { name: '导出菜单路由 MD' });
  await md.click();
  await expect(page.getByRole('alert').filter({ hasText: '新版图谱暂时无法读取' })).toBeVisible();
  await expect(md).toBeDisabled();
  await expect(page.getByText('已确认的R1', { exact: true })).toHaveCount(0);
  expect(downloads).toEqual([]);
  offline = false;
  release = 'R2';
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByRole('radio', { name: '已发布 R2' })).toBeChecked();
  const done = page.waitForEvent('download');
  await md.click();
  const file = await done;
  expect(await readFile((await file.path())!, 'utf8')).toBe('# 新版菜单\n');
  expect(downloads).toEqual(['persim-demo-menu-blueprint.md']);
  expect(exports).toEqual(['snap-R1', 'snap-R2']);
});

test('losing member access on export clears the draft even when the next graph request fails', async ({ page }) => {
  let unavailable = false;
  await page.route(graphPath, route => unavailable
    ? route.fulfill({ status: 503, json: { error: '暂时无法核对成员权限' } })
    : route.fulfill({ json: graph('成员可见页面', 'live') }));
  await page.route(exportPath, route => {
    unavailable = true;
    return route.fulfill({ status: 403, json: { error: '当前用户无项目权限' } });
  });
  const downloads: string[] = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.goto(graphPage);
  await page.getByRole('button', { name: /P1 成员可见页面/ }).click();
  const edit = page.getByRole('button', { name: '手动补线', exact: true });
  await expect(edit).toBeVisible();
  const json = page.getByRole('button', { name: 'JSON', exact: true });
  await json.click();
  const error = page.getByRole('alert');
  await expect(error).toContainText('当前用户无项目权限');
  await expect(edit).toHaveCount(0);
  await expect(page.getByText('成员可见页面', { exact: true })).toHaveCount(0);
  await error.getByRole('button', { name: '重试' }).click();
  await expect(error).toContainText('暂时无法核对成员权限');
  await expect(json).toBeDisabled();
  expect(downloads).toEqual([]);
  unavailable = false;
  await error.getByRole('button', { name: '重试' }).click();
  await expect(json).toBeEnabled();
});

test('manual link replies preserve edits made during the save and the newly selected page’s draft', async ({ page }) => {
  const value = graph('页面甲', 'live');
  value.nodes.push({ ...value.nodes[0], id: 'pg-b', code: 'P2', title: '页面乙' });
  value.health.totalNodes = 2;
  await page.route(graphPath, route => route.fulfill({ json: value }));
  const holds = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const rejected = Promise.withResolvers<void>();
  const writes: { sourcePageId: string; targetCode: string; triggerLabel: string }[] = [];
  await page.route('**/page-links', async route => {
    const index = writes.length;
    writes.push(route.request().postDataJSON());
    if (holds[index]) await holds[index].promise;
    if (index === 3) {
      await rejected.promise;
      return route.fulfill({ status: 422, json: { error: '目标页面已经移除' } });
    }
    return route.fulfill({ status: 201, json: { link: { id: 'link-' + index } } });
  });
  try {
    await page.goto(graphPage);
    const open = page.getByRole('button', { name: '手动补线', exact: true });
    const save = page.getByRole('button', { name: '保存连线' });
    const code = page.getByPlaceholder('例如：PG-09');
    const trigger = page.getByPlaceholder('例如：点击「立即预约」');
    await page.getByRole('button', { name: /P1 页面甲/ }).click();
    await open.click();
    await code.fill('P2');
    await trigger.fill('第一条');
    await save.click();
    await expect.poll(() => writes.length).toBe(1);
    await trigger.fill('第二条');
    holds[0].resolve();
    await expect(save).toBeEnabled();
    await expect(trigger).toHaveValue('第二条');
    await save.click();
    await expect.poll(() => writes.length).toBe(2);
    await page.getByRole('button', { name: /P2 页面乙/ }).click();
    await open.click();
    await code.fill('P1');
    await trigger.fill('从第二页返回');
    const refreshed = page.waitForResponse(r => r.url().includes('/page-graph?'));
    holds[1].resolve();
    await refreshed;
    await expect(trigger).toHaveValue('从第二页返回');
    await save.click();
    await expect(trigger).toHaveCount(0);
    expect(writes.map(({ sourcePageId, targetCode, triggerLabel }) => [sourcePageId, targetCode, triggerLabel])).toEqual([
      ['pg', 'P2', '第一条'], ['pg', 'P2', '第二条'], ['pg-b', 'P1', '从第二页返回'],
    ]);
    await open.click();
    await code.fill('P3');
    await trigger.fill('稍后失败的连线');
    await save.click();
    await expect.poll(() => writes.length).toBe(4);
    await page.getByRole('button', { name: /P1 页面甲/ }).click();
    await open.click();
    await code.fill('P4');
    rejected.resolve();
    await expect(page.getByText('「页面乙」的连线保存失败。目标页面已经移除', { exact: true })).toBeVisible();
    await expect(code).toHaveValue('P4');
  } finally {
    rejected.resolve();
    for (const hold of holds) hold.resolve();
  }
});

test('switching versions drops only unavailable filters and switching projects retires the old export', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const demo = projects.find((p: { slug: string }) => p.slug === 'persim-demo');
  const name = '独立图谱 ' + Date.now();
  const made = await request.post('/api/projects', { data: { name, slug: 'graph-switch-' + Date.now() } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id: other } = await made.json();
  let unavailable = true;
  const publishedCalls: string[] = [];
  await page.route(graphPath, route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes(other)) return unavailable
      ? route.fulfill({ status: 503, json: { error: '新项目暂时无法访问' } })
      : route.fulfill({ json: graph('另一项目的页面', 'live') });
    if (url.searchParams.get('source') === 'live') return route.fulfill({ json: graph('原草稿内容', 'live') });
    publishedCalls.push(url.search);
    return route.fulfill({ json: graph('原发布内容', 'published', 'R1', 'ios') });
  });
  const held = Promise.withResolvers<void>();
  const downloads: string[] = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.route(exportPath, async route => {
    if (!route.request().url().includes(other)) await held.promise;
    return route.fulfill({ body: '项目菜单' });
  });
  try {
    await page.goto(graphPage);
    const endpoint = page.getByLabel('按产品端筛选');
    const requirement = page.getByLabel('按需求筛选');
    await endpoint.selectOption('web');
    const json = page.getByRole('button', { name: 'JSON', exact: true });
    await expect(json).toBeEnabled();
    await requirement.selectOption('r1');
    await expect(json).toBeEnabled();
    await page.getByRole('radio', { name: '已发布 R1' }).click();
    await expect(page.getByText('原发布内容', { exact: true })).toBeVisible();
    await expect(endpoint).toHaveValue('');
    await expect(requirement).toHaveValue('r1');
    expect(publishedCalls).toEqual(['?source=published&endpointId=web&requirementId=r1', '?source=published&requirementId=r1']);
    const oldExport = page.waitForRequest(r => r.url().includes('/menu-blueprint?'));
    await json.click();
    await oldExport;
    await page.getByTitle(demo.name, { exact: true }).first().click();
    await page.getByPlaceholder('快速切换项目...').fill(name);
    await page.getByRole('button', { name: new RegExp(name) }).click();
    await page.getByRole('button', { name: '页面关系网', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('新项目暂时无法访问');
    await expect(page.getByText('原发布内容', { exact: true })).toHaveCount(0);
    await expect(json).toBeDisabled();
    held.resolve();
    unavailable = false;
    await page.getByRole('alert').getByRole('button', { name: '重试' }).click();
    await expect(page.getByText('另一项目的页面', { exact: true })).toBeVisible();
    const saved = page.waitForEvent('download');
    await json.click();
    const file = await saved;
    expect(file.suggestedFilename()).toMatch(/^graph-switch-.*-menu-blueprint\.json$/);
    expect(downloads).toEqual([file.suggestedFilename()]);
  } finally {
    held.resolve();
  }
});

for (const access of ['designer', 'reviewer', 'archived'] as const) {
  test(access + ' can inspect and export a live graph while its three write actions are hidden', async ({ page, request }) => {
    let path = graphPage;
    if (access === 'archived') {
      const made = await request.post('/api/projects', { data: { name: '只读项目图谱', slug: 'archive-graph-' + Date.now() } });
      expect(made.ok(), await made.text()).toBeTruthy();
      const project = await made.json();
      const archived = await request.post('/api/projects/' + project.id + '/archive-readonly', { data: { archived: true } });
      expect(archived.ok(), await archived.text()).toBeTruthy();
      path = '/?project=' + project.slug + '&tab=page-graph';
    } else {
      await page.route('**/api/auth/me', route => route.fulfill({ json: {
        authRequired: true, authenticated: true, needsSetup: false,
        user: { id: access, username: access, displayName: '项目成员', role: access },
      } }));
    }
    const view = graph('源页面', 'live');
    view.edges.push({ id: 'edge', sourcePageId: 'pg', targetPageId: null, targetCanonicalKey: '', targetCode: 'P2',
      triggerLabel: '查看手动关系', linkType: 'same_end', origin: 'manual', paramsNote: '', broken: true });
    view.health.totalEdges = 1;
    await page.route(graphPath, route => route.fulfill({ json: view }));
    await page.route(exportPath, route => route.fulfill({ body: '{"menu":"菜单"}' }));
    await page.goto(path);
    await page.getByRole('button', { name: /P1 源页面/ }).click();
    await expect(page.getByText('触发：查看手动关系', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '手动补线', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '基于此页发起改版' })).toHaveCount(0);
    await expect(page.getByTitle('删除手动连线')).toHaveCount(0);
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'JSON', exact: true }).click();
    expect(await readFile((await (await saved).path())!, 'utf8')).toBe('{"menu":"菜单"}');
  });
}

for (const source of ['live', 'published'] as const) {
  test('a completed draft write keeps an in-flight ' + source + ' export attached to its view', async ({ page }) => {
    const write = Promise.withResolvers<void>();
    const download = Promise.withResolvers<void>();
    const graphSources: string[] = [];
    await page.route(graphPath, route => {
      const read = new URL(route.request().url()).searchParams.get('source') === 'published' ? 'published' : 'live';
      graphSources.push(read);
      return route.fulfill({ json: graph(read === 'live' ? '源页面' : '发布页', read) });
    });
    await page.route('**/page-links', async route => {
      await write.promise;
      return route.fulfill({ status: 201, json: { link: { id: 'created' } } });
    });
    await page.route(exportPath, async route => {
      await download.promise;
      return route.fulfill({ body: new URL(route.request().url()).searchParams.toString() });
    });
    try {
      await page.goto(graphPage);
      await page.getByRole('button', { name: /P1 源页面/ }).click();
      await page.getByRole('button', { name: '手动补线', exact: true }).click();
      await page.getByLabel('或目标页面编号（占位）').fill('P2');
      await page.getByLabel('触发操作 *').fill('打开下一页');
      const writing = page.waitForRequest(r => r.url().endsWith('/page-links'));
      await page.getByRole('button', { name: '保存连线' }).click();
      await writing;
      if (source === 'published') {
        await page.getByRole('radio', { name: '已发布 R1' }).click();
        await expect(page.getByRole('button', { name: /P1 发布页/ })).toBeVisible();
      }
      const started = page.waitForRequest(r => r.url().includes('/menu-blueprint?'));
      await page.getByRole('button', { name: 'JSON', exact: true }).click();
      await started;
      const priorReads = graphSources.length;
      write.resolve();
      await expect(page.getByText('已添加页面跳转关系', { exact: true })).toBeVisible();
      if (source === 'live') await expect.poll(() => graphSources.length).toBe(priorReads + 1);
      const saved = page.waitForEvent('download');
      download.resolve();
      const file = await saved;
      const expectedBody = source === 'published' ? 'format=json&source=published&versionId=snap-R1' : 'format=json&source=live';
      expect(await readFile((await file.path())!, 'utf8')).toBe(expectedBody);
      if (source === 'published') expect(graphSources.length).toBe(priorReads);
    } finally {
      write.resolve();
      download.resolve();
    }
  });
}

test('节点详情列出上下游跳转（断链标红、手动连线可删除），并基于此页发起改版到另一需求', async ({ page }) => {
  const view = graph('源页面', 'live');
  view.versionRequirements.push({ id: 'r2', code: 'R2', title: '新版菜单' });
  view.nodes.push({ ...view.nodes[0], id: 'pg0', code: 'P0', title: '首页', isOrphan: false, isDeadEnd: false });
  view.edges.push(
    { id: 'in', sourcePageId: 'pg0', targetPageId: 'pg', targetCanonicalKey: 'screen', targetCode: 'P1',
      triggerLabel: '进入设置', linkType: 'same_end', origin: 'auto_scan', paramsNote: 'tab=1', broken: false },
    { id: 'out', sourcePageId: 'pg', targetPageId: null, targetCanonicalKey: '', targetCode: 'P9',
      triggerLabel: '查看详情', linkType: 'modal_sub', origin: 'manual', paramsNote: '', broken: true },
  );
  view.health.totalEdges = 2;
  await page.route(graphPath, route => route.fulfill({ json: view }));
  await page.route('**/api/projects/*/requirements', route => route.fulfill({ json: { requirements: [
    { id: 'r1', code: 'R1', title: '核对菜单' }, { id: 'r2', code: 'R2', title: '新版菜单' },
  ] } }));
  let cloneBody: Record<string, unknown> | null = null;
  let cloneUrl = '';
  await page.route('**/pages/clone', route => {
    cloneUrl = route.request().url();
    cloneBody = route.request().postDataJSON();
    return route.fulfill({ json: { page: { id: 'pg-new', code: 'P1-V2', title: '源页面 改版' } } });
  });
  await page.goto(graphPage);
  await page.getByRole('button', { name: /P1 源页面/ }).click();

  await expect(page.getByText('上游入口 (1)')).toBeVisible();
  await expect(page.getByText('触发：进入设置', { exact: true })).toBeVisible();
  await expect(page.getByText('参数：tab=1', { exact: true })).toBeVisible();
  await expect(page.getByText('目标页面不存在（断链）')).toBeVisible();
  await expect(page.getByTitle('删除手动连线')).toHaveCount(1);

  await page.getByRole('button', { name: '基于此页发起改版' }).click();
  const dialog = page.locator('form').filter({ hasText: '基于此页发起改版' });
  await expect(dialog).toContainText('1 个上游入口 · 1 个下游去向');
  await expect(dialog.locator('select')).toHaveValue('r2');
  await dialog.getByRole('textbox').first().fill('源页面 改版');
  await dialog.getByRole('button', { name: '创建并前往编辑' }).click();
  await expect.poll(() => cloneBody).not.toBeNull();
  expect(cloneUrl).toContain('/requirements/r2/pages/clone');
  expect(cloneBody).toMatchObject({ sourcePageId: 'pg', title: '源页面 改版', menuPath: '设置' });
  await expect(dialog).toHaveCount(0);
});
