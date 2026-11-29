import { expect, test } from '@playwright/test';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

test('工单逐批等待粘贴与拖入，删除失败可重试，创建只携带保留的附件', async ({ page, request }) => {
  await page.goto('/?project=persim-demo&tab=work-orders');
  await page.getByRole('button', { name: '新建协作工单' }).first().click();
  const dialog = page.getByRole('dialog', { name: '新建协作工单' }),
    goal = dialog.getByPlaceholder(/客户扫码提交售后工单/);
  await goal.fill('核对门店订单，依据附件调查问题');
  const create = dialog.getByRole('button', { name: /创建协作工单并生成/ });
  const close = dialog.getByRole('button', { name: '关闭', exact: true });
  const first = gate(),
    second = gate(),
    del = gate();
  const seen: string[] = [];
  await page.route('**/work-orders/attachments', async (route) => {
    const name = route.request().postDataJSON().fileName;
    seen.push(name);
    await (name === 'first.txt' ? first : second).wait;
    await route.continue();
  });
  let deletes = 0;
  await page.route('**/work-orders/attachments/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    if (++deletes === 1) {
      await del.wait;
      return route.fulfill({ status: 503, json: { error: '暂时无法删除' } });
    }
    return route.continue();
  });
  let submitted = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/work-orders')) submitted++;
  });
  try {
    await goal.evaluate((el) => {
      const data = new DataTransfer();
      data.items.add(new File(['one'], 'first.txt', { type: 'text/plain' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await dialog.getByText(/支持拖入或上传/).evaluate((el) => {
      const data = new DataTransfer();
      data.items.add(new File(['two'], 'second.txt', { type: 'text/plain' }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(() => seen.slice().sort()).toEqual(['first.txt', 'second.txt']);
    await expect(create).toBeDisabled();
    first.release();
    await expect(dialog.getByText('first.txt', { exact: true })).toBeVisible();
    await expect(create).toBeDisabled();
    await expect(close).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await goal.evaluate((el) => el.closest('form')!.requestSubmit());
    expect(submitted).toBe(0);
    second.release();
    await expect(dialog.getByText('second.txt', { exact: true })).toBeVisible();
    await expect(create).toBeEnabled();
    const remove = dialog.getByRole('button', { name: '移除附件' }).first();
    await remove.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await remove.click();
    await page.getByRole('alertdialog').getByRole('button', { name: '删除附件' }).click();
    await expect.poll(() => deletes).toBe(1);
    await goal.evaluate((el) => el.closest('form')!.requestSubmit());
    await expect(create).toBeDisabled();
    await expect(close).toBeDisabled();
    expect(submitted).toBe(0);
    del.release();
    await expect(dialog.getByText(/暂时无法删除/)).toBeVisible();
    await expect(create).toBeEnabled();
    await remove.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await remove.click();
    await page.getByRole('alertdialog').getByRole('button', { name: '删除附件' }).click();
    await expect(dialog.getByText('first.txt', { exact: true })).toHaveCount(0);
    const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/work-orders'));
    await create.click();
    const result = await response;
    expect(result.ok(), await result.text()).toBeTruthy();
    const { workOrder } = await result.json();
    const attached = await request.get(result.url() + '/' + workOrder.id + '/attachments');
    expect((await attached.json()).attachments.map((a: { fileName: string }) => a.fileName)).toEqual(['second.txt']);
    expect(submitted).toBe(1);
  } finally {
    first.release();
    second.release();
    del.release();
  }
});

test('导航放弃旧草稿后，迟到的附件结果不会进入重新打开的工单', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=work-orders');
  const opener = page.getByRole('button', { name: '新建协作工单' }).first();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: '新建协作工单' });
  const old = gate(),
    started = gate();
  await page.route('**/work-orders/attachments', async (route) => {
    started.release();
    await old.wait;
    await route.continue();
  });
  try {
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: '旧会话.txt', mimeType: 'text/plain', buffer: Buffer.from('old') });
    await started.wait;
    // The workbench handles browser history changes in-place, so the old HTTP request remains alive.
    await page.evaluate(() => {
      history.pushState({}, '', '/?project=persim-demo&tab=overview');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.getByRole('alertdialog').getByRole('button', { name: '放弃修改并继续' }).click();
    await expect(dialog).toHaveCount(0);
    await page.evaluate(() => history.back());
    await opener.click();
    await expect(dialog.getByRole('button', { name: /创建协作工单并生成/ })).toBeEnabled();
    const reply = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/work-orders/attachments'),
    );
    old.release();
    expect((await reply).ok()).toBeTruthy();
    await expect(dialog.getByText('旧会话.txt', { exact: true })).toHaveCount(0);
  } finally {
    old.release();
  }
});
