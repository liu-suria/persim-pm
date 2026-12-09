import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('到期待办跳转到需求，调整工单验收后可显式开始新的空白观察', async ({ request, page }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects;
  const project = projects.find((p: {slug:string}) => p.slug === 'persim-demo');
  const base = '/api/projects/' + project.id;
  const title = '观察轮次 ' + Date.now();
  const req = (await (await request.post(base + '/requirements', { data: { title } })).json()).id;
  const url = base + '/requirements/' + req + '/outcome';
  const today = (await (await request.get(url)).json()).today;
  expect((await request.put(url, { data: { action:'plan', revision:0, expectation:'核实首轮样本', observeOn:today } })).ok()).toBeTruthy();
  await page.goto('/?project=persim-demo&tab=overview');
  const todo = page.locator('div.cursor-pointer').filter({ hasText: title }).filter({ hasText:'核实首轮样本' }).getByRole('button',{name:'去处理'});
  await todo.click();
  await openRequirementSources(page);
  const panel = page.getByRole('region',{name:'上线结果回看'});
  await panel.getByLabel('实际结果').fill('三份里两份有签名');
  await panel.getByLabel('来源证据链接').fill('https://example.org/sample');
  await panel.getByLabel('决定').selectOption('adjust');
  await panel.getByRole('button',{name:'保存回看结果'}).click();
  await panel.getByLabel('后续动作').fill('调查缺少签名的原因');
  await panel.getByRole('button',{name:'创建后续工单'}).click();
  await expect(panel.getByRole('link',{name:/后续工单/})).toBeVisible();
  await expect(panel.getByRole('button',{name:'开启下一轮观察'})).toHaveCount(0);
  const order = (await (await request.get(url)).json()).followUps[0].workOrderId;
  const path = '/api/work-orders/' + order;
  for (const data of [{action:'confirm_scope'}, { action:'submit_review',deliveryReport:{content:'查清原因',evidence:'走访三家',counterEvidence:'一家符合',decision:'continue'}}]) {
    const response = await request.post(path + '/stage-action',{data});
    expect(response.ok(),await response.text()).toBeTruthy();
  }
  const preview = await (await request.get(path + '/acceptance-scope')).json();
  const accepted = await request.post(path + '/accept',{data:{revision:preview.revision}});
  expect(accepted.ok(),await accepted.text()).toBeTruthy();
  await page.reload();
  await openRequirementSources(page);
  await panel.getByRole('button',{name:'开启下一轮观察'}).click();
  await panel.getByLabel('下一轮可检验的预期').fill('新样本都签名');
  await panel.getByLabel('下一轮观察日期').fill('2099-12-01');
  await panel.getByRole('button',{name:'保存下一轮计划'}).click();
  await expect(panel).toContainText('当前为第 2 轮');
  await panel.getByText('第 1 轮回看 · 第 2 版').click();
  await expect(panel).toContainText('三份里两份有签名');
  await expect(panel.getByRole('link',{name:'历史来源证据'})).toHaveAttribute('href','https://example.org/sample');
  await page.goto('/?project=persim-demo&tab=overview');
  await expect(todo).toHaveCount(0);
});
