import { expect, test } from '@playwright/test';

test('从 PRD 核对修改内容，依据测试前置条件执行并导出结果', async ({ page, request }) => {
  const project = await request.post('/api/projects', { data: { name: '退款交付验证', slug: 'qa-' + Date.now() } });
  expect(project.ok()).toBeTruthy();
  const base = '/api/projects/' + (await project.json()).id;
  const requirement = await request.post(base + '/requirements', { data: { title: '退款凭证' } });
  expect(requirement.ok()).toBeTruthy();
  const { id, projectId } = await requirement.json();
  const draft = '/api/drafts/requirement_prd/' + id;
  for (const content of ['退款凭证按订单查询', '退款凭证支持按订单和门店查询']) {
    const { revision } = await (await request.get(draft)).json();
    expect((await request.put(draft, { data: { content, expectedRevision: revision } })).ok()).toBeTruthy();
    if (content === '退款凭证按订单查询') expect((await request.post(draft + '/confirm', { data: {} })).ok()).toBeTruthy();
  }
  await page.goto('/?project=' + projectId + '&tab=requirements&req=' + id);
  await page.getByRole('button', { name: /^PRD 文档/ }).click();
  await page.getByRole('button', { name: '文档工具' }).click();
  await page.getByRole('button', { name: '版本对比' }).click();
  const comparison = page.locator('.ui-overlay').filter({ hasText: '左侧对比版本' });
  await expect(comparison).toContainText('退款凭证按订单查询');
  await expect(comparison).toContainText('退款凭证支持按订单和门店查询');
  await comparison.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '一键生成 QA 清单' }).click();
  const cases = base + '/requirements/' + id + '/qa-cases';
  await expect(page.getByTitle('标记通过').first()).toBeVisible();
  const { cases: generated } = await (await request.get(cases)).json();
  const first = generated[0];
  const row = page.getByRole('group', { name: first.title, exact: true });
  await expect(row).toContainText(first.precondition);
  await row.getByTitle('标记通过', { exact: true }).click();
  await expect(row.getByText('通过', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 CSV' }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const exported = Buffer.concat(chunks).toString();
  expect(exported.split('\n').find(line => line.includes(first.title))).toContain('通过');
});
