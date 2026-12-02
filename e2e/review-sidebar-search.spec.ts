import { expect, test } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

test('评审侧栏搜索：按页面编号找到所属需求，无结果时提示，清空后恢复', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const pid = projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const base = '/api/projects/' + pid;
  const password = 'Sidebar-Search-2468!';
  const member = 'sidebar-' + Date.now();
  expect((await request.post(base + '/members', { data: { username: member, role: 'pm', password } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, pid);
  const data = await (await request.get(base + '/review-data')).json();
  const target = data.pages.find((p: { code?: string; requirementId: string }) => p.code && data.requirements.some((r: { id: string }) => r.id === p.requirementId));
  const owner = data.requirements.find((r: { id: string }) => r.id === target.requirementId);
  const other = data.requirements.find((r: { id: string; title: string }) => r.id !== owner.id && !r.title.includes(owner.title));
  expect((await page.request.post(base + '/review-login', { data: { username: member, password } })).ok()).toBeTruthy();
  await page.goto('/?mode=formal-review&projectId=persim-demo&view=requirements');

  const sidebar = page.locator('aside').filter({ has: page.getByPlaceholder(/^搜索/) }).first();
  const search = sidebar.getByPlaceholder(/^搜索/);
  await expect(sidebar).toContainText(other.title);
  await search.fill(target.code);
  await expect(sidebar).toContainText(owner.title);
  await expect(sidebar).not.toContainText(other.title);
  await search.fill('不存在的关键词-' + Date.now());
  await expect(sidebar).toContainText(/暂无匹配的(需求|上线版本|页面)/);
  await sidebar.getByRole('button', { name: '清空搜索' }).click();
  await expect(sidebar).toContainText(other.title);
});
