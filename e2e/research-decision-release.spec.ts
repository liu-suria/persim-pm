import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('an accepted research receipt follows a candidate into a confirmed rollout', async ({ page, request }) => {
  const keyWarnings: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('children with the same key')) {
      keyWarnings.push(message.text());
    }
  });
  async function post(url: string, data: Record<string, unknown>) {
    const res = await request.post(url, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  }
  const { id } = await post('/api/projects', { name: '门店交接复盘', slug: 'receipt-rollout-' + Date.now() });
  const base = '/api/projects/' + id;
  const { workOrder } = await post(base + '/work-orders', { goal: '查清退款为什么遗漏' });
  const order = '/api/work-orders/' + workOrder.id;
  await post(order + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['核对原始登记'] } });
  await post(order + '/stage-action', {
    action: 'submit_review',
    deliveryReport: {
      content: '晚班交班时漏签收',
      evidence: '试点登记 R2901',
      counterEvidence: '只覆盖一个门店',
      decision: 'continue'
    }
  });
  const { revision } = await (await request.get(order + '/acceptance-scope')).json();
  await post(order + '/accept', { revision });
  await page.goto('/?project=' + id + '&tab=work-orders&wo=' + workOrder.id);
  const decision = page.getByRole('region', { name: '研究结论去向' });
  await decision.getByLabel('候选需求标题').fill('晚班签收登记');
  await decision.getByRole('button', { name: '转为候选需求' }).click();
  await decision.getByRole('link', { name: /查看关联需求/ }).click();
  await openRequirementSources(page);
  const source = page.getByRole('region', { name: '研究来源' });
  await source.locator('summary').click();
  await expect(source).toContainText('试点登记 R2901');
  await expect(source).toContainText('只覆盖一个门店');
  const req = new URL(page.url()).searchParams.get('req');
  expect(req).toBeTruthy();
  await post(base + '/versions', { code: 'V2', title: '签收试点', requirementIds: [req] });
  await page.goto('/?project=' + id + '&tab=versions&sub=versions');
  const release = page.getByRole('region', { name: 'V2 实际发布' });
  await release.getByRole('button', { name: '实际发布记录' }).click();
  await expect(release).toContainText('暂无可查看的实际发布批次');
  await release.getByLabel('实际覆盖范围').fill('西湖门店晚班');
  await release.getByRole('checkbox', { name: /晚班签收登记/ }).check();
  await release.getByLabel('验证凭据').fill('上线单 A-310');
  await release.getByRole('button', { name: '确认实际发布' }).click();
  await expect(release).toContainText('验证凭据 · 上线单 A-310');
  await page.reload();
  await release.getByRole('button', { name: '实际发布记录' }).click();
  await expect(release).toContainText('西湖门店晚班');
  expect(keyWarnings).toEqual([]);
});
