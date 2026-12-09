import { test, expect } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('a product owner archives a report, verifies its ratio, and references the original version in a requirement', async ({
  page,
  request
}) => {
  const p = await (
    await request.post('/api/projects', { data: { name: '知识试点', slug: 'material-' + Date.now() } })
  ).json();
  const req = await (
    await request.post('/api/projects/' + p.id + '/requirements', { data: { title: '试点签收' } })
  ).json();
  await page.goto('/?project=' + p.id + '&tab=materials');
  await page.getByRole('button', { name: '收录资料' }).click();
  const form = page.getByRole('form', { name: '收录项目资料' });
  await form.getByLabel('资料标题').fill('三店周报');
  await form.getByLabel('资料类别').selectOption('operations');
  await form.getByLabel('来源或提供人').fill('运营周报');
  await form
    .getByLabel('上传 UTF-8 文件', { exact: false })
    .setInputFiles({ name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from('门店,漏签,订单\n三店,18,200\n') });
  await form.getByLabel('原件可见范围').selectOption('project');
  await form.getByLabel('允许 Agent 和外发简报', { exact: false }).check();
  await form.getByRole('button', { name: '保存原件' }).click();
  const review = page.getByRole('region', { name: '资料详情' });
  await expect(review.getByRole('heading', { name: '三店周报' })).toBeVisible();
  await review.getByText('手工整理或计算候选').click();
  await review.getByLabel('引用位置').selectOption('1');
  await review.getByLabel('适用范围或待核实问题').fill('三家试点门店，本周');
  await review.getByLabel('分子列').selectOption('漏签');
  await review.getByLabel('分母列').selectOption('订单');
  await review.getByRole('button', { name: '计算本行比例' }).click();
  await review.getByRole('button', { name: '确认采用' }).click();
  await expect(review).toContainText('已确认');
  await page.getByRole('button', { name: '已确认知识', exact: true }).click();
  await page.getByRole('searchbox').fill('9%');
  await expect(page.getByRole('region', { name: '已确认知识列表' })).toContainText('三店周报 v1');
  await page.goto('/?project=' + p.id + '&tab=requirements&req=' + req.id);
  await openRequirementSources(page);
  const refs = page.getByRole('region', { name: '引用的项目知识' });
  await refs.getByRole('button', { name: '引用资料' }).click();
  await refs.getByRole('button', { name: /18 \/ 200 = 9% · v1/ }).click();
  await expect(refs.getByRole('link', { name: '来源', exact: true })).toBeVisible();
  await refs.getByRole('link', { name: '来源', exact: true }).click();
  await expect(page.getByRole('region', { name: '资料详情' })).toContainText('三店,18,200');
});

test('copying a previously opened brief rereads permissions after the source owner revokes external use', async ({
  page,
  context,
  request
}) => {
  const post = async (url: string, data: Record<string, unknown>) => {
    const r = await request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const p = await post('/api/projects', { name: '资料撤权', slug: 'material-revoke-' + Date.now() });
  const base = '/api/projects/' + p.id;
  const req = await post(base + '/requirements', { title: '试点名单' });
  const order = (await post(base + '/work-orders', { goal: '整理运营问题', requirementId: req.id })).workOrder;
  const raw = '密级样例仅限西区';
  const source =
    base +
    '/materials/' +
    (
      await post(base + '/materials', {
        title: '客户证据',
        raw,
        kind: 'research',
        visibility: 'project',
        allowAgent: true
      })
    ).id;
  const v = source + '/versions/' + (await (await request.get(source)).json()).version.id;
  await post(v + '/candidates', { statement: '西区意见', quote: raw, scope: '试点', locator: '第 1 行' });
  const f = (await (await request.get(source)).json()).findings[0].id;
  await post(v + '/review/' + f, { action: 'confirm' });
  await post(base + '/materials/references', { type: 'work_order', target: order.id, findingId: f });
  await post('/api/work-orders/' + order.id + '/stage-action', { action: 'confirm_scope' });
  const fullBrief = async () =>
    (await (await request.get('/api/work-orders/' + order.id + '/brief')).json()).fullBrief as string;
  // The workbench now previews and copies only the lightweight relay; the full brief (which carries
  // agent-visible material quotes) is pulled by the Agent through MCP. Check both halves: the
  // full brief carries the quote while external use is allowed, and the open preview's copy
  // rereads the brief so it reflects the revoke.
  expect(await fullBrief()).toContain(raw);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?project=' + p.id + '&tab=work-orders&wo=' + order.id);
  await page.getByRole('button', { name: '预览接力指令' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText(order.id);
  await expect(modal).not.toContainText(raw);
  const revoke = await request.patch(source + '/policy', {
    data: { revision: 1, visibility: 'project', allowAgent: false }
  });
  expect(revoke.ok()).toBeTruthy();
  const reread = page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/work-orders/' + order.id + '/brief',
  );
  await modal.getByRole('button', { name: '复制接力指令', exact: true }).click();
  await reread;
  await expect(modal.getByRole('button', { name: '已复制', exact: true })).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toContain(order.id);
  expect(clipboard).not.toContain(raw);
  await expect(modal).not.toContainText(raw);
  expect(await fullBrief()).not.toContain(raw);
});

test('a reviewer can verify full-width operational numbers in the scope before confirming', async ({ page }) => {
  const { createApp } = await import('../apps/server/src/app');
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.route(
      (url) => url.pathname.startsWith('/api/'),
      async (route) => {
        const url = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({
            url: origin + url.pathname + url.search,
            headers: { ...route.request().headers(), origin, referer: origin + '/' }
          })
        });
      }
    );
    const post = async (url: string, payload: Record<string, unknown>) =>
      (await app.inject({ method: 'POST', url, payload })).json();
    const p = await post('/api/projects', { name: '数据复核' });
    const raw = '本期试点率９％',
      base = '/api/projects/' + p.id + '/materials';
    const m = await post(base, { kind: 'operations', raw, title: '本期试点' });
    const { version } = (await app.inject({ url: base + '/' + m.id })).json();
    app.db
      .prepare(
        "INSERT INTO material_findings(id,version_id,statement,scope,quote,locator,method) VALUES ('numeric',?,'仅在试点','占比９％',?,'第 1 行','ai')"
      )
      .run(version.id, raw);
    await page.goto('/?project=' + p.id + '&tab=materials&material=' + m.id);
    const review = page.getByRole('region', { name: '资料详情' });
    const confirm = review.getByRole('button', { name: '确认采用' });
    await expect(confirm).toBeDisabled();
    await review.getByRole('checkbox', { name: /我已对照原始行列/ }).check();
    await confirm.click();
    await expect(review).toContainText('已确认');
    expect(app.db.prepare("SELECT status FROM material_findings WHERE id='numeric'").get()?.status).toBe('confirmed');
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
    await app.close();
  }
});

