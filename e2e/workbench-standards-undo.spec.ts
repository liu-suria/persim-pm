import { expect, test } from '@playwright/test';
import type { WorkbenchStandardItem } from '../apps/web/src/pages/WorkbenchStandardsPage';

test('reset undo retries a transient failure with the original content and refuses a concurrent edit', async ({
  page,
}) => {
  const path = '/api/workbench/standards/language_fields';
  const read = async () => {
    const response = await page.request.get('/api/workbench/standards');
    expect(response.ok()).toBeTruthy();
    const { standards } = (await response.json()) as { standards: WorkbenchStandardItem[] };
    return standards.find((s) => s.dimension === 'language_fields')!;
  };
  const write = async (standard: WorkbenchStandardItem, expectedUpdatedAt: string) => {
    const r = await page.request.put(path, { data: { ...standard, expectedUpdatedAt } });
    expect(r.ok(), await r.text()).toBeTruthy();
  };
  const initial = await read();
  const previous = {
    ...initial,
    title: '撤销回归规范',
    summary: '保留这份摘要',
    markdown: '## 已保存的全文\n\n包含第二段与标点。',
    enabled: false,
  };
  await write(previous, initial.updatedAt);
  try {
    await page.goto('/?tab=standards');
    const reset = async () => {
      await page.getByRole('button', { name: '恢复默认', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: '恢复默认', exact: true }).click();
      await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeVisible();
      return read();
    };
    const defaults = await reset();
    expect(defaults.markdown).not.toBe(previous.markdown);
    const undoRequests: string[] = [];
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      undoRequests.push(route.request().postDataJSON().expectedUpdatedAt);
      if (undoRequests.length === 1) return route.fulfill({ status: 503, json: { error: '临时不可用，请重试' } });
      return route.continue();
    });
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    const failure = page.getByRole('alert').filter({ hasText: '临时不可用' });
    await failure.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByText('已撤销恢复默认', { exact: true })).toBeVisible();
    expect(undoRequests).toEqual([defaults.updatedAt, defaults.updatedAt]);
    expect(await read()).toMatchObject({
      title: previous.title,
      summary: previous.summary,
      markdown: previous.markdown,
      enabled: false,
    });
    const resetAgain = await reset();
    await write({ ...previous, markdown: '另一位负责人刚刚提交的新正文' }, resetAgain.updatedAt);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.getByText(/此次撤销已过期/)).toBeVisible();
    await expect(page.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
    expect((await read()).markdown).toBe('另一位负责人刚刚提交的新正文');
  } finally {
    await write(initial, (await read()).updatedAt);
  }
});
