import { expect, test } from '@playwright/test';

test('提示词清理失败后只重读列表，重试保留未提交正文', async ({ page, request }) => {
  const ids = new Set<string>();
  for (const [i, enabled] of [true, false, false].entries()) {
    const response = await request.post('/api/prompts', {
      data: {
        slug: 'purge-recovery-' + Date.now() + '-' + i,
        title: '流程验证 ' + i,
        content: '原始模板正文',
        enabled,
      },
    });
    expect(response.ok()).toBeTruthy();
    ids.add((await response.json()).prompt.id);
  }
  let posts = 0;
  let deletes = 0;
  let failRefresh = false;
  await page.route('**/api/prompts', async (route) => {
    if (failRefresh) {
      failRefresh = false;
      return route.fulfill({ status: 503, json: { error: '列表稍后可读' } });
    }
    const response = await route.fetch();
    const { prompts } = await response.json();
    return route.fulfill({ json: { prompts: prompts.filter((p: { id: string }) => ids.has(p.id)) } });
  });
  await page.route('**/api/prompts/*', async (route) => {
    if (route.request().method() === 'POST') {
      posts++;
      if (posts === 1) {
        // Simulate a legacy endpoint. Retrying through unguarded per-item DELETE is unsafe.
        failRefresh = true;
        return route.fulfill({ status: 405, json: { error: '旧版接口' } });
      }
      // Limit this fixture to its own records even when the suite shares a server.
      for (const id of [...ids].slice(1))
        expect((await request.delete('/api/prompts/' + id)).ok()).toBeTruthy();
      failRefresh = true;
      return route.fulfill({ json: { ok: true, deletedCount: 2 } });
    }
    if (route.request().method() === 'DELETE') deletes++;
    return route.continue();
  });
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: /提示词模板库 1/ }).click();
  const input = page.getByPlaceholder('编写结构化提示词指令...');
  await expect(input).toHaveValue('原始模板正文');
  await input.fill('继续编辑的未保存正文');
  async function purge() {
    await page.getByRole('button', { name: '清理已停用旧项' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '确认清理' }).click();
  }
  await purge();
  await expect(page.getByText(/列表尚未刷新/)).toBeVisible();
  await page.getByRole('button', { name: '重新读取提示词列表' }).click();
  await expect(page.getByText(/请核对当前列表后重试/)).toBeVisible();
  expect(posts).toBe(1);
  await expect(input).toHaveValue('继续编辑的未保存正文');
  await purge();
  await expect(page.getByText(/已清理 2 条提示词模板。列表尚未刷新/)).toBeVisible();
  await page.getByRole('button', { name: /产品流程规则 \d/ }).click();
  await page.getByRole('button', { name: /提示词模板库 1/ }).click();
  await page.getByRole('button', { name: '重新读取提示词列表' }).click();
  expect(posts).toBe(2);
  await expect(page.getByText('已清理 2 条提示词模板。')).toBeVisible();
  expect(deletes).toBe(0);
  await expect(input).toHaveValue('继续编辑的未保存正文');
});
