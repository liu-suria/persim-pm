import { test, expect } from '@playwright/test';
import { issueDevToken } from './support/dev-token';

test('the same decision can be answered on the home dashboard or in the order discussion and reaches the Agent', async ({
  page, playwright, baseURL
}, testInfo) => {
  const p = (await (await page.request.get('/api/projects')).json()).projects.find(
    (x: { slug: string }) => x.slug === 'persim-demo'
  );
  const post = async (url: string, data: Record<string, unknown>) => {
    const r = await page.request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const id = (await post('/api/projects/' + p.id + '/work-orders', { goal: '调查门店为什么漏单' })).workOrder.id;
  const base = '/api/work-orders/' + id;
  await post(base + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['追踪原始订单'] } });
  const token = await issueDevToken(page.request, playwright, baseURL, p.id, {
    label: '原会话研究助手',
    track: 'product'
  });
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await page.request.post(String(testInfo.config.metadata.apiURL) + '/mcp', {
      headers: { authorization: 'Bearer ' + token },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { workOrderId: id, ...args } } }
    });
    const result = (await res.json()).result;
    expect(result.isError, result.content[0].text).toBeFalsy();
    return JSON.parse(result.content[0].text);
  };
  const q1 = '门店按哪个班次核对？' + id,
    q2 = '把哪份表作为依据？' + id;
  const first = (await tool('record_work_order_conversation', { decisionQuestion: q1, taskId: 'report' })).questionId;
  const second = (await tool('record_work_order_conversation', { decisionQuestion: q2, taskId: 'report' })).questionId;
  await page.goto('/?project=persim-demo&tab=overview');
  await page.getByText(q1, { exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '回答待拍板问题' });
  await dialog.getByLabel('负责人答复', { exact: true }).fill('按门店晚班');
  await dialog.getByRole('button', { name: '确认答复', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(q1, { exact: true })).toHaveCount(0);
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + id);
  await page.getByLabel('讨论或答复').selectOption(second);
  const composer = page.getByPlaceholder(/输入沟通补充说明/);
  await composer.fill('以每日盘点表为准');
  let resume!: () => void;
  let started!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  const sent = new Promise<void>(resolve => { started = resolve; });
  let answerRequests = 0;
  await page.route('**' + base + '/decisions', async route => {
    if (route.request().method() === 'POST') {
      answerRequests++;
      started();
      await held;
    }
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: '提交此问题的答复' }).click();
    await sent;
    await composer.press('Control+Enter');
    await composer.fill('继续核对盘点表上的门店编号');
  } finally { resume(); }
  await expect(page.getByRole('button', { name: '提交沟通留档' })).toBeEnabled();
  await expect(composer).toHaveValue('继续核对盘点表上的门店编号');
  expect(answerRequests).toBe(1);
  await composer.press('Control+Enter');
  await expect(composer).toHaveValue('');
  await expect(page.getByText('继续核对盘点表上的门店编号', {exact:true})).toBeVisible();
  await page.unroute('**' + base + '/decisions');
  const answers = (await tool('get_work_order_relay', {})).ownerDecisions;
  expect(answers.find((q: { id: string }) => q.id === first).answer).toBe('按门店晚班');
  expect(answers.find((q: { id: string }) => q.id === second).answer).toBe('以每日盘点表为准');
  const offline = {
    workOrderId: id,
    taskId: 'report',
    messageId: id + '/off-thread/7',
    question: '收据必须留存吗？',
    ownerReply: '必须留存电子收据。',
    scopeQuestion: true
  };
  await page.getByPlaceholder(/输入沟通补充说明/).fill('离线拍板\n' + JSON.stringify(offline));
  await page.getByRole('button', { name: '提交沟通留档' }).click();
  const offlineDialog = page.getByRole('dialog', { name: '确认验收条件答复' });
  await expect(offlineDialog.getByRole('textbox', { name: '负责人答复' })).toHaveValue(offline.ownerReply);
  await offlineDialog.getByRole('button', { name: '确认答复并保留原验收条件' }).click();
  await expect(offlineDialog).toHaveCount(0);
  expect((await (await page.request.get(base + '/decisions')).json()).acceptance).toEqual(['追踪原始订单']);
  const scopeQ = (
    await tool('record_work_order_conversation', {
      decisionQuestion: '同时验证主管复核吗？' + id,
      taskId: 'report',
      scopeQuestion: true
    })
  ).questionId;
  await tool('record_work_order_conversation', {
    questionId: scopeQ,
    ownerReply: '必须有主管签名',
    externalMessageId: 'mobile-' + id
  });
  await page.reload();
  await page.getByLabel('讨论或答复').selectOption(scopeQ);
  await page.getByPlaceholder(/输入沟通补充说明/).fill('拍板 ' + scopeQ + '\n离线建议');
  await page.getByRole('button', { name: '提交此问题的答复' }).click();
  const local = page.getByRole('dialog', { name: '确认验收条件答复' });
  await expect(local.getByRole('textbox', { name: '负责人答复' })).toHaveValue('离线建议');
  await local.getByRole('button', { name: '返回讨论' }).click();
  await page.goto('/?project=persim-demo&tab=overview');
  await page
    .getByText('同时验证主管复核吗？' + id, { exact: true })
    .first()
    .click();
  await expect(dialog.getByLabel('负责人答复', { exact: true })).toHaveValue('必须有主管签名');
  await dialog.getByLabel('同时变更本单已确认的验收条件，并签发新简报').check();
  await dialog.getByRole('button', { name: '将转录提议加入新条件' }).click();
  await dialog.getByRole('button', { name: '确认答复并签发新验收条件' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await (await page.request.get(base + '/decisions')).json()).acceptance).toEqual([
    '追踪原始订单',
    '必须有主管签名'
  ]);
});

