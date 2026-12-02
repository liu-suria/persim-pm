import { test, expect, type APIRequestContext } from '@playwright/test';
import { openCommandPalette } from './support/command-palette';

async function post(request:APIRequestContext,url:string,data:Record<string,unknown>) {
  const r=await request.post(url,{data});
  expect(r.ok(),await r.text()).toBeTruthy();
  return r.json();
}
test('搜索命中第二条结论，刷新后仍在同一行，失效和撤权有反馈',async({page,request})=>{
  const p=await post(request,'/api/projects',{name:'命中定位',slug:'hit-'+Date.now()});
  const base='/api/projects/'+p.id+'/materials';
  const source=(await post(request,base,{title:'门店纪要',raw:'甲的安排\n乙的回访',kind:'research',visibility:'project'})).id;
  const detail=base+'/'+source;
  const version=(await (await request.get(detail)).json()).version.id;
  const path=detail+'/versions/'+version;
  for(const [i,quote] of ['甲的安排','乙的回访'].entries()){
    await post(request,path+'/candidates',{statement:quote,scope:'南区',quote,locator:'第 '+(i+1)+' 行'});
    const id=(await (await request.get(detail)).json()).findings.find((f:{statement:string})=>f.statement===quote).id;
    await post(request,path+'/review/'+id,{action:'confirm'});
  }
  await page.goto('/?tab=projects');
  await expect(page.getByRole('button',{name:'站内通知',exact:true})).toBeVisible();
  await (await openCommandPalette(page)).fill('乙的回访');
  await page.getByRole('button',{name:/乙的回访/}).click();
  const hit=page.getByRole('group',{name:'乙的回访',exact:true});
  await expect(hit).toBeFocused();
  await expect(page).toHaveURL(/finding=/);
  await page.reload();
  await expect(hit).toBeFocused();
  const link=new URL(page.url());
  link.searchParams.set('finding','removed');
  await page.goto(link.href);
  await expect(page.getByText('所选结论已失效或不在当前可见范围。')).toBeVisible();
  await page.route(url=>url.pathname===detail,r=>r.fulfill({status:403,json:{error:'当前无权读取资料'}}));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('无权读取');
  await expect(hit).toHaveCount(0);
});

test('待办精确定位独立及关联工单批注，支持刷新与删除',async({page,request,context})=>{
  const project=await post(request,'/api/projects',{name:'批注定位',slug:'pin-'+Date.now()});
  const prefix='/api/projects/'+project.id;
  const username='pin_'+Date.now(), password='Fixture-Review-47x!';
  await post(request,'/api/workbench-users',{username,password,role:'pm',projectIds:[project.id]});
  await post(context.request,'/api/auth/login',{username,password});
  const req=await post(request,prefix+'/requirements',{title:'待核对原型'});
  const order=(await post(request,prefix+'/work-orders',{goal:'核对原型',requirementId:req.id})).workOrder;
  const make=async(content:string,workOrderId?:string)=>(await post(request,prefix+'/annotations',{projectId:project.id,targetType:'requirement',targetId:req.id,requirementId:req.id,workOrderId,content,category:'bug'})).annotation;
  const independent=await make('独立批注定位'), attached=await make('已关联批注定位',order.id);
  await page.goto('/?tab=home');
  await page.getByText('已关联批注定位',{exact:true}).first().click();
  await expect(page).toHaveURL(new RegExp('annotation='+attached.id));
  const linked=page.locator('[tabindex="-1"]').filter({has:page.getByText('已关联批注定位',{exact:true})}).last();
  await expect(linked).toBeFocused();
  await page.reload();
  await expect(linked).toBeFocused();
  await page.goto('/?tab=home');
  const waiting=context.waitForEvent('page');
  await page.getByText('独立批注定位',{exact:true}).first().click();
  const preview=await waiting;
  await expect(preview).toHaveURL(new RegExp('annotation='+independent.id));
  const target=preview.locator('[tabindex="-1"]').filter({has:preview.getByText('独立批注定位',{exact:true})}).last();
  await expect(target).toBeFocused();
  await preview.reload();
  await expect(target).toBeFocused();
  expect((await request.delete('/api/annotations/'+independent.id)).ok()).toBeTruthy();
  await preview.reload();
  await expect(preview.getByText('所选批注已失效或不在当前可见范围。')).toBeVisible();
});

test('通知跳转被草稿拦下时保持未读，抵达后只确认一次',async({page,request})=>{
  const project=await post(request,'/api/projects',{name:'通知导航',slug:'notif-'+Date.now()});
  let reads=0, cleared=false;
  await page.route('**/api/notifications?**',r=>r.fulfill({json:{items:[{id:'fixture',projectId:project.id,type:'dev_issue',targetTab:'engineering',title:'定位联调问题',body:'待处理',isRead:!!reads,createdAt:new Date().toISOString()},{id:'old-project',projectId:'deleted',title:'已移除项目通知',type:'dev_issue',isRead:cleared,createdAt:new Date().toISOString()}],unreadCount:(reads?0:1)+(cleared?0:1)}}));
  let unexpectedReads=0;
  await page.route('**/api/notifications/old-project/read',r=>{unexpectedReads++;return r.fulfill({json:{ok:true}});});
  await page.route('**/api/notifications/read-all',r=>{cleared=true;return r.fulfill({json:{ok:true}});});
  await page.route('**/api/notifications/fixture/read',r=>{reads++;return r.fulfill({json:{ok:true,id:'fixture'}});});
  await page.goto('/?project='+project.id+'&tab=materials');
  await page.getByRole('button',{name:'收录资料'}).click();
  await page.getByLabel('资料标题').fill('草稿还没写完');
  const select=async()=>{
    await page.getByRole('button',{name:'站内通知',exact:true}).click();
    await page.getByRole('button',{name:/未读.*定位联调问题/}).click();
  };
  await select();
  await page.getByRole('alertdialog').getByRole('button',{name:'留在当前页'}).click();
  await expect(page.getByLabel('资料标题')).toHaveValue('草稿还没写完');
  expect(reads).toBe(0);
  await select();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃修改并继续'}).click();
  await expect(page).toHaveURL(/tab=engineering/);
  await expect.poll(()=>reads).toBe(1);
  await page.getByRole('button',{name:'站内通知',exact:true}).click();
  await page.getByRole('button',{name:/未读.*已移除项目通知/}).click();
  await expect(page.getByText('目标项目不可用，通知仍可在列表中查看')).toBeVisible();
  expect(unexpectedReads).toBe(0);
  await page.getByRole('button',{name:'站内通知',exact:true}).click();
  await page.getByRole('button',{name:'全部已读'}).click();
  await expect.poll(()=>cleared).toBeTruthy();
});
