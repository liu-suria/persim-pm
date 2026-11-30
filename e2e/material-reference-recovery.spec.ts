import { expect, test } from '@playwright/test';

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
  const panel = page.getByRole('region', { name: '引用的项目知识' });
  await expect(panel.getByRole('alert')).toContainText('引用暂时不可读');
  await expect(panel.getByText('尚无可见引用。')).toHaveCount(0);
  referencesUnavailable = false;
  await panel.getByRole('button', { name: '重新读取引用' }).click();
  await panel.getByRole('button', { name: '引用项目资料' }).click();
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
  await panel.getByRole('button', { name: /仓库遗失回执.*引用/ }).click();
  await page.reload();
  await panel.getByRole('link', { name: '查看来源版本' }).click();
  await expect(page.getByRole('region', { name: '资料详情' })).toContainText('试点仓库遗失回执');
});
