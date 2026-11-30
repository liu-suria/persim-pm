import { expect, test } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

test('项目 PM 在评审抽屉选择两条批注并合并转单', async ({page,request,browser,baseURL}) => {
  const slug='persim-demo';
  const projects=(await (await request.get('/api/projects')).json()).projects;
  const projectId=projects.find((p:{slug:string})=>p.slug===slug).id;
  const base='/api/projects/'+projectId;
  const username='cluster-'+Date.now();
  const password='Fixture-Password123!';
  const member=await request.post(base+'/members',{data:{username,role:'pm',password}});
  expect(member.ok(),await member.text()).toBeTruthy();
  await confirmAllAndPublish(request,projectId);
  const requirements=(await (await request.get(base+'/requirements')).json()).requirements;
  const labels=[username+' 改正金额',username+' 对账说明'];
  for (const content of labels) {
    const res=await request.post(base+'/annotations',{data:{targetType:'requirement',targetId:requirements[0].id,category:'bug',content}});
    expect(res.ok(),await res.text()).toBeTruthy();
  }
  const url='/?mode=formal-review&projectId='+slug;
  await page.goto(url);
  await page.getByLabel('成员账号').fill(username);
  await page.getByLabel('登录密码').fill(password);
  await page.getByLabel('登录密码').press('Enter');
  await expect(page).toHaveURL(/view=home/);
  await page.goto(url+'&view=home&comments=1');
  await page.getByRole('button',{name:'按议题整理批注'}).click();
  for (const label of labels) await page.getByRole('checkbox',{name:label}).check();
  const response=page.waitForResponse(r=>r.url().endsWith('/batch-to-work-order'));
  await page.getByRole('button',{name:'合并转为工单（2）'}).click();
  const result=await response;
  expect(result.status(),await result.text()).toBe(201);
  const {workOrderId}=await result.json();
  await expect(page.getByText('已创建工单 '+workOrderId)).toBeVisible();
  const order=await request.get('/api/work-orders/'+workOrderId);
  expect((await order.json()).workOrder.priority).toBe('p0');

  const reader = username + '-customer';
  const created = await request.post(base+'/members',{data:{username:reader,role:'customer',password}});
  expect(created.ok(), await created.text()).toBeTruthy();
  const customer = await browser.newContext({baseURL});
  try {
    const tab = await customer.newPage();
    await tab.goto(url);
    await tab.getByLabel('成员账号').fill(reader);
    await tab.getByLabel('登录密码').fill(password);
    await tab.getByLabel('登录密码').press('Enter');
    await expect(tab).toHaveURL(/view=home/);
    await tab.goto(url+'&view=home&comments=1');
    await expect(tab.getByRole('dialog')).toBeVisible();
    await expect(tab.getByRole('button',{name:'按议题整理批注'})).toHaveCount(0);
  } finally {
    await customer.close();
  }
});
