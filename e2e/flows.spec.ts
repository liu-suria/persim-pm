import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../apps/server/src/app';
import { expect, test } from '@playwright/test';

const SLUG = 'persim-demo';

// v2.7.7: UI flows beyond page rendering — the paths most likely to break in refactors.
test.describe('workbench flows', () => {
  test('quick-creates a requirement from the list pane', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=requirements`);
    // v2.18: the + button opens the requirement form (with the built-in AI helper) instead of an inline input.
    await page.getByRole('button', { name: '新建需求', exact: true }).click();
    await page.getByPlaceholder(/输入清晰、具体的需求名称/).fill('E2E 快速需求');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
    await expect(page.locator('main')).toContainText('E2E 快速需求');
  });

  test('creates an AI work order from the work order page', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=work-orders`);
    await page.getByRole('button', { name: '新建协作工单' }).first().click();
    const goal = page.getByPlaceholder(/客户扫码提交售后工单/);
    await goal.fill('E2E 协作工单：梳理师傅端接单异常提示');
    await page.locator('form button[type=submit]').click();
    await expect(page.getByText(/E2E 协作工单/).first()).toBeVisible();
  });

  test('admin creates a workbench account in system settings', async ({ page }) => {
    await page.goto('/?tab=system');
    await page.getByRole('button', { name: '工作台账号', exact: true }).click();
    await page.getByPlaceholder('字母 / 数字，2-40 位').fill('e2e_pm');
    await page.getByPlaceholder('至少 8 位').fill('Suria-Test-2026');
    await page.getByRole('button', { name: '创建账号' }).click();
    await expect(page.locator('main')).toContainText('@e2e_pm');
  });

  test('renames a custom status key and keeps entities on it', async ({ page, request }) => {
    const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
    const pid = projects.find(p => p.slug === SLUG)!.id;
    const cfg = (await (await request.get(`/api/projects/${pid}/status-configs`)).json()).statusConfigs;
    const custom = { ...cfg.page[0], key: 'e2e_walk', label: 'E2E 走查', isDefault: false };
    await request.put(`/api/projects/${pid}/status-configs`, {
      data: { page: [...cfg.page.filter((it: { key: string }) => it.key !== 'e2e_walk'), custom] },
    });

    await page.goto(`/?project=${SLUG}&tab=settings&section=status-config`);
    await page.getByText('页面状态').click();
    const row = page.locator('div.rounded-2xl', { has: page.locator('input[value="E2E 走查"]') }).first();
    await row.getByRole('button', { name: '微调' }).click();
    await row.getByRole('button', { name: '修改编码' }).click();
    // v2.14.x: an in-app dialog (pre-filled, selected) replaces the browser prompt.
    const dialog = page.getByRole('alertdialog');
    await dialog.locator('input').fill('e2e_walkthrough');
    await dialog.getByRole('button', { name: '改编码' }).click();
    await expect(page.getByText(/已将「e2e_walk」改为「e2e_walkthrough」/)).toBeVisible();
    const after = (await (await request.get(`/api/projects/${pid}/status-configs`)).json()).statusConfigs;
    expect(after.page.some((it: { key: string }) => it.key === 'e2e_walkthrough')).toBe(true);
  });
});

