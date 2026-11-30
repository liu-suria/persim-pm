import { issueDevToken } from './support/dev-token';
import { expect, test, type Page } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

let projectId: string, reqId: string, reqCode: string, pageId: string, member: string;
const password = 'Review-Fixture-2468!';
const site = '/?mode=formal-review&projectId=persim-demo';
const stamp = () => crypto.randomUUID().slice(0, 8);

test.beforeAll(async ({ request }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects;
  projectId = projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  member = 'feedback-' + stamp();
  const base = '/api/projects/' + projectId;
  expect((await request.post(base + '/members', { data: { username: member, role: 'pm', password } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, projectId);
  const data = await (await request.get(base + '/review-data')).json();
  const req = data.requirements.find((r: {previewMarkdown?: string}) => Boolean(r.previewMarkdown?.trim()));
  reqId = req.id;
  reqCode = req.code;
  pageId = data.pages[0].id;
});

async function login(page: Page) {
  expect((await page.request.post('/api/projects/' + projectId + '/review-login', { data: { username: member, password } })).ok()).toBeTruthy();
}

test('narrow PRD keeps the next comment and anchor while a pinned comment is saving, then retries a failed reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const endpoint = '/api/projects/' + projectId + '/annotations';
  const release = Promise.withResolvers<void>();
  const committed = Promise.withResolvers<void>();
  let hold = true;
  await page.route('**' + endpoint, async route => {
    if (route.request().method() !== 'POST' || !hold) return route.continue();
    const res = await route.fetch();
    committed.resolve();
    await release.promise;
    return route.fulfill({ response: res });
  });
  const note = '核对段落 ' + stamp(), next = '补充适用例外 ' + stamp();
  try {
    await page.goto(site + '&prd=' + reqId);
    await page.getByTitle('开启打点评论模式，点击文档任意段落打点').click();
    await page.locator('article').locator('p, h2').first().click();
    const panel = page.locator('aside').filter({ has: page.getByRole('heading', { name: 'PRD 评论' }) });
    const draft = panel.getByRole('textbox').last();
    await draft.fill(note);
    await panel.getByRole('button', { name: '发表评论' }).click();
    await committed.promise;
    await draft.fill(next);
    await draft.press('Control+Enter');
    hold = false;
    release.resolve();
    await expect(panel.getByText(note, { exact: true })).toBeVisible();
    await expect(draft).toHaveValue(next);
    await expect(panel.getByRole('button', { name: '取消段落定位' })).toBeVisible();
    await panel.getByRole('button', { name: '发表评论' }).click();
    await expect(panel.getByText(next, { exact: true })).toBeVisible();
    const card = panel.getByText(note, { exact: true }).locator('..');
    await card.getByRole('button', { name: '回复', exact: true }).click();
    let fail = true;
    await page.route('**' + endpoint + '/*/comments', route => fail
      ? route.fulfill({ status: 503, json: { error: '暂时无法发送回复' } }) : route.continue());
    const answer = '验收时核对 ' + stamp();
    await card.getByRole('textbox', { name: '回复' }).fill(answer);
    await card.getByRole('textbox', { name: '回复' }).press('Enter');
    await expect(card.getByRole('alert')).toContainText('暂时无法发送回复');
    fail = false;
    await card.getByRole('textbox', { name: '回复' }).press('Enter');
    await expect(card.getByText(answer, { exact: true })).toBeVisible();
    await page.reload();
    await page.getByTitle('查看或发表 PRD 评论').click();
    await expect(panel.getByText(answer, { exact: true })).toBeVisible();
  } finally { release.resolve(); }
});

test('the standalone PRD uses one scoped annotation read, clears denied comments and retries that endpoint', async ({ page }) => {
  await login(page);
  const anchor = '只对当前评审范围可见 ' + stamp();
  const path = '/api/projects/' + projectId + '/annotations';
  expect((await page.request.post(path, { data: { targetType: 'requirement', targetId: reqId, content: anchor } })).ok()).toBeTruthy();
  let denied = false, reads = 0, workbenchReads = 0;
  await page.route('**' + path, route => {
    reads++;
    return denied ? route.fulfill({ status: 404, json: { error: '当前范围已改变' } }) : route.continue();
  });
  await page.route('**/api/annotations?**', route => {
    workbenchReads++;
    return route.fulfill({ status: 404, json: { error: '无工作台读取权限' } });
  });
  await page.goto(site + '&prd=' + reqId);
  await page.getByTitle('查看或发表 PRD 评论').click();
  await expect(page.getByText(anchor, { exact: true })).toBeVisible();
  expect(reads).toBe(1);
  const gate = Promise.withResolvers<void>(), accepted = Promise.withResolvers<void>();
  const pending = '上一次授权的写回执 ' + stamp();
  await page.route('**' + path, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const response = await route.fetch();
    accepted.resolve();
    await gate.promise;
    return route.fulfill({ response });
  });
  const draft = page.locator('aside form textarea');
  await draft.fill(pending);
  await page.getByRole('button', { name: '发表评论' }).click();
  await accepted.promise;
  try {
    denied = true;
    await page.getByRole('button', { name: '刷新评论' }).click();
    const error = page.getByRole('alert').filter({ hasText: '加载评论失败' });
    await expect(error).toBeVisible();
    await expect(page.getByText(anchor, { exact: true })).toHaveCount(0);
    gate.resolve();
    await expect(draft).toHaveValue('');
    await expect(page.getByText(pending, { exact: true })).toHaveCount(0);
    expect(workbenchReads).toBe(0);
    denied = false;
    await error.getByRole('button', { name: '重试' }).click();
    await expect(page.getByText(anchor, { exact: true })).toBeVisible();
    await expect(page.getByText(pending, { exact: true })).toBeVisible();
  } finally { gate.resolve(); }
});

test('jump from a formal review comment to the marked PRD paragraph on a narrow screen', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto(site + '&prd=' + reqId);
  const paragraph = page.locator('article').locator('p, li, h2').last();
  const excerpt = (await paragraph.textContent() ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
  expect(excerpt).toBeTruthy();
  const text = '定位验收段落 ' + stamp();
  const created = await page.request.post('/api/projects/' + projectId + '/annotations', { data: {
    targetType: 'requirement', targetId: reqId, content: text, anchorText: '[验收] ' + excerpt, yPct: 77, xPct: 0,
  } });
  const ann = (await created.json()).annotation;
  expect(ann.id).toBeTruthy();
  await page.goto(site + '&view=home&comments=1&annotation=' + ann.id);
  const card = page.getByRole('dialog').locator('[tabindex="-1"]').filter({ hasText: text }).last();
  await expect(card.getByText(text, { exact: true })).toBeVisible();
  const [reader] = await Promise.all([
    context.waitForEvent('page'),
    card.getByRole('button', { name: new RegExp(reqCode) }).click(),
  ]);
  await expect(reader).toHaveURL(new RegExp('prd=' + reqId));
  await expect(reader).toHaveURL(new RegExp('annotation=' + ann.id));
  const located = reader.locator('article [data-review-anchor="' + ann.id + '"]');
  await expect(located).toContainText(excerpt);
  await expect(located).toBeInViewport();
  await expect(reader.getByRole('heading', { name: 'PRD 评论' })).toHaveCount(0);
  await reader.getByTitle('查看或发表 PRD 评论').click();
  await expect(reader.getByText(text, { exact: true })).toBeVisible();
  await reader.getByTitle('定位原文').filter({ hasText: excerpt }).first().click();
  await expect(reader.getByRole('dialog', { name: 'PRD 评论' })).toHaveCount(0);
  await expect(located).toBeInViewport();
  await reader.close();
});

test('reopening annotation clustering shows the saved work order and leaves only unassigned comments selectable', async ({ page }) => {
  await login(page);
  const label = '原型联调 ' + stamp();
  const routePath = '/api/projects/' + projectId + '/annotations';
  expect((await page.request.post(routePath, { data: { targetType: 'page', targetId: pageId, pageId, content: label } })).ok()).toBeTruthy();
  await page.goto(site + '&view=pages&page=' + pageId + '&comments=1');
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: '按议题整理批注' }).click();
  const check = drawer.getByRole('checkbox', { name: label });
  await check.check();
  let fail = true;
  await page.route('**/batch-to-work-order', route => fail ? route.fulfill({ status: 503, json: { error: '协作单暂时无法保存' } }) : route.continue());
  const batch = drawer.getByRole('button', { name: '合并转为工单（1）' });
  await batch.click();
  await expect(drawer.getByRole('alert')).toContainText('协作单暂时无法保存');
  await expect(check).toBeChecked();
  fail = false;
  await batch.click();
  await expect(drawer.getByText(/已创建工单/)).toBeVisible();
  await expect(check).toHaveCount(0);
  await page.reload();
  await drawer.getByRole('button', { name: '按议题整理批注' }).click();
  await expect(check).toHaveCount(0);
  await expect(drawer.getByText(label, { exact: true }).locator('..')).toContainText('已关联工单');
});

