import { expect, test, type Page } from '@playwright/test';

const project = '/?project=persim-demo&tab=';

async function openReview(page: Page, path: string) {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', authenticated: true, authType: 'member',
    project: { id: 'fixture', slug: 'fixture', name: '示例项目', brandColor: '#ffffff' },
    member: { id: 'member', username: 'pm', role: 'pm', canViewPrd: true }
  } }));
  await page.route('**/review-data?**', route => route.fulfill({ json: {
    project: { id: 'fixture', name: '示例项目' }, activeSnapshot: { id: 'snap' },
    pages: [], requirements: [], versions: [], specialSpecs: []
  } }));
  await page.goto(path);
}

test('G06-G10 G15 mobile project navigation uses the same names and project actions', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(project + 'settings&section=endpoints');
  await expect(page.getByRole('heading', { name: '产品端配置' })).toBeVisible();
  await expect(page.getByText('4/4', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/技术栈备注.*研发协同/)).toBeVisible();
  await page.getByRole('button', { name: '菜单', exact: true }).click();
  await expect(page.getByRole('button', { name: '发布与交付', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '实时预览' })).toHaveAttribute('href', /\/preview\//);
  await expect(page.getByRole('button', { name: /研发协同/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '离线交付' })).toHaveCount(0);
});

test('G11 cancellation preserves the personal token and confirmation sends one rotation', async ({ page }) => {
  const guide = { supported: true, workflowSteps: [], recommendedTools: [], mcpUrl: 'https://example.com/mcp' };
  let rotations = 0;
  await page.route('**/fixture/review-agent-guide', route => route.fulfill({ json: { guide, tokenState: { hasActiveToken: true } } }));
  await page.route('**/fixture/review-agent-token/rotate', route => {
    rotations++;
    return route.fulfill({ json: { rawToken: 'fixture-token', guide } });
  });
  await page.goto('/#guide');
  await page.addScriptTag({ type: 'module', url: '/@fs' + process.cwd() + '/e2e/support/review-dialogs.tsx' });
  const rotate = page.getByRole('button', { name: /更换.*令牌/ });
  await rotate.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('旧令牌');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(rotations).toBe(0);
  await rotate.click();
  await dialog.getByRole('button', { name: '更换令牌' }).click();
  await expect.poll(() => rotations).toBe(1);
});

test('G12 C31 review controls keep visible labels and readable white text on a pale brand', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openReview(page, '/preview/fixture');
  await expect(page.getByRole('button', { name: '评论', exact: true }).getByText('评论')).toBeVisible();
  const luminance = await page.locator('[data-review-scrollbars]').evaluate(el => {
    const chip = document.createElement('span');
    chip.className = 'bg-review-600 text-white';
    el.append(chip);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(chip).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    chip.remove();
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => {
      const v = byte / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
  });
  expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(4.5);
});

test('G13 unavailable PRD can return to the same review site', async ({ page }) => {
  await openReview(page, '/preview/fixture?prd=missing');
  await page.getByRole('link', { name: '返回评审站首页' }).click();
  expect(new URL(page.url()).pathname).toBe('/preview/fixture');
  expect(new URL(page.url()).searchParams.has('prd')).toBe(false);
});

test('G16 cancelling a discard keeps the unsaved requirement across exit controls', async ({ page }) => {
  await page.goto(project + 'requirements');
  await page.getByRole('button', { name: '新建需求', exact: true }).click();
  const title = page.getByPlaceholder(/输入清晰、具体的需求名称/);
  await title.fill('未保存的需求');
  await page.getByRole('button', { name: '取消', exact: true }).last().click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(title).toHaveValue('未保存的需求');
  await title.press('Escape');
  await dialog.getByRole('button', { name: '放弃修改' }).click();
  await expect(title).toHaveCount(0);
});

test('G06 G09 G15 project settings renders product endpoints and real configuration guidance', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { EndpointsTab } = await import('../apps/web/src/pages/project-settings/EndpointsTab');
  const html = renderToStaticMarkup(createElement(EndpointsTab, {
    project: { id: 'test', slug: 'example' } as Parameters<typeof EndpointsTab>[0]['project'], onCountChange() {}, onNotify() {}
  }));
  expect(html).toContain('产品端配置');
  expect(html).toMatch(/技术栈备注.*研发协同/);
});

test('C29 publishing reports the delivery count from the receipt', async ({ page }) => {
  // Exercise the database receipt so the shared demo project has no undelivered test notice.
  await page.route('**/release-notify', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), notifiedCount: 0 } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).click();
  await page.getByPlaceholder(/例如：发布 REQ/).fill('送达回执测试');
  await page.getByRole('button', { name: '发布更新日志', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '站内通知覆盖 0 位成员' })).toBeVisible();
});

