import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

async function post(request: APIRequestContext, path: string, data: Record<string, unknown>) {
  const res = await request.post(path, { data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

async function customer(page: Page, base: string) {
  const credentials = { username: 'customer-' + crypto.randomUUID().slice(0, 8), password: 'Home-Review-2026!' };
  await post(page.request, base + '/members', { ...credentials, role: 'customer' });
  await post(page.request, base + '/review-login', credentials);
}

test('the customer home browses published requirements until a release includes a planned version', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '首页版本导航' });
  const base = '/api/projects/' + project.id;
  const home = '/?mode=formal-review&projectId=' + project.id + '&view=home';
  await customer(page, base);
  await confirmAllAndPublish(request, project.id);
  await page.goto(home);
  await expect(page.getByRole('heading', { name: '暂无可浏览的评审内容' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^按.+浏览$/ })).toHaveCount(0);

  const req = await post(request, base + '/requirements', { title: '晚班交接' });
  const draft = '/api/drafts/requirement_prd/' + req.id;
  const revision = (await (await request.get(draft)).json()).revision;
  expect((await request.put(draft, { data: { expectedRevision: revision, content: '# 晚班交接凭证' } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, project.id);
  await page.goto(home);
  await page.getByRole('button', { name: '按需求浏览', exact: true }).click();
  await expect(page).toHaveURL(/view=requirements/);
  await expect(page.getByRole('heading', { name: /晚班交接/ }).first()).toBeVisible();

  await post(request, base + '/versions', { code: 'SHIFT', title: '交接试点', requirementIds: [req.id] });
  await confirmAllAndPublish(request, project.id);
  await page.goto(home);
  await page.getByRole('button', { name: '按版本浏览', exact: true }).click();
  await expect(page).toHaveURL(/view=version.*ver=SHIFT/);
  await expect(page.getByText('交接试点', { exact: true }).last()).toBeVisible();
});

test('a requirement-scoped guest opens the shared prototype directly', async ({ page, request }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects;
  const project = projects.find((item: { slug: string }) => item.slug === 'persim-demo');
  const base = '/api/projects/' + project.id;
  await confirmAllAndPublish(request, project.id);
  const data = await (await request.get(base + '/review-data')).json();
  const target = data.pages[0];
  const link = await post(request, base + '/guest-links', { label: '需求访客', scopeType: 'requirement', scopeIds: [target.requirementId] });
  await page.goto(link.sharePath ?? link.link.sharePath);
  await expect(page.locator('iframe').first()).toBeVisible();
  await expect(page).toHaveURL(/guest=1/);
  const visible = await (await page.request.get(base + '/review-data')).json();
  expect(visible.requirements.map((item: { id: string }) => item.id)).toEqual([target.requirementId]);
  await expect(page.getByRole('button', { name: /^按.+浏览$/ })).toHaveCount(0);
});

test('a guest whose shared project has no published content sees sharing guidance', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '空分享' });
  const base = '/api/projects/' + project.id;
  await confirmAllAndPublish(request, project.id);
  const link = await post(request, base + '/guest-links', { label: '空范围', scopeType: 'project' });
  await page.goto(link.sharePath ?? link.link.sharePath);
  await expect(page.getByRole('heading', { name: '暂无可浏览的评审内容' })).toBeVisible();
  await expect(page.getByText('当前分享范围内没有可预览的内容，请联系分享人。')).toBeVisible();
  await expect(page.getByRole('button', { name: /^按.+浏览$/ })).toHaveCount(0);
});

test('the customer home opens a published prototype when its PRD is still a draft', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '原型先行' });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '未定稿需求' });
  await post(request, '/api/requirements/' + req.id + '/pages', {
    title: '已定稿页面', entryFile: 'index.html', initialHtml: '<h1>现场凭证</h1>',
  });
  await confirmAllAndPublish(request, project.id);
  await customer(page, base);
  await page.goto('/?mode=formal-review&projectId=' + project.id + '&view=home');
  await page.getByRole('button', { name: '按页面浏览', exact: true }).click();
  await expect(page).toHaveURL(/view=pages/);
  await expect(page.frameLocator('iframe').first().getByRole('heading', { name: '现场凭证' })).toBeVisible();
});

test('a legacy ?guest=1 address opened by a signed-in member becomes the normal preview address', async ({ page, request }) => {
  const project = await post(request, '/api/projects', { name: '旧访客地址' });
  const base = '/api/projects/' + project.id;
  await confirmAllAndPublish(request, project.id);
  await customer(page, base);
  await page.goto('/?mode=formal-review&guest=1&projectId=' + project.id + '&view=home');
  await expect(page.getByRole('heading', { name: '暂无可浏览的评审内容' })).toBeVisible();
  await expect(page).not.toHaveURL(/guest=/);
  await expect(page).toHaveURL(new RegExp('projectId=' + project.id));
});