test('drawer comments and replies survive a close, failed save and subsequent status changes', async ({ page }) => {
  await login(page);
  const note = '原型文案说明 ' + stamp(), next = '后续设计问题 ' + stamp(), reply = '设计答复 ' + stamp();
  const path = '/api/projects/' + projectId + '/annotations';
  const gate = Promise.withResolvers<void>(), committed = Promise.withResolvers<void>();
  await page.route('**' + path, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const result = await route.fetch();
    committed.resolve();
    await gate.promise;
    return route.fulfill({ response: result });
  });
  const listingStarted = Promise.withResolvers<void>(), releaseListing = Promise.withResolvers<void>();
  await page.route('**/review-data?lite=1', async route => {
    const res = await route.fetch();
    listingStarted.resolve();
    await releaseListing.promise;
    return route.fulfill({ response: res });
  });
  await page.goto(site + '&view=pages&page=' + pageId + '&comments=1');
  const drawer = page.getByRole('dialog', { name: '全局评论' });
  try {
    await listingStarted.promise;
    await expect(drawer.locator('form textarea')).toHaveCount(0);
  } finally { releaseListing.resolve(); }
  await expect(drawer.getByText(/提交到：PG-/)).toBeVisible();
  const composer = drawer.locator('form textarea');
  try {
    await composer.fill(note);
    await drawer.getByRole('button', { name: '发表评论' }).click();
    await committed.promise;
    await composer.fill(next);
    gate.resolve();
    const card = drawer.getByText(note, { exact: true }).locator('..');
    await expect(card).toBeVisible();
    await expect(composer).toHaveValue(next);
    await card.getByRole('button', { name: '评论', exact: true }).click();
    const answer = card.getByRole('textbox', { name: '回复' });
    await answer.fill(reply);
    await page.route('**' + path + '/*/comments', route => route.fulfill({ status: 503, json: { error: '答复暂未发出' } }));
    await answer.press('Enter');
    await expect(card.getByRole('alert')).toContainText('答复暂未发出');
    await drawer.getByRole('button', { name: '关闭评论' }).click();
    await page.getByTitle('评论', { exact: true }).click();
    await expect(answer).toHaveValue(reply);
    await expect(composer).toHaveValue(next);
    await page.unroute('**' + path + '/*/comments');
    await answer.press('Enter');
    await expect(card.getByText(reply, { exact: true })).toBeVisible();
    await card.getByRole('button', { name: '标记完成' }).click();
    await expect(card.getByText('已完成', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: '重新打开' }).click();
    await expect(card.getByText('待处理', { exact: true })).toBeVisible();
  } finally { gate.resolve(); }
});

