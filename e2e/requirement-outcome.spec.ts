import { expect, test } from '@playwright/test';

test('registers an expectation and records the observed result on the same requirement', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((p: {slug: string}) => p.slug === 'persim-demo');
  const response = await request.post('/api/projects/' + project.id + '/requirements', { data: { title: '回看签收凭证' } });
  expect(response.ok()).toBeTruthy();
  const { id } = await response.json();
  const endpoint = '/api/projects/' + project.id + '/requirements/' + id + '/outcome';
  const { today } = await (await request.get(endpoint)).json();
  await page.goto('/?project=persim-demo&tab=requirements&req=' + id);
  const panel = page.getByRole('region', { name: '上线结果回看' });
  await panel.getByLabel('可检验的预期').fill('抽查的工单均附签收凭证。');
  await panel.getByLabel('观察日期（UTC）').fill(today);
  await panel.getByRole('button', { name: '保存观察计划' }).click();
  await expect(panel).toContainText('已到期，待回看');
  await panel.getByLabel('实际结果').fill('抽查十单，九单有凭证。');
  await panel.getByLabel('来源证据链接').fill('https://example.org/receipts');
  await panel.getByLabel('决定').selectOption('adjust');
  await panel.getByRole('button', { name: '保存回看结果' }).click();
  await expect(panel).toContainText('已回看');
  await page.reload();
  await expect(panel.getByLabel('实际结果')).toHaveValue('抽查十单，九单有凭证。');
  await expect(panel.getByRole('link', { name: '查看来源证据' })).toHaveAttribute('href', 'https://example.org/receipts');
  await expect(panel.getByLabel('决定')).toHaveValue('adjust');
});
