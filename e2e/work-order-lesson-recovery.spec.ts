import {test,expect} from '@playwright/test';

test('复盘取消可继续填写，保存失败可重试，回执与原工单对应', async ({page,request}) => {
  const project = (await (await request.get('/api/projects')).json()).projects.find((p:{slug:string})=>p.slug==='persim-demo');
  const title = '核对返工记录 '+Date.now();
  const order = (await (await request.post('/api/projects/'+project.id+'/work-orders',{data:{goal:title}})).json()).workOrder;
  await page.goto('/?project=persim-demo&tab=work-orders&wo='+order.id);
  await page.getByTitle('更多操作').click();
  await page.getByRole('button',{name:'沉淀经验到方法库'}).click();
  const dialog=page.getByRole('dialog',{name:'沉淀复盘经验'});
  const summary=dialog.getByPlaceholder(/记录本次返工/);
  await summary.fill('下次验收时先核对来源页码');
  await dialog.getByRole('button',{name:'取消'}).click();
  await page.getByRole('button',{name:'继续填写'}).click();
  await expect(summary).toHaveValue('下次验收时先核对来源页码');
  let writes=0, release!:()=>void;
  const hold=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/lessons',async route=>{
    if (++writes===1) {
      await hold;
      return route.fulfill({status:503,json:{error:'复盘暂时无法保存'}});
    }
    return route.continue();
  });
  const save=dialog.getByRole('button',{name:'保存到经验库'});
  try {
    await save.evaluate(node=>{ const form=(node as HTMLButtonElement).form!; form.requestSubmit();form.requestSubmit(); });
    await expect(summary).toBeDisabled();
    release();
    await expect(dialog.getByRole('alert')).toHaveText('复盘暂时无法保存');
    await expect(summary).toHaveValue('下次验收时先核对来源页码');
    await save.click();
    await expect(dialog.getByRole('status')).toContainText('下次验收时先核对来源页码');
    await dialog.getByRole('button',{name:'返回工单'}).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    const rows=(await (await request.get('/api/lessons?projectId='+project.id)).json()).lessons;
    expect(rows.filter((lesson:{workOrderId:string})=>lesson.workOrderId===order.id)).toHaveLength(1);
    expect(writes).toBe(2);
  } finally { release(); }
});
