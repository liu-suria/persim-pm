import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { openProjectIntake, openRequirementSources } from './support/sections';

// Let the real API commit the write, then hold its reply while the user edits.
async function holdReply(page: Page, path: string, method: string) {
  let arrived!: () => void, release!: () => void, delivered!: () => void;
  const committed = new Promise<void>(resolve => { arrived = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const complete = new Promise<void>(resolve => { delivered = resolve; });
  let held = false;
  await page.route(url => url.pathname === path, async route => {
    if (held || route.request().method() !== method) return route.continue();
    held = true;
    const response = await route.fetch();
    if (!response.ok()) throw new Error(await response.text());
    arrived();
    await waiting;
    await route.fulfill({ response });
    delivered();
  });
  return { committed, release, complete };
}
async function project(request: APIRequestContext) {
  const { projects } = await (await request.get('/api/projects')).json();
  return projects.find((item: { slug: string }) => item.slug === 'persim-demo');
}
async function requirement(request: APIRequestContext) {
  const demo = await project(request);
  const made = await request.post('/api/projects/' + demo.id + '/requirements', { data: { title: '慢响应草稿核对' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await made.json();
  return { url: '/api/projects/' + demo.id + '/requirements/' + id + '/outcome', view: '/?project=persim-demo&tab=requirements&req=' + id };
}

test('收藏原话后继续输入，同一来源的第二条原话可直接再次保存', async ({ page, request }) => {
  const demo = await project(request);
  const url = '/api/projects/' + demo.id + '/intake';
  const key = '门店-' + Date.now();
  await page.goto('/?project=persim-demo&tab=overview');
  await openProjectIntake(page);
  const box = page.getByRole('region', {name:'先记原话'});
  const quote = box.getByRole('textbox', {name:'原话', exact:true});
  const source = box.getByLabel('来源', { exact:true });
  const save = box.getByRole('button', {name:'收藏暂存'});
  await source.fill(key);
  await quote.fill('第一次原话');
  const delay = await holdReply(page, url, 'POST');
  await save.click();
  await delay.committed;
  await quote.fill('第二次原话');
  delay.release();
  await expect(save).toBeEnabled();
  await expect(source).toHaveValue(key);
  await expect(quote).toHaveValue('第二次原话');
  await save.click();
  await expect(quote).toHaveValue('');
  const rows = (await (await request.get(url)).json()).items as { source: string; quote: string }[];
  expect(rows.filter(row => row.source === key).map(row => row.quote).sort()).toEqual(['第一次原话','第二次原话'].sort());
});

test('保存观察计划及回看时可继续编辑，到期锁定时仍看得到刚写的计划', async ({ page, request }) => {
  const { url, view } = await requirement(request);
  const today = (await (await request.get(url)).json()).today;
  await page.goto(view);
  await openRequirementSources(page);
  const panel = page.getByRole('region', {name:'上线结果回看'});
  const expectation = panel.getByLabel('可检验的预期', {exact:true});
  const date = panel.getByLabel('观察日期（', {exact:false});
  await expectation.fill('计划 A');
  await date.fill('2099-12-01');
  const delay = await holdReply(page, url, 'PUT');
  await panel.getByRole('button', {name:'保存观察计划'}).click();
  await delay.committed;
  await expectation.fill('计划 B');
  await date.fill(today);
  delay.release();
  await expect(panel.getByRole('button', {name:'保存观察计划'})).toBeEnabled();
  await expect(expectation).toHaveValue('计划 B');
  expect((await (await request.get(url)).json()).outcome).toMatchObject({revision:1, expectation:'计划 A'});
  const due = await holdReply(page, url, 'PUT');
  await panel.getByRole('button', {name:'保存观察计划'}).click();
  await due.committed;
  await expectation.fill('到期前写的计划 C');
  due.release();
  await expect(panel.getByLabel('未保存的预期')).toHaveValue('到期前写的计划 C');
  const actual = panel.getByLabel('实际结果');
  await actual.fill('结果 A');
  await panel.getByLabel('来源证据链接').fill('https://example.org/receipts');
  await panel.getByLabel('决定').selectOption('continue');
  const result = await holdReply(page, url, 'PUT');
  await panel.getByRole('button', {name:'保存回看结果'}).click();
  await result.committed;
  await actual.fill('结果 B');
  await panel.getByLabel('发布后样本数').fill('9');
  await panel.getByLabel('发布后事件数').fill('3');
  result.release();
  await expect(panel.getByRole('button', {name:'保存回看结果'})).toBeEnabled();
  await expect(panel.getByLabel('未保存的预期')).toHaveValue('到期前写的计划 C');
  expect((await (await request.get(url)).json()).outcome).toMatchObject({revision:3, expectation:'计划 B', actual:'结果 A'});
  await panel.getByRole('button', {name:'保存回看结果'}).click();
  await expect(panel.getByRole('button', {name:'保存回看结果'})).toBeDisabled();
  await expect.poll(async () => (await (await request.get(url)).json()).outcome).toMatchObject({revision:4, actual:'结果 B', measurement:{after:{total:9, events:3}}});
  await panel.getByRole('button',{name:'放弃这份计划草稿'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃草稿'}).click();
  await expect(panel.getByLabel('未保存的预期')).toHaveCount(0);
});

test('规则草稿关闭和 Escape 都保留草稿，慢保存后 AI 只分析已保存的正文', async ({ page }) => {
  await page.goto('/?tab=skills');
  const add = page.getByRole('button',{name:'新增规则',exact:true});
  await add.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button',{name:'关闭'}).click();
  await expect(dialog).toHaveCount(0);
  await add.click();
  const content = dialog.getByLabel('草稿正文');
  await content.fill('保存规则 A：核对签收人');
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
  await expect(content).toHaveValue('保存规则 A：核对签收人');
  const hold = await holdReply(page, '/api/knowledge/rules', 'POST');
  await dialog.getByRole('button',{name:'保存草稿'}).click();
  await hold.committed;
  await content.fill('保存规则 B：另核对交接时间');
  hold.release();
  await expect(dialog.getByRole('button',{name:'AI 分析'})).toBeDisabled();
  await expect(content).toHaveValue('保存规则 B：另核对交接时间');
  await dialog.getByRole('button',{name:'保存草稿'}).click();
  await expect(dialog.getByRole('button',{name:'AI 分析'})).toBeEnabled();
  await expect(dialog.getByRole('button',{name:'确认原文生效'})).toHaveCount(0);
  await content.fill('临时更改');
  await dialog.getByRole('button',{name:'关闭'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃修改'}).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole('button',{name:'编辑草稿'}).first().click();
  await expect(content).toHaveValue('保存规则 B：另核对交接时间');
});

test('在原话保存中切换项目，保留或放弃输入都不会将两项目的记录混用', async ({ page, request }) => {
  const demo = await project(request);
  const name = '独立门店 ' + Date.now();
  const made = await request.post('/api/projects', {data:{name, slug:'intake-switch-' + Date.now()}});
  expect(made.ok(),await made.text()).toBeTruthy();
  const { id: other } = await made.json();
  await page.goto('/?project=persim-demo&tab=overview');
  await openProjectIntake(page);
  const intake = page.getByRole('region',{name:'先记原话'});
  const quote = intake.getByRole('textbox',{name:'原话',exact:true});
  await intake.getByLabel('来源',{exact:true}).fill(name);
  await quote.fill('原项目提交的 A');
  const delay = await holdReply(page, '/api/projects/' + demo.id + '/intake', 'POST');
  await intake.getByRole('button',{name:'收藏暂存'}).click();
  await delay.committed;
  await quote.fill('留在原项目的 B');
  const switchProject = async () => {
    await page.getByTitle(demo.name,{exact:true}).first().click();
    await page.getByPlaceholder('快速切换项目...').fill(name);
    await page.getByRole('button',{name:new RegExp(name)}).click();
  };
  await switchProject();
  await page.getByRole('alertdialog').getByRole('button',{name:'留在当前页'}).click();
  await expect(quote).toHaveValue('留在原项目的 B');
  await switchProject();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃修改并继续'}).click();
  await openProjectIntake(page);
  await expect(quote).toHaveValue('');
  await quote.fill('新项目的 C');
  delay.release();
  await delay.complete;
  await expect(quote).toHaveValue('新项目的 C');
  expect((await (await request.get('/api/projects/' + other + '/intake')).json()).items).toEqual([]);
});

test('跨观察日期未提交的计划仍可取回', async ({page, request}) => {
  const {url, view} = await requirement(request);
  const savedDate = '2099-06-01';
  expect((await request.put(url,{data:{action:'plan',revision:0,expectation:'已保存的预期',observeOn:savedDate}})).ok()).toBeTruthy();
  await page.clock.install();
  let crossedMidnight = false;
  await page.route(link=>link.pathname===url,async route=>{
    const server = await route.fetch();
    const json = await server.json();
    const today = crossedMidnight ? savedDate : '2099-05-31';
    await route.fulfill({response:server,json:{...json,today,projectToday:today,nextDayAt:new Date(await page.evaluate(()=>Date.now())+60_000).toISOString()}});
  });
  await page.goto(view);
  await openRequirementSources(page);
  const panel = page.getByRole('region',{name:'上线结果回看'});
  await panel.getByLabel('可检验的预期',{exact:true}).fill('午夜前补写的草稿');
  crossedMidnight = true;
  await page.clock.fastForward(65_000);
  await expect(panel.getByLabel('未保存的预期')).toHaveValue('午夜前补写的草稿');
  await page.getByRole('button',{name:/PRD 文档/}).first().click();
  await page.getByRole('alertdialog').getByRole('button',{name:'留在当前页'}).click();
  await expect(panel.getByLabel('未保存的预期')).toHaveValue('午夜前补写的草稿');
  await expect(panel.getByLabel('实际结果')).toBeVisible();
  expect((await (await request.get(url)).json()).outcome.expectation).toBe('已保存的预期');
});
