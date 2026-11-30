import { expect, test } from '@playwright/test';

test('account disablement uses the committed receipt and reconciles a lost response without resending', async ({ page, request }) => {
  const username = 'receipt_' + Date.now();
  const password = 'Test-Account-Nectar-42';
  const created = await request.post('/api/workbench-users', { data: { username, password, role: 'reviewer' } });
  expect(created.status()).toBe(201);
  const { user } = await created.json();
  try {
    let writes = 0;
    let failRead = true;
    await page.route('**/api/workbench-users', route => failRead
      ? route.fulfill({ status: 503, json: { error: '账号列表暂不可读' } }) : route.continue());
    await page.route('**/api/workbench-users/' + user.id, async route => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      writes++;
      if (writes === 2) return route.fulfill({ status: 503, json: { error: '写入回执丢失' } });
      return route.fulfill({ response });
    });
    await page.goto('/?tab=system');
    await page.getByRole('button', { name: '工作台账号', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: '账号列表暂不可读' })).toBeVisible();
    await expect(page.getByText('暂无工作台账号')).toHaveCount(0);
    failRead = false;
    await page.getByRole('button', { name: '重新读取账号列表' }).click();
    const account = page.getByRole('listitem').filter({ hasText: '@' + username });
    await account.getByRole('button', { name: '停用', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '停用账号' }).click();
    await expect(account.getByRole('button', { name: '启用', exact: true })).toBeVisible();
    expect((await request.post('/api/auth/login', {data: {username, password}})).ok()).toBe(false);
    await account.getByRole('button', { name: '启用', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: '写入回执丢失' })).toBeVisible();
    await expect(account.getByRole('button', { name: '启用', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: '重新读取账号列表' }).click();
    await expect(account.getByRole('button', { name: '停用', exact: true })).toBeEnabled();
    expect(writes).toBe(2);
    await account.getByRole('button', {name: '项目范围'}).click();
    await account.getByLabel('仅指定项目').check();
    await account.getByRole('button', {name: '清空', exact:true}).click();
    await account.getByRole('button', {name:'确认清空权限'}).click();
    await expect(account.getByText('无项目权限', {exact:true})).toBeVisible();
    const users = (await (await request.get('/api/workbench-users')).json()).users;
    expect(users.find((row: {id:string}) => row.id === user.id)).toMatchObject({projectScopeMode:'selected',projectIds:[]});
    expect((await request.post('/api/auth/login', {data: {username, password}})).ok()).toBe(true);
  } finally {
    await page.request.delete('/api/workbench-users/' + user.id);
  }
});

test('site settings require a private read and saving branding preserves unsubmitted proxy edits', async ({page}) => {
  let unavailable = true;
  const writes: Record<string, unknown>[] = [];
  const url = 'http://127.0.0.1:19333';
  const settings = { workbenchUrl: url, siteName: '测试工作台', previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
    proxyUrl: 'http://127.0.0.1:18088', proxyForGithub: true, proxyConfigured: true };
  await page.route('**/api/system/settings', async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill(unavailable ? {status: 503, json:{error:'设置暂不可读'}} : {json:settings});
    }
    const patch = route.request().postDataJSON();
    writes.push(patch);
    return route.fulfill({json:{...settings,...patch}});
  });
  await page.goto('/?tab=system');
  await expect(page.getByRole('button',{name:'重新读取站点设置'})).toBeVisible();
  const save = page.getByRole('button',{name:'保存设置',exact:true});
  await expect(save).toBeDisabled();
  await expect(page.locator('#system-proxy-url')).toBeDisabled();
  unavailable = false;
  await page.getByRole('button',{name:'重新读取站点设置'}).click();
  const proxy = page.locator('#system-proxy-url');
  await expect(proxy).toHaveValue(settings.proxyUrl);
  await proxy.fill('http://127.0.0.1:18888');
  await page.locator('#system-site-name').fill('新工作台');
  await save.click();
  await expect(page.getByText('工作台设置已保存',{exact:true})).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toHaveProperty('proxyUrl');
  await expect(proxy).toHaveValue('http://127.0.0.1:18888');
});

test('创建账号时锁定整份提交内容，回执到达后可填写下一份', async ({page, request}) => {
  const {projects} = await (await request.get('/api/projects')).json();
  const selected = projects[0];
  const username = 'pending_' + Date.now();
  let unblock!: () => void;
  const responseGate = new Promise<void>(resolve => { unblock = resolve; });
  let createdId: string | undefined;
  let posts = 0;
  await page.route('**/api/workbench-users', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    const response = await route.fetch();
    createdId = (await response.json()).user.id;
    await responseGate;
    await route.fulfill({response});
  });
  try {
    await page.goto('/?tab=system');
    await page.getByRole('button', {name:'工作台账号', exact:true}).click();
    const form = page.locator('form').filter({has:page.getByRole('button',{name:'创建账号'})});
    const name = form.getByLabel('用户名');
    await name.fill(username);
    await form.getByLabel('初始密码').fill('Nectar-Account-71');
    await form.getByRole('combobox').selectOption('reviewer');
    await form.getByLabel('仅指定项目').check();
    const project = form.getByRole('checkbox',{name:selected.name,exact:true}).first();
    await project.check();
    await form.getByRole('button',{name:'创建账号'}).click();
    await expect.poll(() => createdId).toBeTruthy();
    await expect(name).toBeDisabled();
    await expect(form.getByLabel('显示名称')).toBeDisabled();
    await expect(form.getByLabel('初始密码')).toBeDisabled();
    await expect(form.getByRole('combobox')).toBeDisabled();
    await expect(form.getByLabel('仅指定项目')).toBeDisabled();
    await expect(project).toBeDisabled();
    unblock();
    await expect(name).toBeEnabled();
    await expect(name).toHaveValue('');
    await name.fill('next_account');
    await expect(page.getByText('@' + username,{exact:true})).toBeVisible();
    await expect(name).toHaveValue('next_account');
    const {users} = await (await request.get('/api/workbench-users')).json();
    expect(users.find((u:{id:string}) => u.id === createdId)).toMatchObject({
      username, role:'reviewer', projectScopeMode:'selected', projectIds:[selected.id]
    });
    expect(posts).toBe(1);
  } finally {
    unblock();
    if (createdId) await request.delete('/api/workbench-users/' + createdId);
  }
});
