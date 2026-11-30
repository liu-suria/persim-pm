import { expect, test } from '@playwright/test';

test('cleanup history reaches the next page and resets its cursor when switching filters', async ({page}) => {
  const received: string[] = [];
  await page.route('**/api/system/manual-cleanup?**', async route => {
    const params = new URL(route.request().url()).searchParams;
    const filter = params.get('status')!;
    const after = Number(params.get('after') ?? '0');
    received.push(filter + '/' + after);
    const ids = filter === 'resolved' ? (after === 0 ? Array.from({length: 100}, (_, i) => i + 1) : [101]) : [];
    const items = ids.map(id => ({id, kind: 'page_journal', root: 'assets', relativePath: 'record/' + id,
      sourceId: '', reason: '历史测试记录', recordedAt: '2026-10-01', disposition: 'retained',
      resolvedAt: '2026-10-01', resolvedBy: 'owner', note: ''}));
    await route.fulfill({json: {items, nextAfter: ids.length === 100 ? 100 : null}});
  });
  await page.goto('/?tab=system');
  const card = page.locator('section').filter({has: page.getByRole('heading', {name: '磁盘人工清理队列'})}).last();
  await card.getByRole('button', {name: '已处置', exact: true}).click();
  await card.getByRole('button', {name: '下一页'}).click();
  await expect(card.getByText('assets/record/101', {exact: true})).toBeVisible();
  await card.getByRole('button', {name: '待处置', exact: true}).click();
  await expect(card.getByText('当前无待人工清理的磁盘残留项。')).toBeVisible();
  await expect(card.getByText('assets/record/101')).toHaveCount(0);
  await card.getByRole('button', {name: '已处置', exact: true}).click();
  await expect(card.getByText('assets/record/1', {exact: true})).toBeVisible();
  expect(received).toContain('resolved/100');
});