test('G14 touch status actions respect review permissions', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ReviewSidebar } = await import('../apps/web/src/review-site/ReviewSidebar');
  const props: Parameters<typeof ReviewSidebar>[0] = {
    viewMode: 'version', endpoints: [], requirements: [], pages: [], pageDirectory: [],
    versions: [{ projectId: 'p', id: 'v', code: 'V1', title: '第一版', status: 'planned', requirementIds: [] }],
    selection: { type: 'home' }, canChangeStatus: true,
    filters: { version: 'all', status: 'all', priority: 'all', endpointId: 'all', search: '' },
    onSelect() {}, onFiltersChange() {}, onOpenStatusMenu() {},
  };
  const render = (allowed: boolean) => renderToStaticMarkup(createElement(ReviewSidebar, { ...props, canChangeStatus: allowed }));
  expect(render(true)).toContain('aria-label="修改第一版的状态"');
  expect(render(false)).not.toContain('aria-label="修改第一版的状态"');
});

test('G34 review password dialog names its close control and password inputs', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ReviewPasswordModal } = await import('../apps/web/src/review-site/ReviewPasswordModal');
  const html = renderToStaticMarkup(createElement(ReviewPasswordModal, { open: true, projectId: 'p', brandColor: '#fff', onClose() {}, onSuccess() {} }));
  expect(html).toContain('aria-label="关闭"');
  expect(html).toContain('autoComplete="current-password"');
  expect(html.match(/autoComplete="new-password"/g)).toHaveLength(2);
});

test('G20 PRD score labels match the grader boundaries and missing scores stay neutral', async () => {
  const { getPrdScoreMeta } = await import('../apps/web/src/lib/prd-score');
  expect([null, 0, 59, 60, 84, 85, 100].map(n => getPrdScoreMeta(n).label))
    .toEqual(['待质检', '待完善', '待完善', '良好', '良好', '优秀', '优秀']);
});

test('G11 cancelling rule removal keeps the rule without a DELETE', async ({ page }) => {
  let deletions = 0;
  await page.route('**/api/ai-governance/lint-guards*', route => route.fulfill({ json: { guards: [
    { id: 'fixture-guard', title: '保留规则', code: 'G', enabled: true, pattern: 'example', severity: 'warning', baselineExemptEntityIds: [] }
  ] } }));
  await page.route('**/lint-guards/fixture-guard', route => {
    if (route.request().method() === 'DELETE') deletions++;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: '工单执行规则与检查' }).click();
  const remove = page.getByRole('button', { name: '删除规则「保留规则」' });
  await remove.click();
  await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
  await expect(remove).toBeVisible();
  expect(deletions).toBe(0);
});

test('C29 retry sends the same saved log to the original audience', async ({ page, request }) => {
  const fixture = await request.post('/api/projects', { data: { name: '通知重试', slug: 'retry-notice-' + Date.now() } });
  expect(fixture.ok()).toBeTruthy();
  const projectId = (await fixture.json()).id;
  const notices: { releaseLogId: string; memberIds: string[] }[] = [];
  await page.route('**/release-notify', route => {
    notices.push(route.request().postDataJSON());
    return notices.length === 1
      ? route.fulfill({ status: 503, json: { error: '通知暂时不可用' } })
      : route.continue();
  });
  await page.goto('/?project=' + projectId + '&tab=delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).click();
  await page.getByPlaceholder(/例如：发布 REQ/).fill('重试原通知');
  await page.getByRole('button', { name: '发布更新日志', exact: true }).click();
  const resend = page.getByRole('button', { name: '重试通知' });
  await resend.click();
  await expect(resend).toHaveCount(0);
  expect(notices).toHaveLength(2);
  expect(notices[0].releaseLogId).toBeTruthy();
  expect(notices[1]).toEqual(notices[0]);
});

test('C31 the shared review palette has AA contrast at brand extremes', async () => {
  const { reviewLoginPalette } = await import('../apps/web/src/lib/brand');
  for (const brand of ['#ffffff', '#ffff00', '#ffefed', '#059669', '#777777', '#000000']) {
    const fill = reviewLoginPalette(brand).ink;
    const [r, g, b] = fill.slice(1).match(/../g)!.map(hex => {
      const channel = Number.parseInt(hex, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    expect(1.05 / (0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b), brand).toBeGreaterThanOrEqual(4.5);
  }
});

test('G06 G10 project links and mobile pending counts reflect the active project', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { reviewSiteOrigin, livePreviewHref } = await import('../apps/web/src/lib/review-links');
  const { MobileShell } = await import('../apps/web/src/layouts/MobileShell');
  type Props = Parameters<typeof MobileShell>[0];
  const active = { id: 'p', name: '示例项目', slug: 'sample', openWorkOrderCount: 7 } as NonNullable<Props['activeProject']>;
  const props: Props = { activeProject: active, projects: [active], user: null, children: null,
    notifications: [], notificationStatus: 'ready', markingAllRead: false, onRefreshNotifications() {},
    location: { scope: 'project', projectId: 'p', route: 'overview' },
    onLogout: async () => {}, onNavigateCentral() {}, onNavigateProject() {}, onOpenSearch() {}, onOpenNewProject() {} };
  expect(livePreviewHref(active.slug)).toBe('/preview/sample');
  expect(reviewSiteOrigin('review.example.com')).toBe('https://review.example.com');
  expect(reviewSiteOrigin('https://review.example.com')).toBe('https://review.example.com');
  const mobile = renderToStaticMarkup(createElement(MobileShell, props));
  expect(mobile).toContain('aria-label="7 项待处理"');
});
