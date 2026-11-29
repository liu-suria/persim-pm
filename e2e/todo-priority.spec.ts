import { test, expect } from '@playwright/test';

test('an old blocker stays on the first inbox page and keeps its priority after conversion', async ({page, request}) => {
  const slug = 'priority-' + Date.now();
  const made = await request.post('/api/projects', {data:{slug, name:'待办排序验证'}});
  expect(made.ok()).toBeTruthy();
  const { id } = await made.json();
  const issues = '/api/projects/' + id + '/dev-issues';
  const oldest = await request.post(issues, {data:{title:'必须先处理的阻塞', category:'blocker'}});
  expect(oldest.ok()).toBeTruthy();
  for (let i=1; i<=30; i++) {
    const answer = await request.post(issues, {data:{title:'普通澄清 '+i, category:'clarification'}});
    expect(answer.ok()).toBeTruthy();
  }
  await page.goto('/?project='+slug+'&tab=overview');
  await page.getByRole('button',{name:/待回复联调问题.*31/}).click();
  await expect(page.getByText('必须先处理的阻塞',{exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'待办分页'}).getByRole('button',{name:'下一页'}).click();
  await expect(page.getByText('普通澄清 1',{exact:true})).toBeVisible();
  await expect(page.getByText('必须先处理的阻塞',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'上一页',exact:true}).click();
  await expect(page.getByText('必须先处理的阻塞',{exact:true})).toBeVisible();
  const issue = (await oldest.json()).issue;
  const transfer = await request.post('/api/dev-issues/' + issue.id + '/to-work-order',{data:{}});
  expect((await transfer.json()).workOrder.priority).toBe('p0');
});