test('narrow PRD comments return to the document to pick a paragraph and retain a draft when dismissed', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(site + '&prd=' + reqId);
  const trigger = page.getByTitle('查看或发表 PRD 评论');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'PRD 评论' });
  await dialog.getByRole('button', { name: '正文打点' }).click();
  await expect(dialog).toHaveCount(0);
  await page.locator('article').locator('p, li, h2').first().click();
  const draft = dialog.locator('form textarea');
  await draft.fill('这是仍在撰写的段落批注');
  await dialog.getByRole('button', { name: '收起评论面板' }).click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(draft).toHaveValue('这是仍在撰写的段落批注');
  await expect(dialog.getByRole('button', { name: '取消段落定位' })).toBeVisible();
});

test('a prototype annotation reopens the published secondary screen that owns its pin', async ({ page, request, playwright, baseURL }, info) => {
  const code = 'PIN-' + stamp().toUpperCase();
  const token = await issueDevToken(request, playwright, baseURL, projectId, { label: '原型定位测试', track: 'product' });
  const created = await request.post(String(info.config.metadata.apiURL) + '/mcp', {
    headers: { authorization: 'Bearer ' + token },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_or_update_page', arguments: {
      projectId, requirementId: reqId, code, title: '多入口结算', entryFile: 'main.html', content: '<h1>结算入口</h1>',
      entries: [
        { code: 'MAIN', title: '结算入口', file: 'main.html', html: '<h1>结算入口</h1>' },
        { code: 'DETAIL', title: '结算明细', file: 'detail.html', html: '<h1>结算明细</h1>' },
      ],
    } } },
  });
  const rpc = await created.json();
  expect(rpc.result?.isError, JSON.stringify(rpc)).toBeFalsy();
  const entity = JSON.parse(rpc.result.content[0].text);
  const target = entity.page?.id ?? entity.pageId;
  expect(target).toBeTruthy();
  await confirmAllAndPublish(request, projectId);
  await login(page);
  const note = '核对第二屏的明细 ' + stamp();
  const result = await page.request.post('/api/projects/' + projectId + '/annotations', { data: {
    targetType: 'page', pageId: target, targetId: target, content: note, xPct: 30, yPct: 40, anchorText: code + '-DETAIL · pin:30.0,40.0',
  } });
  const ann = (await result.json()).annotation;
  await page.goto(site + '&view=home&comments=1&annotation=' + ann.id);
  const card = page.getByRole('dialog').getByText(note, { exact: true }).locator('..');
  await card.getByRole('button', { name: new RegExp(code) }).click();
  const detail = page.frameLocator('iframe').first().getByRole('heading', { name: '结算明细' });
  await expect(detail).toBeVisible();
  await expect(page.getByTitle(new RegExp(note))).toBeVisible();
  await expect(page).toHaveURL(/entry=detail.html/);
  await page.reload();
  await expect(detail).toBeVisible();
  await expect(page.getByTitle(new RegExp(note))).toBeVisible();
});

