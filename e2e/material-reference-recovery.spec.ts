import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('需求引用读失败可原位重试，重搜已确认知识后能引用并回到原件', async ({ page, request }) => {
  async function post(url: string, data: object) {
    const response = await request.post(url, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const project = await post('/api/projects', { name: '证据重试 ' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(base + '/requirements', { title: '核对本周签收' });
  const source = await post(base + '/materials', {
    title: '试点反馈',
    raw: '试点仓库遗失回执',
    kind: 'feedback',
    visibility: 'project',
    allowAgent: false,
  });
  const url = base + '/materials/' + source.id;
  const details = async () => (await request.get(url)).json();
  const version = url + '/versions/' + (await details()).version.id;
  await post(version + '/candidates', {
    statement: '仓库遗失回执',
    quote: '试点仓库遗失回执',
    scope: '试点',
    locator: '第 1 行',
  });
  await post(version + '/review/' + (await details()).findings[0].id, { action: 'confirm' });
  let referencesUnavailable = true,
    knowledgeFailed = false;
  await page.route('**/materials/references?*', (route) => {
    if (!referencesUnavailable) return route.continue();
    return route.fulfill({ status: 503, json: { error: '引用暂时不可读' } });
  });
  await page.goto('/?project=' + project.id + '&tab=requirements&req=' + req.id);
  await openRequirementSources(page);
  const panel = page.getByRole('region', { name: '引用的项目知识' });
  await expect(panel.getByRole('alert')).toContainText('引用暂时不可读');
  await expect(panel.getByText('暂无引用')).toHaveCount(0);
  referencesUnavailable = false;
  await panel.getByRole('button', { name: '重试', exact: true }).click();
  await panel.getByRole('button', { name: '引用资料', exact: true }).click();
  await page.route('**/materials/knowledge?q=*', (route) => {
    if (knowledgeFailed || !decodeURIComponent(route.request().url()).includes('仓库'))
      return route.continue();
    knowledgeFailed = true;
    return route.fulfill({ status: 503, json: { error: '知识暂时不可搜索' } });
  });
  await panel.getByRole('searchbox').fill('仓库');
  await expect(panel.getByRole('alert')).toContainText('知识暂时不可搜索');
  await panel.getByRole('button', { name: '重新查找知识' }).click();
  await expect(panel.getByRole('searchbox')).toHaveValue('仓库');
  await panel.getByRole('button', { name: /仓库遗失回执 · v1/ }).click();
  // Wait for the reference to be saved (it lists its source link) before reloading.
  await expect(panel.getByRole('link', { name: '来源', exact: true })).toBeVisible();
  await page.reload();
  await openRequirementSources(page);
  await panel.getByRole('link', { name: '来源', exact: true }).click();
  await expect(page.getByRole('region', { name: '资料详情' })).toContainText('试点仓库遗失回执');
});

test('知识库与需求引用可浏览所有已确认结论，最后一页没有空翻页', async ({ page, request }) => {
  async function post(url: string, data: object) {
    const response = await request.post(url, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }

  const project = await post('/api/projects', { name: '档案索引验收' });
  const base = '/api/projects/' + project.id;
  const requirement = await post(base + '/requirements', { title: '引用早期访谈' });
  const source = await post(base + '/materials', { title: '走访台账', raw: '签收已复核', kind: 'research' });
  const sourceUrl = base + '/materials/' + source.id;
  const details = async () => (await request.get(sourceUrl)).json();
  const version = sourceUrl + '/versions/' + (await details()).version.id;
  async function confirm(index: number) {
    const statement = '试点样本 ' + index;
    await post(version + '/candidates', { statement, quote: '签收已复核', scope: '本轮', locator: '第 1 行' });
    const finding = (await details()).findings.find((row: { statement: string }) => row.statement === statement);
    await post(version + '/review/' + finding.id, { action: 'confirm' });
  }
  for (let i = 1; i <= 50; i++) await confirm(i);

  await page.goto('/?project=' + project.id + '&tab=materials');
  await page.getByRole('button', { name: '已确认知识', exact: true }).click();
  const list = page.getByRole('region', { name: '已确认知识列表' });
  await expect(list.getByRole('button', { name: '查看原件' })).toHaveCount(50);
  await expect(list.getByRole('button', { name: '下一页' })).toHaveCount(0);
  await confirm(51);
  await page.goto('/?project=' + project.id + '&tab=requirements&req=' + requirement.id);
  await openRequirementSources(page);
  const picker = page.getByRole('region', { name: '引用的项目知识' });
  await picker.getByRole('button', { name: '引用资料', exact: true }).click();
  const next = picker.getByRole('button', { name: '下一页' });
  await expect(next).toBeVisible();
  // Another reviewer confirms a newer item after the first page was read.
  await confirm(52);
  await next.click();
  await expect(picker.getByRole('button', { name: '下一页' })).toHaveCount(0);
  await expect(picker.getByRole('button', { name: / · v1$/ })).toHaveCount(1);
  await picker.getByRole('button', { name: '试点样本 1 · v1', exact: true }).click();
  await expect(picker.getByRole('link', { name: '来源', exact: true })).toBeVisible();
  await picker.getByRole('link', { name: '来源', exact: true }).click();
  await expect(page.getByRole('region', { name: '资料详情' })).toContainText('签收已复核');
});
