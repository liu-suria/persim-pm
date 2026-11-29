import { test, expect } from '@playwright/test';

test('工单放弃前保留输入，创建期间锁定提交与关闭', async ({page})=>{
  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button',{name:'新建协作工单'}).first().click();
  const dialog=page.getByRole('dialog',{name:'新建协作工单'});
  const goal=dialog.getByPlaceholder(/客户扫码提交售后工单/);
  await goal.fill('核对夜班订单');
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'继续填写'}).click();
  await expect(goal).toHaveValue('核对夜班订单');
  let finishPolish!:()=>void;
  const polishGate=new Promise<void>(r=>{finishPolish=r;});
  await page.route('**/work-orders/polish-prompt',async route=>{
    await polishGate;
    await route.fulfill({json:{ok:true,polishedGoal:'延迟的旧建议',model:'fixture'}});
  });
  await dialog.getByRole('button',{name:/内置 AI 完善/}).click();
  await expect(dialog.getByRole('button',{name:/内置 AI 完善中/})).toBeVisible();
  await goal.fill('我已补充夜班交接证据');
  const returned=page.waitForResponse('**/work-orders/polish-prompt');
  finishPolish();
  await returned;
  await expect(goal).toHaveValue('我已补充夜班交接证据');
  await dialog.getByRole('button',{name:/内置 AI 完善/}).click();
  await expect(goal).toHaveValue('延迟的旧建议');
  await goal.fill('保留手动补充的细节');
  await dialog.getByRole('button',{name:'还原原话'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'保留修改'}).click();
  await expect(goal).toHaveValue('保留手动补充的细节');
  await dialog.getByRole('button',{name:'还原原话'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'还原原话'}).click();
  await expect(goal).toHaveValue('我已补充夜班交接证据');
  let release!:()=>void;
  const gate=new Promise<void>(r=>{release=r;});
  let submitted=0;
  await page.route('**/api/projects/*/work-orders',async route=>{
    if(route.request().method()==='POST'){ submitted++; await gate; }
    await route.continue();
  });
  await dialog.getByRole('button',{name:/创建协作工单并生成/}).click();
  await expect(dialog.getByRole('button',{name:'正在创建工单…'})).toBeDisabled();
  await expect(dialog.getByRole('button',{name:'关闭',exact:true})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  release();
  await expect(page.getByRole('button',{name:'进入协作工单详情'})).toBeVisible();
  expect(submitted).toBe(1);
});

test('资料来源和权限设置可跨视图继续编辑，主动放弃需要确认',async({page})=>{
  await page.goto('/?project=persim-demo&tab=materials');
  await page.getByRole('button',{name:'收录资料',exact:true}).click();
  const form=page.getByRole('form',{name:'收录项目资料'});
  await form.getByLabel('来源或提供人').fill('夜班验收组');
  await form.getByLabel('原件可见范围').selectOption('project');
  await page.getByRole('button',{name:'已确认知识'}).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button',{name:'收录资料',exact:true}).click();
  await expect(form.getByLabel('来源或提供人')).toHaveValue('夜班验收组');
  await expect(form.getByLabel('原件可见范围')).toHaveValue('project');
  await form.getByRole('button',{name:'取消收录'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'继续填写'}).click();
  await expect(form.getByLabel('来源或提供人')).toHaveValue('夜班验收组');
  await form.getByRole('button',{name:'取消收录'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃草稿'}).click();
  await page.getByRole('button',{name:'收录资料',exact:true}).click();
  await expect(form.getByLabel('来源或提供人')).toHaveValue('');
});

test('需求可从回收站恢复，取消永久删除会保留原件',async({page,request})=>{
  const project=(await (await request.post('/api/projects',{data:{name:'回收验证',slug:'trash-ux-'+Date.now()}})).json()).id;
  const req=(await (await request.post('/api/projects/'+project+'/requirements',{data:{title:'验收排班'}})).json()).id;
  expect((await request.delete('/api/requirements/'+req)).ok()).toBeTruthy();
  await page.goto('/?project='+project+'&tab=requirements');
  await page.getByRole('button',{name:'回收站',exact:true}).click();
  const trash=page.getByRole('dialog',{name:'需求回收站'});
  await trash.getByRole('button',{name:'彻底删除'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'保留在回收站'}).click();
  await expect(trash).toContainText('验收排班');
  await trash.getByRole('button',{name:'恢复',exact:true}).click();
  await expect(trash).toContainText('回收站为空');
  await trash.getByRole('button',{name:'关闭回收站'}).click();
  await expect(page.locator('main')).toContainText('验收排班');
});