test('missing and out-of-scope comment links explain the unavailable target and can be dismissed', async ({ page, request }) => {
  await login(page);
  await page.goto(site + '&view=pages&page=unavailable-page&comments=1');
  const dialog = page.getByRole('dialog', { name: '全局评论' });
  await expect(dialog.getByRole('status')).toContainText('不在当前账号的可见范围');
  await expect(dialog.locator('form')).toHaveCount(0);
  await dialog.getByRole('button', { name: '关闭评论' }).click();
  await page.getByTitle('评论', { exact: true }).click();
  await expect(dialog.locator('form textarea')).toBeVisible();

  const base = '/api/projects/' + projectId;
  const catalog = await (await request.get(base + '/review-data?lite=1')).json();
  const allowed = catalog.requirements.find((r: { id: string }) => r.id !== reqId);
  const restrictedMember = 'scoped-' + stamp();
  expect((await request.post(base + '/members', { data: {
    username: restrictedMember, role: 'pm', password, scopeType: 'requirement', scopeIds: [allowed.id],
  } })).ok()).toBeTruthy();
  expect((await page.request.post(base + '/review-login', { data: { username: restrictedMember, password } })).ok()).toBeTruthy();
  await page.goto(site + '&view=requirements&req=' + reqId + '&comments=1');
  await expect(dialog.getByRole('status')).toContainText('不在当前账号的可见范围');
  await expect(dialog.locator('form')).toHaveCount(0);
  await dialog.getByRole('button', { name: '关闭评论' }).click();
  await page.getByTitle('评论', { exact: true }).click();
  await expect(dialog.locator('form textarea')).toBeVisible();
});
