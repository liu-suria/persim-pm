import { test, expect } from '@playwright/test';
import { openWorkOrderProcess } from './support/sections';

test('负责人查看等待、答复并登记首次离线进展', async ({ request, page }) => {
  const p = (await (await request.get('/api/projects')).json()).projects.find(
    (v: { slug: string }) => v.slug === 'persim-demo',
  );
  const send = async (url: string, data: Record<string, unknown>) => {
    const r = await request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const order = (
    await send('/api/projects/' + p.id + '/work-orders', {
      goal: '调查夜班为什么漏单',
      workflowType: 'research',
      delegation: { steps: { report: '调查员' } },
    })
  ).workOrder;
  const url = '/api/work-orders/' + order.id;
  const q = await send(url + '/decisions', { action: 'ask', taskId: 'report', question: '需要走访夜班吗？' });
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + order.id);
  await openWorkOrderProcess(page);
  const panel = page.locator('details').filter({ has: page.locator('summary', { hasText: '协作时间复盘' }) });
  await panel.locator('summary').click();
  await expect(panel).toContainText('调查员');
  await expect(panel).toContainText('尚无可见记录');
  await expect(panel).toContainText('等待答复');
  await send(url + '/decisions', { action: 'answer', decisionId: q.id, answer: '走访两家夜班门店' });
  await panel.getByRole('button', { name: '刷新记录' }).click();
  await panel.getByLabel('离线进展及证据位置').fill('已收到第一个夜班访谈记录，见 A1');
  await panel.getByRole('button', { name: '登记离线进展' }).click();
  await expect(panel).toContainText('答复到首次有记录的进展');
  await expect(panel).toContainText('工作台登记 · 已收到第一个夜班访谈记录，见 A1');
});
