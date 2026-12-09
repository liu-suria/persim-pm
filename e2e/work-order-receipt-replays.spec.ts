import { expect, test } from '@playwright/test';
import { openWorkOrderProcess } from './support/sections';

test('负责人可从特定返工回执打开同一份冻结简报并核对原交付',async ({page}) => {
  const project = (await (await page.request.get('/api/projects')).json()).projects.find((p:{slug:string}) => p.slug === 'persim-demo');
  const {workOrder} = await (await page.request.post('/api/projects/' + project.id + '/work-orders',{data:{goal:'调查为什么门店漏单'}})).json();
  const base = '/api/work-orders/' + workOrder.id;
  async function stage(data:Record<string,unknown>) {
    const r = await page.request.post(base + '/stage-action',{data});
    expect(r.ok(),await r.text()).toBeTruthy();
  }
  await stage({action:'confirm_scope',scope:{acceptance:['访谈收银员']}});
  const brief = await (await page.request.get(base + '/brief')).json();
  await stage({action:'submit_review',briefVersionId:brief.version.id,deliveryReport:{
    content:'一线观察到重复录入',evidence:'已记录当班访谈',counterEvidence:'晚班样本不足',decision:'continue'}});
  await stage({action:'rework',note:'补晚班依据'});
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + workOrder.id);
  await openWorkOrderProcess(page);
  await page.getByText('历史回执与模型回放',{exact:true}).click();
  const row = page.locator('section').filter({has:page.getByText('打回返工',{exact:true})}).filter({has:page.getByText('补晚班依据',{exact:true})}).last();
  await row.getByRole('button',{name:'从此回执创建回放'}).click();
  await row.getByRole('link',{name:'查看此回执的回放'}).click();
  await expect(page.getByText('来源回执 · 打回返工')).toBeVisible();
  await expect(page.getByText('补晚班依据',{exact:true})).toBeVisible();
  await expect(page.getByText('访谈收银员',{exact:true}).first()).toBeVisible();
  await page.getByText('查看交付',{exact:true}).first().click();
  await expect(page.locator('td pre').first()).toContainText('一线观察到重复录入');
});
