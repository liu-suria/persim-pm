import { expect, test } from '@playwright/test';
import { issueDevToken } from './support/dev-token';

test('交付日志保留待发通知，手册读取失败后可重试并重开已保存手册', async ({ request, page }) => {
  const project = await (await request.post('/api/projects', { data: { slug: 'delivery-' + Date.now(), name: '签收交付' } })).json();
  const base = '/api/projects/' + project.id;
  const req = await (await request.post(base + '/requirements', { data: { title: '门店签收' } })).json();
  expect((await request.post(base + '/versions', { data: { code: 'P1', title: '试点签收', requirementIds: [req.id] } })).ok()).toBeTruthy();
  const member = async (username: string) => {
    const res = await request.post(base + '/members', { data: { username, password: 'This-is-a-test-123', role: 'pm', canViewPrd: true } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).member.id;
  };
  const selected = await member('notify_receiver');
  await member('notify_other');
  await page.goto('/?project=' + project.id + '&tab=delivery&sub=release-logs');
  let releaseNotice!: () => void;
  const pendingNotice = new Promise<void>(resolve => { releaseNotice = resolve; });
  await page.route('**/release-notify', async route => {
    await pendingNotice;
    await route.fulfill({ status: 503, json: { error: '稍后重试' } });
  });
  await page.getByPlaceholder(/例如：发布 REQ/).fill('试点交付通知');
  await page.route('**/members', route => route.fulfill({ status: 503, json: { error: '成员暂不可读' } }));
  await page.getByRole('button', { name: '指定成员' }).click();
  await expect(page.getByRole('alert')).toContainText('成员暂不可读');
  await expect(page.getByRole('button', { name: '发布更新日志', exact: true })).toBeDisabled();
  await page.unroute('**/members');
  await page.getByRole('alert').getByRole('button', { name: '重试' }).click();
  await page.getByRole('checkbox', { name: /notify_receiver/ }).check();
  // The log has committed, but its first HTTP receipt never reaches the editor.
  let firstLogId = '';
  await page.route('**/specs', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const res = await route.fetch();
    firstLogId = (await res.json()).spec.id;
    await route.abort('connectionreset');
  }, { times: 1 });
  const publish = page.getByRole('button', { name: '发布更新日志', exact: true });
  await publish.click();
  await expect(publish).toBeEnabled();
  await expect.poll(() => firstLogId).toBeTruthy();
  const attempted = page.waitForRequest(r => r.url().endsWith('/release-notify'));
  await publish.click();
  await attempted;
  const title = page.getByPlaceholder(/例如：发布 REQ/);
  await title.fill('编辑中的下一条日志');
  releaseNotice();
  const stored = await (await request.get(base + '/specs?kind=release_log')).json();
  expect(stored.specs.map((spec: { id: string }) => spec.id)).toEqual([firstLogId]);
  const retry = page.getByRole('button', { name: '重试通知' });
  await expect(retry).toBeVisible();
  await expect(title).toHaveValue('编辑中的下一条日志');
  await title.fill('');
  await page.reload();
  await expect(retry).toBeVisible();
  await page.unroute('**/release-notify');
  const sent = page.waitForResponse(r => r.url().endsWith('/release-notify'));
  await retry.click();
  const receipt = await sent;
  expect(receipt.status()).toBe(201);
  const original = await receipt.json();
  expect(original.notification.targetMemberIds).toEqual([selected]);
  const replay = await request.post(base + '/release-notify', { data: receipt.request().postDataJSON() });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).notification.id).toBe(original.notification.id);
  await page.reload();
  await expect(retry).toHaveCount(0);

  await page.route('**/manuals', route => route.fulfill({ status: 503, json: { error: '手册暂不可读' } }));
  await page.getByRole('tab', { name: '图文培训手册' }).click();
  await expect(page.getByRole('alert')).toContainText('手册暂不可读');
  await expect(page.getByText(/尚未生成图文培训手册/)).toHaveCount(0);
  await page.unroute('**/manuals');
  await page.getByRole('alert').getByRole('button', { name: '重试' }).click();
  await expect(page.getByText(/尚未生成图文培训手册/)).toBeVisible();
  await page.getByRole('button', { name: '一键生成图文手册' }).click();
  await page.getByLabel('手册标题').fill('验收手册定版');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const saved = page.getByRole('button', { name: /验收手册定版/ });
  await expect(saved).toBeVisible();
  await page.reload();
  await saved.click();
  await expect(page.getByLabel('手册标题')).toHaveValue('验收手册定版');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '离线 HTML/PDF' }).click();
  expect((await download).suggestedFilename()).toContain('验收手册定版');
});

test('MCP 研发问题转工单后浏览器和研发令牌读取同一状态', async ({ request, page, playwright, baseURL }) => {
  const project = await (await request.post('/api/projects', { data: { slug: 'dev-issue-' + Date.now(), name: '研发工单' } })).json();
  const token = await issueDevToken(request, playwright, baseURL, project.id, { label: '联调', track: 'fullstack' });
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await request.post(String(test.info().config.metadata.apiURL) + '/dev-mcp', { headers: { authorization: 'Bearer ' + token }, data: {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args }
    } });
    expect(r.ok(), await r.text()).toBeTruthy();
    const result = (await r.json()).result;
    expect(result.isError, result.content[0].text).toBeFalsy();
    return JSON.parse(result.content[0].text);
  };
  const { issue } = await tool('report_dev_issue', { title: '收货回执字段', description: '补充状态', toTrack: 'backend' });
  await tool('update_dev_issue', { issueId: issue.id, status: 'in_progress' });
  await page.goto('/?project=' + project.id + '&tab=engineering');
  await page.getByRole('tab', { name: /联调问题/ }).click();
  const card = page.locator('#dev-issue-' + issue.id);
  await expect(card.getByRole('button', { name: '转产品协作工单' })).toBeVisible();
  const status = await card.locator('span.rounded-full').last().innerText();
  await card.getByRole('button', { name: '转产品协作工单' }).click();
  await expect(card.getByRole('button', { name: /查看.*工单/ })).toBeVisible();
  await expect(card.locator('span.rounded-full').last()).toHaveText(status);
  const persisted = (await tool('list_dev_issues', {})).issues.find((row: {id:string}) => row.id === issue.id);
  expect(persisted.status).toBe('in_progress');
  expect(persisted.workOrderId).toBeTruthy();
  await page.reload();
  await page.getByRole('tab', { name: /联调问题/ }).click();
  await expect(card.locator('span.rounded-full').last()).toHaveText(status);
});
