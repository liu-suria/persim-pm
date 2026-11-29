import { expect,test } from '@playwright/test';

test('单笔和批量都逐单展示定稿体检并记录负责人例外理由',async({page})=>{
  const project=(await (await page.request.get('/api/projects')).json()).projects.find((p:{slug:string})=>p.slug==='persim-demo');
  const p='/api/projects/'+project.id;
  async function create(title:string) {
    const req=(await (await page.request.post(p+'/requirements',{data:{title}})).json()).id;
    const wo=(await (await page.request.post(p+'/work-orders',{data:{title,goal:'修改产品原型',requirementId:req}})).json()).workOrder;
    const draft=await page.request.put('/api/drafts/requirement_prd/'+req,{data:{content:'# 背景\n【待核验】'}});
    expect(draft.ok(),await draft.text()).toBeTruthy();
    const scoped=await page.request.post('/api/work-orders/'+wo.id+'/stage-action',{data:{action:'confirm_scope'}});
    expect(scoped.ok(),await scoped.text()).toBeTruthy();
    const submitted=await page.request.post('/api/work-orders/'+wo.id+'/stage-action',{data:{action:'submit_review'}});
    expect(submitted.ok(),await submitted.text()).toBeTruthy();
    return wo.id;
  }
  const single=await create('单笔定稿体检');
  const url='/?project=persim-demo&tab=work-orders';
  await page.goto(url+'&wo='+single);
  await page.getByRole('button',{name:'通过验收',exact:true}).click();
  const dialog=page.getByRole('alertdialog');
  await expect(dialog).toContainText('PRD_FORBIDDEN_META_TRACE');
  await dialog.getByRole('button',{name:'取消'}).click();
  await page.getByRole('button',{name:'通过验收',exact:true}).click();
  await dialog.getByRole('textbox').fill('内部评审材料负责人核准');
  await dialog.getByRole('button',{name:'记录本单例外理由'}).click();
  await expect(dialog).toContainText('内部评审材料负责人核准');
  await dialog.getByRole('button').last().click();
  await expect(page.getByRole('button',{name:'重新打开'})).toBeVisible();
  const titles=['批量定稿体检甲','批量定稿体检乙'];
  for (const title of titles) await create(title);
  await page.goto(url);
  for (const title of titles) await page.getByRole('checkbox',{name:'选择协作工单 '+title}).check();
  await page.getByRole('button',{name:'批量验收 (2)'}).click();
  for (const title of titles) {
    await expect(dialog).toContainText(title);
    await expect(dialog).toContainText('PRD_FORBIDDEN_META_TRACE');
    await dialog.getByRole('textbox').fill(title+' · 负责人核准内部评审');
    await dialog.getByRole('button',{name:'记录本单例外理由'}).click();
  }
  for (const title of titles) await expect(dialog).toContainText(title+' · 负责人核准内部评审');
  await dialog.getByRole('button').last().click();
  for (const title of titles) await expect(page.getByRole('checkbox',{name:'选择协作工单 '+title})).toHaveCount(0);
});