test('资料详情切换前可收回或放弃当前来源的未保存修改',async({page,request})=>{
  const p=(await (await request.post('/api/projects',{data:{name:'资料草稿',slug:'material-draft-'+Date.now()}})).json()).id;
  const base='/api/projects/'+p+'/materials';
  for(const title of ['甲原件','乙原件']) {
    const created=await request.post(base,{data:{title,raw:title,kind:'research',visibility:'private'}});
    expect(created.ok()).toBeTruthy();
    if(title === '甲原件') {
      expect((await request.post(base+'/'+(await created.json()).id+'/versions',{data:{base:1,raw:'甲原件二版',format:'text'}})).ok()).toBeTruthy();
    }
  }
  await page.goto('/?project='+p+'&tab=materials');
  await page.getByRole('button',{name:/甲原件/}).click();
  const detail=page.getByRole('region',{name:'资料详情'});
  await detail.getByText('手工整理或计算候选').click();
  await detail.getByLabel('候选结论').fill('仅针对甲的解读');
  await detail.getByText('追加来源版本').click();
  await detail.getByLabel('新版本原文').fill('甲的本次修改');
  await page.getByRole('button',{name:'已确认知识'}).click();
  const prompt=page.getByRole('alertdialog');
  await expect(prompt).toContainText('新资料版本');
  await expect(prompt).toContainText('手工候选');
  await prompt.getByRole('button',{name:'继续编辑'}).click();
  await expect(detail.getByLabel('候选结论')).toHaveValue('仅针对甲的解读');
  const picker=detail.getByLabel('来源版本');
  const currentVersion=await picker.inputValue();
  const firstVersion=await picker.locator('option').filter({hasText:'v1'}).getAttribute('value');
  await picker.selectOption(firstVersion!);
  await prompt.getByRole('button',{name:'继续编辑'}).click();
  await expect(picker).toHaveValue(currentVersion);
  await page.getByRole('button',{name:/乙原件/}).click();
  await prompt.getByRole('button',{name:'继续编辑'}).click();
  await expect(detail.getByLabel('新版本原文')).toHaveValue('甲的本次修改');
  await page.getByRole('button',{name:/乙原件/}).click();
  await prompt.getByRole('button',{name:'放弃并继续'}).click();
  await expect(detail.getByRole('heading',{name:'乙原件'})).toBeVisible();
  await detail.getByText('手工整理或计算候选').click();
  await expect(detail.getByLabel('候选结论')).toHaveValue('');
});

