import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('从投放批次直接沿用、安排或跳过观察，重新打开可核对安排', async ({ request, page }) => {
  const post = async (url: string, data: object) => {
    const r = await request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const slug = 'observe-' + Date.now();
  const project = (await post('/api/projects', { name: '观察安排', slug })).id;
  const base = '/api/projects/' + project;
  const titles = ['已有计划', '安排观察', '无需回看'];
  const ids = await Promise.all(titles.map(async (title) => (await post(base + '/requirements', { title })).id));
  await post(base + '/versions', { code: 'V1', title: '试点登记', requirementIds: ids });
  const outcome = (i: number) => base + '/requirements/' + ids[i] + '/outcome';
  const today = (await (await request.get(outcome(0))).json()).today;
  expect(
    (
      await request.put(outcome(0), {
        data: { revision: 0, action: 'plan', expectation: '既有预期', observeOn: today }
      })
    ).ok()
  ).toBeTruthy();
  await page.goto('/?project=' + project + '&tab=versions&sub=versions');
  const release = page.getByRole('region', { name: 'V1 实际发布' });
  await release.getByRole('button', { name: '实际发布记录' }).click();
  await release.getByLabel('实际覆盖范围').fill('试点门店');
  for (const title of titles) await release.getByRole('checkbox', { name: new RegExp(title) }).check();
  await release.getByLabel('验证凭据').fill('签收单 135');
  await release.getByRole('button', { name: '确认实际发布' }).click();
  const group = (i: number) => release.getByRole('group', { name: titles[i] + ' 回看安排', exact: true });
  await expect(group(0)).toContainText(today);
  await group(0).getByRole('button', { name: '沿用第 1 轮回看' }).click();
  await group(1).getByLabel('回看预期').fill('核实十家门店的签收率');
  await group(1).getByLabel('观察日期').fill(today);
  await group(1).getByRole('button', { name: '安排回看', exact: true }).click();
  await group(2).getByRole('button', { name: '本次无需回看' }).click();
  await expect(group(2).getByText('本次无需回看', { exact: true })).toHaveRole('paragraph');
  await page.reload();
  await release.getByRole('button', { name: '实际发布记录' }).click();
  await release.getByRole('button', { name: '查看与安排回看' }).click();
  await expect(group(0)).toContainText('既有预期');
  await expect(group(1)).toContainText('核实十家门店的签收率');
  await expect(group(2)).toContainText('本次无需回看');
  await page.goto('/?project=' + project + '&tab=overview');
  const todo = page.locator('div.cursor-pointer').filter({hasText:'核实十家门店的签收率'}).getByRole('button',{name:'去处理'});
  await expect(todo).toHaveCount(1);
  await todo.click();
  await openRequirementSources(page);
  await expect(page.getByRole('region', { name: '上线结果回看' }).getByLabel('实际发布批次')).not.toHaveValue('');
});
