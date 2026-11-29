import { test, expect } from '@playwright/test';

for (const research of [true, false]) test((research ? '研究' : '产品') + '交付人可声明旧简报并在验收前核对新条件', async ({ page }) => {
  const goal = research ? '调查门店为什么漏单' : '改进门店首页页面原型';
  const projects = (await (await page.request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  const project = projects.find(item => item.slug === 'persim-demo')!;
  const created = await page.request.post('/api/projects/' + project.id + '/work-orders', { data: { goal } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = (await created.json()).workOrder;
  const base = '/api/work-orders/' + id;
  const confirm = async (criterion: string) => {
    const response = await page.request.post(base + '/stage-action', { data: { action: 'confirm_scope', scope: { acceptance: [criterion] } } });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  await confirm('确认门店 A 的结果');
  const v1 = (await (await page.request.get(base + '/brief')).json()).version;
  await confirm('同时确认门店 B 的结果');
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + id);
  await page.getByLabel('交付使用的简报版本').fill(v1.id);
  if (research) {
    await page.getByLabel('交付正文', { exact: true }).fill('交接时段集中漏单');
    await page.getByLabel('证据来源', { exact: true }).fill('门店 A 的交接班记录');
    await page.getByLabel('反例或局限', { exact: true }).fill('门店 B 尚未观察');
    await page.getByLabel('建议决定', { exact: true }).selectOption('continue');
    await page.getByRole('button', { name: '提交交付物', exact: true }).click();
  } else {
    await page.getByRole('button', { name: '提交验收', exact: true }).first().click();
  }
  await page.getByRole('button', { name: '通过验收', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('交付使用简报 v1 · 最近确认 v2');
  await expect(dialog).toContainText('原简报 · 确认门店 A 的结果');
  await expect(dialog).toContainText('当前 · 同时确认门店 B 的结果');
});