test('ordinary discussion serializes same-turn submits and late replies stay with their order', async ({page}) => {
  const {projects} = await (await page.request.get('/api/projects')).json();
  const project = projects.find((p: {slug:string}) => p.slug === 'persim-demo');
  async function create(title:string) {
    const res = await page.request.post('/api/projects/'+project.id+'/work-orders',{data:{goal:title,title}});
    expect(res.ok()).toBeTruthy();
    return (await res.json()).workOrder;
  }
  const a=await create('第一份讨论 '+Date.now()), b=await create('第二份讨论 '+Date.now());
  const requests = new Map<string, number>();
  const releases = new Map<string, () => void>();
  await page.route('**/work-orders/*/comments', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const id = route.request().url().split('/').at(-2)!;
    requests.set(id, (requests.get(id) ?? 0) + 1);
    await new Promise<void>(resolve => releases.set(id,resolve));
    if (id === a.id) return route.fulfill({status:500,json:{error:'前一张工单的迟到错误'}});
    return route.continue();
  });
  const composer=page.getByPlaceholder(/输入沟通补充说明/);
  const submit = page.getByRole('button',{name:'提交沟通留档'});
  try {
    await page.goto('/?project=persim-demo&tab=work-orders&wo='+a.id);
    await composer.fill('原讨论');
    await composer.evaluate(node => {
      const form = (node as HTMLTextAreaElement).form!;
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect.poll(()=>requests.get(a.id)).toBe(1);
    await page.getByRole('button',{name:'返回列表'}).click();
    await page.getByText(b.title,{exact:true}).first().click();
    await composer.fill('新讨论');
    await submit.click();
    await expect.poll(()=>requests.get(b.id)).toBe(1);
    await composer.fill('正在编辑的后续讨论');
    const oldResponse = page.waitForResponse(r => r.url().endsWith('/'+a.id+'/comments') && r.status() === 500);
    releases.get(a.id)!();
    await (await oldResponse).finished();
    await expect(submit).toBeDisabled();
    await expect(composer).toHaveValue('正在编辑的后续讨论');
    await expect(page.getByText('前一张工单的迟到错误')).toHaveCount(0);
    releases.get(b.id)!();
    await expect(page.getByText('新讨论',{exact:true})).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect(composer).toHaveValue('正在编辑的后续讨论');
    expect(requests.get(a.id)).toBe(1);
    expect(requests.get(b.id)).toBe(1);
  } finally {
    for (const release of releases.values()) release();
  }
});
