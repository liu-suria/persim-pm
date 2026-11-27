import { confirmAllAndPublish } from './support/release';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SLUG = 'persim-demo';
const PASSWORD = 'Password123!';

async function projectId(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/projects');
  const body = await res.json();
  const list = (body.projects ?? body) as Array<{ id: string; slug: string }>;
  const found = list.find(p => p.slug === SLUG);
  expect(found, 'demo project is seeded').toBeTruthy();
  return found!.id;
}

/** The formal review site only serves an activated release snapshot; publish one of the current content. */
async function publishSnapshot(request: APIRequestContext, pid: string) {
  await confirmAllAndPublish(request, pid);
}

async function ensureMember(request: APIRequestContext, pid: string, username: string, role: string) {
  const res = await request.post(`/api/projects/${pid}/members`, {
    data: { username, displayName: username, role, scopeType: 'project', password: PASSWORD },
  });
  expect([201, 409]).toContain(res.status());
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text());
  });
  return errors;
}

test.describe('workbench', () => {
  const routes: Array<[string, RegExp]> = [
    ['/', /你好，/],
    ['/?tab=projects', /全部项目/],
    [`/?project=${SLUG}&tab=overview`, /星河服务管家/],
    [`/?project=${SLUG}&tab=requirements`, /PRD 文档/],
    [`/?project=${SLUG}&tab=page-graph`, /页面关系网/],
    [`/?project=${SLUG}&tab=work-orders`, /协作工单/],
    [`/?project=${SLUG}&tab=review-delivery`, /版本与规划/],
    [`/?project=${SLUG}&tab=engineering`, /研发协同/],
    [`/?project=${SLUG}&tab=settings`, /项目设置/],
    ['/?tab=skills', /产品方法库/],
    ['/?tab=system', /系统与站点设置/],
  ];

  for (const [path, heading] of routes) {
    test(`renders ${path}`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(path);
      await expect(page.locator('main')).toContainText(heading);
      expect(errors, errors.join('\n')).toEqual([]);
    });
  }

  test('project settings side navigation persists the section in the URL', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=settings`);
    await page.getByRole('button', { name: '通知规则' }).last().click();
    await expect(page).toHaveURL(/section=notifications/);
    await expect(page.locator('main')).toContainText('消息通知与事件路由配置');
    await page.reload();
    await expect(page.locator('main')).toContainText('消息通知与事件路由配置');
  });

  test('creates a release version bound to a requirement', async ({ page }) => {
    await page.goto(`/?project=${SLUG}&tab=review-delivery`);
    await page.getByPlaceholder('例如：V1.0.3').fill('V9.9.9');
    await page.getByPlaceholder('例如：支持优惠券与推手分佣').fill('E2E 冒烟版本');
    await page.locator('main input[type=checkbox]').first().check();
    await page.locator('main button[type=submit]').click();
    await expect(page.locator('main')).toContainText('E2E 冒烟版本');
  });

  test('dev issue custom status follows the dictionary', async ({ page, request }) => {
    const pid = await projectId(request);
    const dict = (await (await request.get(`/api/projects/${pid}/dictionaries`)).json()).dictionaries;
    await request.put(`/api/projects/${pid}/dictionaries`, {
      data: {
        devIssueStatuses: [
          ...dict.devIssueStatuses.filter((s: { key: string }) => s.key !== 'blocked'),
          { key: 'blocked', label: '阻塞中', bgColor: '#fee2e2', textColor: '#991b1b', borderColor: '#fecaca', isOpen: true },
        ],
      },
    });
    const created = await (await request.post(`/api/projects/${pid}/dev-issues`, { data: { title: 'E2E 阻塞问题' } })).json();
    expect((await request.patch(`/api/dev-issues/${created.issue.id}`, { data: { status: 'nope' } })).status()).toBe(400);
    expect((await request.patch(`/api/dev-issues/${created.issue.id}`, { data: { status: 'blocked' } })).status()).toBe(200);

    await page.goto(`/?project=${SLUG}&tab=engineering`);
    await page.getByRole('tab', { name: /联调问题/ }).click();
    await expect(page.locator('main')).toContainText('E2E 阻塞问题');
    await expect(page.locator('main')).toContainText('阻塞中');
  });
});

test.describe('review site', () => {
  test('member login lands on the project home', async ({ page, request }) => {
    const pid = await projectId(request);
    await ensureMember(request, pid, 'e2e_admin', 'admin');
    await publishSnapshot(request, pid);
    await page.goto(`/?mode=formal-review&projectId=${SLUG}`);
    await page.getByPlaceholder('请输入账号').fill('e2e_admin');
    await page.getByPlaceholder('请输入密码').fill(PASSWORD);
    await page.getByPlaceholder('请输入密码').press('Enter');
    await expect(page).toHaveURL(/view=home/);
    await expect(page.getByRole('heading', { name: '需求更新记录' })).toBeVisible();
  });

  test('role-restricted status is rejected for other roles', async ({ request, playwright }) => {
    const pid = await projectId(request);
    await ensureMember(request, pid, 'e2e_fe', 'frontend');
    await ensureMember(request, pid, 'e2e_qa', 'qa');
    const cfg = (await (await request.get(`/api/projects/${pid}/status-configs`)).json()).statusConfigs;
    const page = cfg.page.map((it: { key: string }) => (it.key === 'testing' ? { ...it, allowedRoles: ['qa'] } : it));
    expect((await request.put(`/api/projects/${pid}/status-configs`, { data: { page } })).status()).toBe(200);
    const pages = (await (await request.get(`/api/projects/${pid}/review-data`)).json()).pages as Array<{ id: string }>;

    const results: Record<string, number> = {};
    for (const username of ['e2e_fe', 'e2e_qa']) {
      const ctx = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
      const login = await ctx.post(`/api/projects/${pid}/review-login`, { data: { username, password: PASSWORD } });
      expect(login.status()).toBe(200);
      const res = await ctx.post(`/api/projects/${pid}/review-status`, {
        data: { kind: 'page', id: pages[0].id, status: 'testing' },
      });
      results[username] = res.status();
      await ctx.dispose();
    }
    expect(results).toEqual({ e2e_fe: 403, e2e_qa: 200 });
  });
});
