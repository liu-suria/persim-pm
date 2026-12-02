import { expect, test } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

test('PRD 阅读器：章节目录跟随阅读位置，显示阅读进度，可筛选章节并回到顶部', async ({ page, request }) => {
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const slug = 'prd-toc-' + Date.now();
  const project = await request.post('/api/projects', { data: { name: 'PRD 目录验证', slug } });
  expect(project.ok(), await project.text()).toBeTruthy();
  const pid = (await project.json()).id;
  const base = '/api/projects/' + pid;
  const requirement = await request.post(base + '/requirements', { data: { title: '会员积分' } });
  expect(requirement.ok(), await requirement.text()).toBeTruthy();
  const reqId = (await requirement.json()).id;

  const filler = Array.from({ length: 14 }, (_, i) => `第 ${i + 1} 段说明：积分规则需要覆盖下单、退款与过期的各种情况。`).join('\n\n');
  const chapters = ['背景与目标', '用户场景', '积分获取', '积分抵扣', '积分过期', '验收标准'];
  const content = chapters.map((c, i) => `${i === 0 ? '#' : '##'} ${c}\n\n${filler}`).join('\n\n');
  const draft = '/api/drafts/requirement_prd/' + reqId;
  const { revision } = await (await request.get(draft)).json();
  expect((await request.put(draft, { data: { content, expectedRevision: revision } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, pid);

  const password = 'Toc-Reader-2468!';
  expect((await request.post(base + '/members', { data: { username: 'toc-reader', role: 'pm', password } })).ok()).toBeTruthy();
  expect((await page.request.post(base + '/review-login', { data: { username: 'toc-reader', password } })).ok()).toBeTruthy();
  await page.goto('/?mode=formal-review&projectId=' + slug + '&prd=' + reqId);

  const toc = page.getByRole('navigation', { name: '章节目录' });
  await expect(toc.getByRole('button')).toHaveCount(chapters.length);
  const sidebar = page.locator('aside').filter({ has: toc });
  await expect(sidebar).toContainText('0%');
  const backToTop = page.getByRole('button', { name: '回到顶部' });
  await expect(backToTop).toHaveCount(0);

  // Jumping to a chapter marks it active and moves the progress forward.
  await toc.getByRole('button', { name: '积分过期' }).click();
  await expect(page.getByRole('heading', { name: '积分过期' })).toBeInViewport();
  await expect(toc.getByRole('button', { name: '积分过期' })).toHaveClass(/font-semibold/);
  await expect(toc.getByRole('button', { name: '背景与目标' })).not.toHaveClass(/font-semibold/);
  await expect(sidebar).not.toContainText(/\b0%/);
  await expect(backToTop).toBeVisible();

  // Six or more chapters offer a filter.
  const filter = sidebar.getByPlaceholder('筛选章节…');
  await filter.fill('积分');
  await expect(toc.getByRole('button')).toHaveCount(3);
  await filter.fill('不存在的章节');
  await expect(toc).toContainText('未找到匹配章节');
  await sidebar.getByRole('button', { name: '清空章节筛选' }).click();
  await expect(toc.getByRole('button')).toHaveCount(chapters.length);

  // Back to top returns to the first chapter and zero progress.
  await backToTop.click();
  await expect(page.getByRole('heading', { name: '背景与目标' })).toBeInViewport();
  await expect(toc.getByRole('button', { name: '背景与目标' })).toHaveClass(/font-semibold/);
  await expect(sidebar).toContainText(/\b0%/);
  await expect(backToTop).toHaveCount(0);
});

test('PRD 评论面板：标记完成后计数与筛选同步，已完成的可重开', async ({ page, request }) => {
  const slug = 'prd-comments-' + Date.now();
  const pid = (await (await request.post('/api/projects', { data: { name: 'PRD 评论验证', slug } })).json()).id;
  const base = '/api/projects/' + pid;
  const reqId = (await (await request.post(base + '/requirements', { data: { title: '会员等级' } })).json()).id;
  const draft = '/api/drafts/requirement_prd/' + reqId;
  const { revision } = await (await request.get(draft)).json();
  expect((await request.put(draft, { data: { content: '# 会员等级\n\n等级按年度消费计算。', expectedRevision: revision } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, pid);
  const password = 'Prd-Comments-2468!';
  expect((await request.post(base + '/members', { data: { username: 'prd-commenter', role: 'pm', password } })).ok()).toBeTruthy();
  expect((await page.request.post(base + '/review-login', { data: { username: 'prd-commenter', password } })).ok()).toBeTruthy();
  for (const content of ['等级门槛需要说明', '降级规则缺失']) {
    expect((await page.request.post(base + '/annotations', { data: { targetType: 'requirement', targetId: reqId, content } })).ok()).toBeTruthy();
  }
  const ignored = await page.request.post(base + '/annotations', { data: { targetType: 'requirement', targetId: reqId, content: '已讨论不改' } });
  const ignoredId = (await ignored.json()).annotation?.id ?? (await ignored.json()).id;
  expect((await page.request.patch(base + '/annotations/' + ignoredId, { data: { status: 'dismissed' } })).ok()).toBeTruthy();
  await page.goto('/?mode=formal-review&projectId=' + slug + '&prd=' + reqId);
  await page.getByTitle('查看或发表 PRD 评论').click();
  const panel = page.getByRole('complementary', { name: 'PRD 评论' });
  await expect(panel.getByRole('button', { name: '全部 (3)' })).toBeVisible();
  await expect(panel.locator('div.rounded-xl').filter({ hasText: '已讨论不改' })).toContainText('已忽略');
  await expect(panel.getByRole('button', { name: '待处理 (2)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '已完成 (0)' })).toBeVisible();

  const card = panel.locator('div.rounded-xl').filter({ hasText: '降级规则缺失' });
  await card.getByRole('button', { name: '标记完成' }).click();
  await expect(panel.getByRole('button', { name: '已完成 (1)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '待处理 (1)' })).toBeVisible();

  await panel.getByRole('button', { name: '已完成 (1)' }).click();
  await expect(panel.getByText('降级规则缺失')).toBeVisible();
  await expect(panel.getByText('等级门槛需要说明')).toHaveCount(0);
  await panel.getByRole('button', { name: '重开' }).click();
  await expect(panel.getByText('当前筛选下暂无评论。')).toBeVisible();
  await panel.getByRole('button', { name: '清空筛选' }).click();
  await expect(panel.getByRole('button', { name: '待处理 (2)' })).toBeVisible();
});