test('a project rule is reviewed before it can match the work order objective', async ({ page, request }) => {
  const requirement = '发布说明给出客服查询入口';
  let verdict = 'conflict';
  const model = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Consume the model request. */ }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      applicable: true, sourceField:'goal',quote:'客服查询', before:'只说明发布版本', after:'补充客服查询入口',cost:'增加一次客服核对',
      verdict, reason: '核对客服查询入口的适用范围', relatedRuleIds: ['task_release_evidence'],
      suggestedContent: verdict === 'supplement' ? '' : '为客服列出查询入口', acceptance: '客服能按说明打开对应记录',
    }) } }] }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const baseUrl = 'http://127.0.0.1:' + (model.address() as AddressInfo).port;
  const oldTargets = process.env.SURIA_V2_MODEL_TARGETS;
  process.env.SURIA_V2_MODEL_TARGETS = JSON.stringify({ [baseUrl]: '127.0.0.1' });
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true });
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    let waitForWrite: Promise<void> | undefined;
    let waitForProof: Promise<void> | undefined;
    let proofRequested = false;
    let failNextOverrideRead = false;
    let failRuleList = false;
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const url = new URL(route.request().url());
      if (failRuleList && route.request().method() === 'GET' && url.pathname === '/api/knowledge/rules') {
        return route.fulfill({status:503,json:{error:'列表暂不可读'}});
      }
      if (waitForWrite && route.request().method() === 'PUT' && url.pathname.includes('/rule-overrides/')) await waitForWrite;
      if (waitForProof && url.pathname.includes('/rule-case-evidence/')) { proofRequested = true; await waitForProof; }
      if (failNextOverrideRead && url.pathname.endsWith('/rule-overrides') && route.request().method() === 'GET') {
        failNextOverrideRead = false;
        return route.fulfill({status:503,json:{error:'刷新失败'}});
      }
      await route.fulfill({ response: await route.fetch({ url: origin + url.pathname + url.search, headers: { ...route.request().headers(), origin, referer: origin + '/' } }) });
    });
    const { projects } = await (await request.get(origin + '/api/projects')).json();
    const project = projects.find((p: { slug: string }) => p.slug === SLUG);
    const previewUrl = origin + '/api/projects/' + project.id + '/task-rules?scene=release';
    const effective = async () => (await (await request.get(previewUrl)).json()).rules;
    await page.goto('/?tab=skills');
    await page.getByRole('button', { name: '新增规则', exact: true }).click();
    const form = page.getByRole('dialog').locator('form');
    await form.getByLabel('适用项目').selectOption(project.id);
    await form.getByLabel('适用场景').selectOption('release');
    await form.getByLabel('草稿正文').fill(requirement);
    await form.getByRole('button', { name: '保存草稿' }).click();
    await form.getByRole('button', { name: 'AI 分析' }).click();
    await expect(form.getByRole('alert')).toContainText('草稿已保留');
    await expect(form.getByRole('button', { name: '确认原文生效' })).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: '编辑草稿' }).first().click();
    await expect(form.getByLabel('草稿正文')).toHaveValue(requirement);
    const createdOrder = await request.post(origin + '/api/projects/' + project.id + '/work-orders', { data: {
      title: '客服上线走查', goal: '客服查询入口发布说明', ruleScene: 'release',
    } });
    expect(createdOrder.ok()).toBeTruthy();
    const sourceId = (await createdOrder.json()).workOrder.id;
    const otherOrder = await request.post(origin + '/api/projects/' + project.id + '/work-orders', {data:{
      title:'客服验收依据备选', goal:'复查确认范围', ruleScene:'release'}});
    const otherId = (await otherOrder.json()).workOrder.id;
    await page.reload();
    await page.getByRole('button', { name: '编辑草稿' }).first().click();
    await form.getByLabel('举证工单').selectOption(sourceId);
    const config = await request.post(origin + '/api/integrations', { data: {
      provider: 'llm', projectId: project.id, name: '本地测试模型',
      config: { baseUrl, apiKey: 'fixture', model: 'local-test' },
    } });
    expect(config.ok()).toBeTruthy();
    for (const [decision, label] of [['duplicate', '内容重复'], ['conflict', '规则冲突'], ['revise', '需要修改']]) {
      verdict = decision;
      await form.getByRole('button', { name: 'AI 分析' }).click();
      await expect(form.getByText(label)).toBeVisible();
      await expect(form.getByText(/命中规则：核对发布范围/)).toBeVisible();
      await expect(form.getByRole('button', { name: '确认原文生效' })).toHaveCount(0);
    }
    verdict = 'supplement';
    await form.getByRole('button', { name: 'AI 分析' }).click();
    await expect(form.getByText('可补充')).toBeVisible();
    await expect(form.getByText('代价与取舍：增加一次客服核对')).toBeVisible();
    expect(await effective()).not.toContainEqual(expect.objectContaining({ content: requirement }));
    failRuleList = true;
    await form.getByRole('button', { name: '确认原文生效' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('[id^="method-rule-"]').filter({hasText:requirement}).getByText('已启用',{exact:true})).toBeVisible();
    failRuleList = false;
    expect(await effective()).toContainEqual(expect.objectContaining({ content: requirement }));
    const builtin = page.getByText('核对发布范围', { exact: true });
    await builtin.click();
    const select = page.getByLabel('适用项目');
    await select.selectOption(project.id);
    const overrideGroup = page.getByRole('group', { name: '项目规则覆盖' });
    const override = overrideGroup.getByLabel('项目专用草稿');
    await override.fill('客服发布前核对上线批次和记录入口');
    let releaseWrite!: () => void;
    waitForWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
    try {
      await overrideGroup.getByRole('button', { name: '保存项目草稿' }).click();
      await expect(select).toBeDisabled();
      await builtin.click();
      await builtin.click();
      await page.getByLabel('适用项目').selectOption(project.id);
      await expect(override).toHaveCount(0);
    } finally { releaseWrite(); }
    await expect(select).toBeEnabled();
    await overrideGroup.getByLabel('举证工单').selectOption(sourceId);
    let releaseProof!: () => void;
    waitForProof = new Promise<void>(resolve => {releaseProof=resolve;});
    try {
      await overrideGroup.getByRole('button', { name: 'AI 分析' }).click();
      await expect.poll(() => proofRequested).toBe(true);
      await overrideGroup.getByLabel('举证工单').selectOption(otherId);
    } finally { releaseProof(); }
    await expect(overrideGroup.getByLabel('举证工单')).toHaveValue(otherId);
    await expect(overrideGroup.getByRole('button',{name:'确认原文生效'})).toHaveCount(0);
    await overrideGroup.getByLabel('举证工单').selectOption(sourceId);
    await expect(overrideGroup.getByText('可补充', { exact: true })).toBeVisible();
    expect(await effective()).not.toContainEqual(expect.objectContaining({ content: await override.inputValue() }));
    failNextOverrideRead = true;
    await overrideGroup.getByRole('button', { name: '确认原文生效' }).click();
    await expect(overrideGroup.getByText('项目设置已确认，但未能刷新当前状态。')).toBeVisible();
    await expect(overrideGroup.getByRole('button',{name:'确认原文生效'})).toHaveCount(0);
    await overrideGroup.getByRole('button',{name:'重新读取项目设置'}).click();
    await expect(overrideGroup.getByText('项目当前状态：使用项目正文')).toBeVisible();
    expect(await effective()).toContainEqual(expect.objectContaining({ content: await override.inputValue() }));
    await overrideGroup.getByRole('button', { name: '恢复继承' }).click();
    await expect(overrideGroup.getByText('已恢复继承', { exact: true })).toBeVisible();
    await page.goto('/?project=' + SLUG + '&tab=work-orders');
    await page.getByRole('button', { name: '新建协作工单' }).first().click();
    await page.getByText('本次生效规则', { exact: false }).first().click();
    const preview = page.locator('details').filter({ has: page.locator('summary', { hasText: '本次生效规则' }) });
    await expect(preview).toContainText('用事实定义用户问题');
    await expect(preview).not.toContainText(requirement);
    await expect(page.getByLabel('适用场景')).toHaveCount(0);
    await page.locator('form textarea').first().fill('为客户整理本次版本的发布说明');
    await expect(preview).toContainText(requirement);
    await expect(preview).not.toContainText('明确状态流转');
  } finally {
    await app.close();
    model.close();
    if (oldTargets === undefined) delete process.env.SURIA_V2_MODEL_TARGETS;
    else process.env.SURIA_V2_MODEL_TARGETS = oldTargets;
  }
});
