import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';
test('在需求回看选择已发布批次、登记前后样本，刷新后仍可核对来源', async ({ request, page }) => {
  const p = (await (await request.get('/api/projects')).json()).projects.find(
    (v: { slug: string }) => v.slug === 'persim-demo'
  );
  const base = '/api/projects/' + p.id;
  const send = async (url: string, data: Record<string, unknown>) => {
    const r = await request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const req = (await send(base + '/requirements', { title: '样本 ' + Date.now() })).id;
  const v = (await send(base + '/versions', { code: 'V' + Date.now(), title: '批次核对', requirementIds: [req] }))
    .version;
  const batch = await send(base + '/versions/' + v.id + '/rollouts', {
    requestId: 'pilot',
    coverage: '三家试点',
    releasedAt: '2022-03-01T20:00:00.000Z',
    evidence: '试点签收单',
    requirementIds: [req]
  });
  const url = base + '/requirements/' + req + '/outcome';
  const today = (await (await request.get(url)).json()).today;
  expect(
    (
      await request.put(url, {
        data: { revision: 0, action: 'plan', expectation: '签收信息更完整', observeOn: today }
      })
    ).ok()
  ).toBeTruthy();
  await page.goto('/?project=persim-demo&tab=requirements&req=' + req);
  await openRequirementSources(page);
  const facts = page.getByRole('region', { name: '需求的计划、评审与投放' });
  await expect(facts).toContainText('批次核对');
  await expect(facts).toContainText('正式快照未收录本需求');
  await expect(facts).toContainText('三家试点');
  await expect(facts).toContainText('试点签收单');
  const panel = page.getByRole('region', { name: '上线结果回看' });
  await panel.getByLabel('实际发布批次').selectOption(batch.id);
  await expect(panel).toContainText('试点签收单');
  await expect(panel).toContainText('签收信息更完整');
  for (const [field, count] of [
    ['发布前样本数', '20'],
    ['发布前事件数', '5'],
    ['发布后样本数', '10'],
    ['发布后事件数', '8']
  ])
    await panel.getByLabel(field).fill(count);
  await panel.getByLabel('实际结果').fill('试点样本中八份有签收');
  await panel.getByLabel('来源证据链接').fill('https://example.org/pilot');
  await panel.getByLabel('决定').selectOption('continue');
  await panel.getByRole('button', { name: '保存回看结果' }).click();
  await expect(panel).toContainText('8/10（80%）');
  await page.reload();
  await openRequirementSources(page);
  await expect(panel.getByLabel('实际发布批次')).toHaveValue(batch.id);
  await expect(panel).toContainText('5/20（25%）');
});