test('引用反馈和自行收录的原文、来源和外发授权彼此独立',async({page,request})=>{
  const p=(await (await request.post('/api/projects',{data:{name:'反馈草稿',slug:'intake-draft-'+Date.now()}})).json()).id;
  const base='/api/projects/'+p;
  expect((await request.post(base+'/intake',{data:{source:'客户甲',quote:'反馈原话'}})).ok()).toBeTruthy();
  await page.goto('/?project='+p+'&tab=materials');
  await page.getByRole('button',{name:'收录资料'}).click();
  const form=page.getByRole('form',{name:'收录项目资料'});
  await form.getByLabel('资料标题').fill('我的原件');
  await form.getByLabel('来源或提供人').fill('门店记录');
  await form.getByLabel('原始资料').fill('自行采集的记录');
  await form.getByLabel('原件可见范围').selectOption('project');
  await form.getByLabel(/允许 Agent/).check();
  const input=form.getByLabel('引用已收集的客户原话');
  await input.selectOption({index:1});
  await expect(form.getByLabel('原始资料')).toHaveValue('反馈原话');
  await expect(form.getByLabel('来源或提供人')).toHaveValue('客户甲');
  await expect(form.getByLabel('原件可见范围')).toHaveValue('private');
  await expect(form.getByLabel(/允许 Agent/)).not.toBeChecked();
  await input.selectOption('');
  await expect(form.getByLabel('原始资料')).toHaveValue('自行采集的记录');
  await expect(form.getByLabel('来源或提供人')).toHaveValue('门店记录');
  await expect(form.getByLabel('原件可见范围')).toHaveValue('project');
  await expect(form.getByLabel(/允许 Agent/)).toBeChecked();
  await form.getByRole('button',{name:'保存原件'}).click();
  await expect(page.getByRole('region',{name:'资料详情'})).toContainText('自行采集的记录');
});

test('追加版本只保存提交时的原文，等待响应时的修改和候选留在原版本',async({page,request})=>{
  const p=(await (await request.post('/api/projects',{data:{name:'版本回执',slug:'material-save-'+Date.now()}})).json()).id;
  const base='/api/projects/'+p+'/materials';
  const source=(await (await request.post(base,{data:{title:'交接资料',raw:'原版原文',kind:'research',visibility:'private'}})).json()).id;
  await page.goto('/?project='+p+'&tab=materials');
  await page.getByRole('button',{name:/交接资料/}).click();
  const detail=page.getByRole('region',{name:'资料详情'});
  await detail.getByText('追加来源版本').click();
  const raw=detail.getByLabel('新版本原文');
  await raw.fill('已提交的第二版');
  let release!:()=>void;
  const gate=new Promise<void>(r=>{release=r;});
  await page.route('**'+base+'/'+source+'/versions',async route=>{
    const response=await route.fetch();
    await gate;
    await route.fulfill({response});
  });
  await detail.getByRole('button',{name:'保存新版本'}).click();
  await expect(detail.getByRole('button',{name:'正在保存新版本…'})).toBeDisabled();
  await raw.fill('保存期间补写的下一版');
  await detail.getByText('手工整理或计算候选').click();
  await detail.getByLabel('候选结论').fill('原版的判断');
  release();
  await expect(detail.getByRole('button',{name:'查看已保存版本'})).toBeVisible();
  await expect(detail.getByLabel('来源版本').locator('option')).toHaveCount(2);
  await expect(raw).toHaveValue('保存期间补写的下一版');
  await expect(detail.getByLabel('候选结论')).toHaveValue('原版的判断');
  await detail.getByRole('button',{name:'查看已保存版本'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
  await expect(raw).toHaveValue('保存期间补写的下一版');
  const actual=(await (await request.get(base+'/'+source)).json());
  expect(actual.raw).toBe('已提交的第二版');
});

test('AI 轮询 503 后可重读并保留草稿，撤销读取后会立即清除详情',async({page,request})=>{
  const p=(await (await request.post('/api/projects',{data:{name:'轮询恢复',slug:'material-retry-'+Date.now()}})).json()).id;
  const base='/api/projects/'+p+'/materials';
  const source=(await (await request.post(base,{data:{title:'样本研究',raw:'受限原始数据',kind:'research',visibility:'private'}})).json()).id;
  let state:'running'|'unavailable'|'denied'='running';
  await page.route(url=>url.pathname===base+'/'+source,async route=>{
    if(state!=='running') {
      await route.fulfill({status:state==='denied'?403:503,json:{error:state==='denied'?'权限撤销':'轮询暂不可用'}});
      return;
    }
    const response=await route.fetch();
    const data=await response.json();
    await route.fulfill({json:{...data,version:{...data.version,analysis:'running'}}});
  });
  await page.goto('/?project='+p+'&tab=materials');
  await page.getByRole('button',{name:/样本研究/}).click();
  const detail=page.getByRole('region',{name:'资料详情'});
  await detail.getByText('手工整理或计算候选').click();
  const input=detail.getByLabel('候选结论');
  await input.fill('待保存观点');
  state='unavailable';
  await expect(detail.getByRole('alert')).toContainText('轮询暂不可用');
  await expect(input).toHaveValue('待保存观点');
  await input.fill('停机期间补充的观点');
  state='running';
  await detail.getByRole('button',{name:'重试读取资料'}).click();
  await expect(detail.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue('停机期间补充的观点');
  state='denied';
  await expect(page.getByRole('alert')).toContainText('权限撤销');
  await expect(detail).toHaveCount(0);
  await expect(page.getByText('受限原始数据',{exact:true})).toHaveCount(0);
});
