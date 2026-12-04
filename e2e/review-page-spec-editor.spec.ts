import { expect, test, type APIRequestContext } from '@playwright/test';
import { confirmAllAndPublish } from './support/release';

async function post(request: APIRequestContext, url: string, data: Record<string, unknown>) {
  const response = await request.post(url, { data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test('同一份页面规格可以从评审预览、原型卡片和画板节点读取，缺少正文时保护已保存的内容', async ({ page, request }) => {
  test.slow();
  const slug = 'screen-spec-' + Date.now();
  const project = await post(request, '/api/projects', { slug, name: '页面规格联调' });
  const base = '/api/projects/' + project.id;
  const req = await post(request, base + '/requirements', { title: '签收校验', initialPrdMarkdown: '# 确认签收' });
  const endpoint = await post(request, base + '/endpoints', { code: 'WEB', name: '网页端', kind: 'desktop' });
  const pagesPath = '/api/requirements/' + req.id + '/pages';
  const screen = await post(request, pagesPath, { code: 'WEB-001', title: '确认签收', endpointId: endpoint.id, initialHtml: '<main>确认签收</main>' });
  const { flow } = await post(request, base + '/requirements/' + req.id + '/flows', {
    title: '签收流程', endpointId: endpoint.id, nodes: [{ pageId: screen.id, nodeRole: 'reused' }],
  });
  const login = { username: 'spec-owner', password: 'Fixture-Review-84!' };
  await post(request, base + '/members', { ...login, displayName: '规格维护', role: 'pm' });
  await post(page.request, base + '/review-login', login);
  await confirmAllAndPublish(request, project.id);
  const selection = `&view=requirements&req=${req.id}&page=${screen.id}`;
  const reviewToolbar = page.getByRole('button', { name: /交互说明/ });
  const editButton = page.getByRole('button', { name: '编辑规格', exact: true });
  const markdown = '## 交互逻辑与页面说明\n签收后更新状态';
  const change = '签收后显示回执';
  const raw = page.getByPlaceholder(/^## 字段约束与输入规则/);
  const changeInput = page.getByPlaceholder(/^例如：提交按钮改为吸底/);
  const save = page.getByRole('button', { name: '保存全部规格' });

  await page.goto('/preview/' + slug + '?' + selection.slice(1));
  const frame = page.locator('iframe[data-prototype-frame="' + screen.id + '"]').first();
  await expect(frame).toHaveAttribute('src', /[?&]source=draft/);
  await reviewToolbar.click();
  await editButton.click();
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await raw.fill(markdown);
  await page.getByRole('button', { name: '添加要点' }).click();
  await changeInput.fill(change);
  const writePath = base + '/review-pages/' + screen.id + '/spec';
  let release!: () => void;
  let submitted!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const inFlight = new Promise<void>(resolve => { submitted = resolve; });
  await page.route('**' + writePath, async route => {
    submitted();
    await pending;
    await route.continue();
  }, { times: 1 });
  await save.click();
  try {
    await inFlight;
    await raw.fill(markdown + '并发送回执');
  } finally {
    release();
  }
  await expect(save).toBeEnabled();
  await expect(raw).toHaveValue(markdown + '并发送回执');
  const readPage = async () => (await (await request.get(pagesPath)).json()).pages[0];
  expect((await readPage()).specMd).toBe(markdown);
  await raw.fill(markdown);
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(page.getByText('签收后更新状态', { exact: true })).toBeVisible();
  await expect(page.getByText(change, { exact: true })).toBeVisible();

  const workspace = `/?project=${project.id}&tab=requirements&req=${req.id}`;
  const openSpec = page.getByRole('button', { name: /^规格文案/ });
  await page.goto(workspace);
  await page.getByRole('button', { name: /^原型页面/ }).click();
  await openSpec.click();
  await expect(changeInput).toHaveValue(change);
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await expect(raw).toHaveValue(markdown);
  await page.getByRole('button', { name: '取消', exact: true }).click();

  await page.goto(workspace + '&sub=flows&flow=' + flow.id);
  await expect(openSpec).toBeVisible();
  await page.route('**' + pagesPath, route => route.fulfill({ status: 503, json: { error: '规格暂时无法读取' } }));
  await openSpec.click();
  await expect(page.getByRole('alert').filter({ hasText: '规格暂时无法读取' })).toBeVisible();
  await expect(save).toHaveCount(0);
  await page.unroute('**' + pagesPath);
  await openSpec.click();
  await expect(changeInput).toHaveValue(change);
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await expect(raw).toHaveValue(markdown);

  const revised = [{ tag: '修改', text: '其他成员补充的要点' }];
  const otherEdit = await page.request.patch(base + '/review-pages/' + screen.id + '/change-items', {
    data: { baseItems: (await readPage()).changeItems, changeItems: revised },
  });
  expect(otherEdit.ok(), await otherEdit.text()).toBeTruthy();
  await raw.fill('我的后续草稿');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: '改版要点已在别处更新' })).toBeVisible();
  await expect(raw).toHaveValue('我的后续草稿');
  expect(await readPage()).toMatchObject({ specMd: markdown, changeItems: revised });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await openSpec.click();
  await expect(changeInput).toHaveValue(revised[0].text);
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await raw.fill('合并后的说明');
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await readPage()).toMatchObject({ specMd: '合并后的说明', changeItems: revised });

  await page.goto('/?mode=formal-review&projectId=' + slug + selection);
  await expect(frame).toHaveAttribute('src', /review-pages\//);
  await expect(frame).not.toHaveAttribute('src', /[?&]source=draft/);
  await reviewToolbar.click();
  await expect(editButton).toHaveCount(0);
  await expect(page.getByText(change, { exact: true })).toHaveCount(0);
});
