import { expect, test } from '@playwright/test';

test('成员授权选项读取失败可就地重试，提交保留所选需求', async ({ page, request }) => {
  const slug = 'member-scope-' + Date.now();
  const created = await request.post('/api/projects', {data: {name:'成员授权验证', slug}});
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const base = '/api/projects/' + id;
  const requirement = await request.post(base + '/requirements', {data:{title:'订单审批'}});
  expect(requirement.status()).toBe(201);
  const { id: requirementId } = await requirement.json();
  let failed = true;
  await page.route('**' + base + '/requirements', route => failed
    ? route.fulfill({status:503,json:{error:'需求暂不可读'}}) : route.continue());
  await page.route('**' + base + '/versions', route => route.fulfill({status:503,json:{error:'版本暂不可读'}}));
  await page.goto('/?project=' + slug + '&tab=settings');
  await page.getByRole('button',{name:/评审站与成员/}).click();
  await page.getByRole('button',{name:'新增成员账号'}).click();
  const username = 'limited';
  await page.getByPlaceholder('例如：client_wang').fill(username);
  await page.getByPlaceholder('至少 4 位',{exact:true}).fill('Member-Scope-Planet-42');
  const create = page.getByRole('button',{name:'确认创建'});
  await page.getByRole('button',{name:'按版本',exact:true}).click();
  await expect(page.getByRole('button',{name:'重新读取版本列表'})).toBeVisible();
  await expect(create).toBeDisabled();
  await page.getByRole('button',{name:'按需求',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'需求暂不可读'})).toBeVisible();
  await expect(create).toBeDisabled();
  failed = false;
  await page.getByRole('button',{name:'重新读取需求列表'}).click();
  await page.getByRole('checkbox',{name:/订单审批/}).check();
  await expect(page.getByPlaceholder('例如：client_wang')).toHaveValue(username);
  await create.click();
  await expect(page.getByText('按需求 (1)',{exact:true})).toBeVisible();
  const state = await (await request.get(base + '/members')).json();
  expect(state.members.find((m:{username:string}) => m.username === username)).toMatchObject({
    scopeType: 'requirement', scopeIds:[requirementId]
  });
});
