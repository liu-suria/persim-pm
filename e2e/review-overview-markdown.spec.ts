import { expect, test } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

test('a formal customer sees formatted PRD excerpts and literal example code', async ({ page, request }) => {
  const project = await (await request.post('/api/projects', { data: { name: '晚班交接' } })).json();
  const base = '/api/projects/' + project.id;
  const req = await (await request.post(base + '/requirements', { data: { title: '交接补证' } })).json();
  const draft = '/api/drafts/requirement_prd/' + req.id;
  const revision = (await (await request.get(draft)).json()).revision;
  const content = [
    '## 背景', '**目标用户**：晚班值守人员', '下一班可[查看说明](https://example.com/guide)。',
    '', '```text', '# 示例注释', '  **原样保留**', '```',
    '```text', '只在全文显示'.repeat(110), '```',
    '## 业务目标', '- **核心任务**：完成交接',
    '## 验收', '- **保留凭证**，示例 `**原样保留**`。',
  ].join('\n');
  expect((await request.put(draft, { data: { expectedRevision: revision, content } })).ok()).toBeTruthy();
  await confirmAllAndPublish(request, project.id);
  const credentials = { username: 'customer-' + crypto.randomUUID().slice(0, 8), password: 'Review-2026!' };
  expect((await request.post(base + '/members', { data: { ...credentials, role: 'customer', canViewPrd: true } })).ok()).toBeTruthy();
  expect((await page.request.post(base + '/review-login', { data: credentials })).ok()).toBeTruthy();
  await page.goto('/?mode=formal-review&projectId=' + project.id + '&view=requirements&req=' + req.id);
  const background = page.getByRole('heading', { name: '需求背景与现状' }).locator('..');
  await expect(background.locator('strong')).toHaveText('目标用户');
  await expect(background.locator('p br')).toHaveCount(1);
  await expect(background.getByRole('link', { name: '查看说明' })).toHaveAttribute('href', 'https://example.com/guide');
  await expect(background.locator('pre code')).toHaveJSProperty('textContent', '# 示例注释\n  **原样保留**');
  await expect(background).not.toContainText('只在全文显示');
  const goal = page.getByRole('heading', { name: '业务目标与核心价值' }).locator('..');
  await expect(goal.locator('li strong')).toHaveText('核心任务');
  const checks = page.getByRole('heading', { name: '验收核对重点' }).locator('..');
  await expect(checks.locator('strong')).toHaveText('保留凭证');
  await expect(checks.locator('code')).toHaveText('**原样保留**');

  const [reader] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('button', { name: '阅读 PRD 全文', exact: true }).click(),
  ]);
  await expect(reader.locator('article pre code').last()).toHaveText('只在全文显示'.repeat(110));
});
