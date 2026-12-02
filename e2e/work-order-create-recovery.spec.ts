import { test, expect } from '@playwright/test';

test('创建结果可直接打开，简报及剪贴板失败均可恢复', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  const form = page.getByRole('dialog', { name: '新建协作工单' });
  const goal = form.getByPlaceholder(/客户扫码提交售后工单/);
  const text = '调查预约失败的原因并提交证据';
  const ideaName = form.getByPlaceholder('例如：服务商月度结算对账与异常申诉');
  await ideaName.fill('调查门店意见');
  await expect(ideaName).toHaveValue('调查门店意见');
  await form.getByLabel('工单归属').selectOption('existing');
  await form.getByRole('button',{name:/创建协作工单并生成/}).click();
  await expect(form.getByRole('alert')).toContainText('请先用一句话描述');
  await form.getByLabel('工单归属').selectOption('new');
  await expect(ideaName).toHaveValue('调查门店意见');
  await goal.fill(text);
  let created = '', attempts = 0;
  await page.route('**/api/projects/*/work-orders', async route => {
    if (route.request().method() === 'POST') {
      if (++attempts === 1) return route.fulfill({ status: 503, json: { error: '创建服务暂时不可用' } });
      const response = await route.fetch();
      created = (await response.json()).workOrder.id;
      return route.fulfill({ response });
    }
    if (created) return route.fulfill({ status: 503, json: { error: '列表刷新失败' } });
    return route.continue();
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/api/work-orders/*/brief', async route => {
    if (++reads === 1) {
      await hold;
      return route.fulfill({ status: 503, json: { error: '简报读取失败' } });
    }
    return route.continue();
  });
  const submit = form.getByRole('button', { name: /创建协作工单并生成/ });
  try {
    await submit.click();
    await expect(form.getByRole('alert')).toHaveText('创建服务暂时不可用');
    await expect(goal).toHaveValue(text);
    await submit.click();
    const result = page.getByRole('dialog', { name: '工单已创建' });
    await expect(result.getByRole('status')).toHaveText('正在读取工单简报…');
    await expect(result.getByRole('button', { name: '进入协作工单详情' })).toBeEnabled();
    release();
    await result.getByRole('button', { name: '重新读取简报' }).click();
    await expect(result.getByLabel('工单简报正文')).not.toHaveValue('');
    // A real failure: the Clipboard API is refused and so is the fallback copy.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: {writeText: async () => { throw new Error('clipboard denied'); }},
      });
      document.execCommand = () => false;
    });
    await result.getByRole('button', { name: '一键复制给 Agent' }).click();
    await expect(result.getByRole('alert')).toContainText('手动复制');
    await expect(result.getByLabel('工单简报正文')).not.toHaveValue('');
    await result.getByRole('button', { name: '进入协作工单详情' }).click();
    await expect(page).toHaveURL(new RegExp('wo=' + created));
    await expect(page.getByRole('heading', { name: text, exact: true })).toBeVisible();
    expect(attempts).toBe(2);
  } finally { release(); }
});

test('创建响应中断后用同一请求恢复原工单与需求，沿用项目的自定义优先级', async ({page, request}) => {
  const slug = 'order-retry-' + Date.now();
  const project = await (await request.post('/api/projects', {data:{slug,name:'工单重试'}})).json();
  const base = '/api/projects/' + project.id;
  const config = await request.put(base + '/dictionaries', { data: {priorities:[
    {key:'routine',label:'常规办理',enabled:true,isDefault:true,sortOrder:0, color:'#334455'},
    {key:'asap',label:'尽快处理',enabled:true,sortOrder:1, color:'#882244'},
  ]} });
  expect(config.ok(), await config.text()).toBeTruthy();
  await page.goto('/?project='+slug+'&tab=work-orders');
  await page.getByRole('button', {name:'新建协作工单'}).first().click();
  const dialog = page.getByRole('dialog', {name:'新建协作工单'});
  await dialog.getByPlaceholder(/客户扫码提交售后工单/).fill('实现退款申请页面');
  await expect(dialog.getByLabel('优先级').locator('option[value="asap"]')).toHaveText('尽快处理');
  let key = '', id = '', requests = 0;
  await page.route('**/api/projects/*/work-orders', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const payload = route.request().postDataJSON();
    expect(payload.priority).toBeUndefined();
    if (++requests === 1) {
      key = payload.requestId;
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      id = (await response.json()).workOrder.id;
      return route.abort('failed');
    }
    expect(payload.requestId).toBe(key);
    return route.continue();
  });
  const submit = dialog.getByRole('button',{name:/创建协作工单并生成/});
  await submit.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await submit.click();
  await page.getByRole('button',{name:'进入协作工单详情'}).click();
  await expect(page).toHaveURL(new RegExp('wo='+id));
  await page.reload();
  await expect(page.getByRole('heading',{name:/新需求：实现退款申请页面/})).toBeVisible();
  const orders = (await (await request.get(base+'/work-orders')).json()).workOrders;
  expect(orders.map((o:{id:string;priority:string})=>[o.id,o.priority])).toEqual([[id,'routine']]);
  expect((await (await request.get(base+'/requirements')).json()).requirements).toHaveLength(1);
});

test('只读审阅人可阅读工单和讨论，不会进入需要负责人权限的新建、范围和复盘表单', async ({page,request}) => {
  const created = await request.post('/api/projects', { data: { name: '工单审阅权限', slug: 'reviewer-' + Date.now() } });
  expect(created.status()).toBe(201);
  const project = await created.json();
  const title = '协作工单权限核对 '+Date.now();
  const wo = (await (await request.post('/api/projects/'+project.id+'/work-orders',{data:{goal:title}})).json()).workOrder;
  await page.route('**/api/auth/me',route=>route.fulfill({json:{
    authRequired:true,authenticated:true,needsSetup:false,
    user:{id:'reader',username:'reader',displayName:'审阅人',role:'reviewer'}
  }}));
  await page.goto('/?project=' + project.slug + '&tab=work-orders');
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: '协作工单', exact: true })).toBeVisible();
  await expect(page.getByRole('button',{name:'新建协作工单'})).toHaveCount(0);
  await page.goto('/?project=' + project.slug + '&tab=work-orders&wo=' + wo.id);
  await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
  await expect(page.getByTitle('更多操作')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/沉淀经验到方法库|范围调整|删除此协作工单/})).toHaveCount(0);
  await expect(page.getByLabel('手动流转协作工单状态')).toHaveCount(0);
});
