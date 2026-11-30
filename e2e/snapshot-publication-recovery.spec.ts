import { expect, test } from '@playwright/test';

test('lost publish response, page reload and interrupted polling preserve the confirmed snapshot; next publish creates a new one', async ({
  page,
  request,
}) => {
  const { id } = await (await request.post('/api/projects', { data: { name: '恢复候选发布' } })).json();
  const base = '/api/projects/' + id;
  const keys: string[] = [];
  await page.route('**/snapshots?async=1', async (route) => {
    keys.push(route.request().postDataJSON().requestId);
    if (keys.length === 2) return route.abort('failed');
    const response = await route.fetch();
    if (keys.length === 1) return route.abort('failed');
    return route.fulfill({ response });
  });
  await page.goto('/?project=' + id + '&tab=delivery&sub=snapshots');
  const label = page.getByPlaceholder('例如：v2.1.0-评审定稿');
  await label.fill('R-test');
  await page.getByText('立即设为正式发布版', { exact: true }).click();
  await page.getByRole('button', { name: '仅生成已定稿快照' }).click();
  const status = page.getByRole('region', { name: '本次发布结果' });
  await expect(status).toContainText('暂时查不到');
  await page.reload();
  await expect(status).toContainText('快照已生成');
  expect(keys).toHaveLength(1);
  await page.route('**/snapshots/publish-requests/*', (route) =>
    route.fulfill({ status: 503, json: { error: '状态暂不可读' } }),
  );
  await page.reload();
  await expect(status).toContainText('暂时查不到');
  await page.unroute('**/snapshots/publish-requests/*');
  await status.getByRole('button', { name: '重新查询此次发布' }).click();
  await expect(status).toContainText('快照已生成');
  expect((await (await request.get(base + '/snapshots')).json()).snapshots).toHaveLength(1);
  await status.getByRole('button', { name: '发起下一次发布' }).click();
  await expect(label).toHaveValue('R-test');
  await page.getByRole('button', { name: '仅生成已定稿快照' }).click();
  await expect(status).toContainText('暂时查不到');
  await page.reload();
  await expect(status).toContainText('暂未找到此次发布');
  expect(keys).toHaveLength(2);
  await status.getByRole('button', { name: '按原确认重新提交' }).click();
  await expect(status).toContainText('快照已生成');
  expect(keys[2]).toBe(keys[1]);
  expect(keys.at(-1)).not.toBe(keys[0]);
  expect((await (await request.get(base + '/snapshots')).json()).snapshots).toHaveLength(2);
});

test('a previously opened tab recovers the other tab’s lost reply before publishing; project receipts stay isolated', async ({
  page: first,
  context,
  request,
}) => {
  const make = async (name: string) =>
    (await (await request.post('/api/projects', { data: { name } })).json()).id as string;
  const a = await make('发布接续甲');
  const b = await make('发布接续乙');
  const url = (p: string) => '/?project=' + p + '&tab=delivery&sub=snapshots';
  const second = await context.newPage();
  const receipt = (p: typeof first) => p.getByRole('region', { name: '本次发布结果' });
  const field = (p: typeof first) => p.getByPlaceholder('例如：v2.1.0-评审定稿');
  await Promise.all([first.goto(url(a)), second.goto(url(a))]);
  await field(first).fill('首个确认');
  await field(second).fill('另一份草稿');
  await first.route('**/snapshots?async=1', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await first.getByRole('button', { name: '发布已定稿内容并设为正式版' }).click();
  await expect(receipt(first)).toContainText('暂时查不到');
  await first.close();
  let posts = 0;
  await context.route('**/snapshots?async=1', (route) => {
    posts++;
    return route.continue();
  });
  await second.getByRole('button', { name: '发布已定稿内容并设为正式版' }).click();
  await expect(receipt(second)).toContainText('首个确认');
  await expect(receipt(second)).toContainText('快照已生成');
  expect(posts).toBe(0);
  await second.close();
  const reopened = await context.newPage();
  await reopened.goto(url(b));
  await expect(reopened.getByRole('button', { name: '发布已定稿内容并设为正式版' })).toBeEnabled();
  await expect(receipt(reopened)).toHaveCount(0);
  await reopened.goto(url(a));
  await expect(receipt(reopened)).toContainText('首个确认');
  await expect(receipt(reopened)).toContainText('快照已生成');
  expect((await (await request.get('/api/projects/' + a + '/snapshots')).json()).snapshots).toHaveLength(1);
  const otherDraft = await context.newPage();
  await otherDraft.goto(url(a));
  await expect(receipt(otherDraft)).toContainText('快照已生成');
  await receipt(reopened).getByRole('button', { name: '发起下一次发布' }).click();
  await field(reopened).fill('第二个确认');
  await reopened.getByRole('button', { name: '发布已定稿内容并设为正式版' }).click();
  await expect(receipt(reopened)).toContainText('快照已生成');
  // A stale terminal tab can acknowledge only its own ID; it must rediscover the second one.
  await receipt(otherDraft).getByRole('button', { name: '发起下一次发布' }).click();
  await expect(receipt(otherDraft)).toContainText('第二个确认');
  expect(posts).toBe(1);
});

test('an unavailable durable receipt store prevents submission and retains the draft', async ({
  page,
  request,
}) => {
  const { id } = await (await request.post('/api/projects', { data: { name: '回执存储异常' } })).json();
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...args: Parameters<typeof indexedDB.open>) => {
      if (args[0] === 'persim-snapshot-publications' && !sessionStorage.getItem('enable-receipts'))
        throw new DOMException('storage unavailable', 'SecurityError');
      return open(...args);
    };
  });
  let posts = 0;
  await page.route('**/snapshots?async=1', (route) => {
    posts++;
    return route.continue();
  });
  await page.goto('/?project=' + id + '&tab=delivery&sub=snapshots');
  await expect(page.getByRole('alert')).toContainText('本页未提交');
  const label = page.getByPlaceholder('例如：v2.1.0-评审定稿');
  await label.fill('保留输入');
  const send = page.getByRole('button', { name: '发布已定稿内容并设为正式版' });
  await expect(send).toBeDisabled();
  expect(posts).toBe(0);
  await page.evaluate(() => sessionStorage.setItem('enable-receipts', '1'));
  await page.getByRole('button', { name: '重新读取发布回执' }).click();
  await expect(send).toBeEnabled();
  await expect(label).toHaveValue('保留输入');
});

test('a quota failure before POST can be retried; failure acknowledging success cannot erase the visible result', async ({
  page,
  request,
}) => {
  const { id } = await (await request.post('/api/projects', { data: { name: '回执配额' } })).json();
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('persim:snapshot-request:'))
        throw new DOMException('Web Storage denied', 'SecurityError');
      return get.call(this, key);
    };
    for (const op of ['add', 'delete'] as const) {
      const method = IDBObjectStore.prototype[op];
      Object.defineProperty(IDBObjectStore.prototype, op, {
        value: function (this: IDBObjectStore, ...args: unknown[]) {
          if (
            this.transaction.db.name === 'persim-snapshot-publications' &&
            document.documentElement.dataset.quota === op
          ) {
            // A quota failure aborts the entire write transaction after the request is queued.
            const pending = Reflect.apply(method, this, args);
            this.transaction.abort();
            return pending;
          }
          return Reflect.apply(method, this, args);
        },
      });
    }
  });
  let posts = 0;
  await page.route('**/snapshots?async=1', (route) => {
    posts++;
    return route.continue();
  });
  await page.goto('/?project=' + id + '&tab=delivery&sub=snapshots');
  const send = page.getByRole('button', { name: '发布已定稿内容并设为正式版' });
  const receipt = page.getByRole('region', { name: '本次发布结果' });
  await page.getByPlaceholder('例如：v2.1.0-评审定稿').fill('配额恢复');
  await page.evaluate(() => (document.documentElement.dataset.quota = 'add'));
  await send.click();
  await expect(page.getByRole('alert')).toContainText('本次未提交');
  expect(posts).toBe(0);
  await page.evaluate(() => delete document.documentElement.dataset.quota);
  await page.getByRole('button', { name: '重新读取发布回执' }).click();
  await send.click();
  await expect(receipt).toContainText('快照已生成');
  await page.evaluate(() => (document.documentElement.dataset.quota = 'delete'));
  await receipt.getByRole('button', { name: '发起下一次发布' }).click();
  await expect(page.getByRole('alert')).toContainText('已收到的发布结果仍然保留');
  await expect(receipt).toContainText('快照已生成');
  expect(posts).toBe(1);
  await page.evaluate(() => delete document.documentElement.dataset.quota);
  await receipt.getByRole('button', { name: '发起下一次发布' }).click();
  await expect(send).toBeEnabled();
  expect(pageErrors).toEqual([]);
});

test('two simultaneous confirmations after the same preflight claim only one request', async ({
  page,
  context,
  request,
}) => {
  const { id } = await (await request.post('/api/projects', { data: { name: '并发确认' } })).json();
  const url = '/?project=' + id + '&tab=delivery&sub=snapshots';
  const other = await context.newPage();
  const submit = (p: typeof page) => p.getByRole('button', { name: '发布已定稿内容并设为正式版' });
  const preflightPath = '/api/projects/' + id + '/snapshots/preflight';
  const tabs = [page, other];
  for (const [index, tab] of tabs.entries()) {
    // The initial catalogue read uses the same URL as the submit-time preflight.
    await Promise.all([
      tab.waitForResponse(response => new URL(response.url()).pathname === preflightPath && response.ok()),
      tab.goto(url),
    ]);
    await expect(submit(tab)).toBeEnabled();
    const field = tab.getByPlaceholder('例如：v2.1.0-评审定稿');
    const label = index === 0 ? '并发甲' : '并发乙';
    await field.fill(label);
    await expect(field).toHaveValue(label);
  }
  let posts = 0;
  await context.route('**/snapshots?async=1', (route) => {
    posts++;
    return route.continue();
  });

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    for (const tab of tabs) {
      await tab.route('**' + preflightPath, async route => {
        await gate;
        await route.continue();
      }, { times: 1 });
      await Promise.all([
        tab.waitForRequest(req => new URL(req.url()).pathname === preflightPath),
        submit(tab).click(),
      ]);
    }
  } finally {
    release();
  }
  const status = (p: typeof page) => p.getByRole('region', { name: '本次发布结果' });
  // The losing tab can query before the winning POST arrives. Retrying that *same* ID is safe.
  for (const p of [page, other]) {
    await expect(status(p)).toContainText(/快照已生成|暂未找到/);
    if (await status(p).getByRole('button', { name: '按原确认重新提交' }).count()) await p.reload();
    await expect(status(p)).toContainText('快照已生成');
  }
  expect(await status(page).textContent()).toBe(await status(other).textContent());
  expect(posts).toBe(1);
  expect((await (await request.get('/api/projects/' + id + '/snapshots')).json()).snapshots).toHaveLength(1);
  await context.unrouteAll({behavior:'wait'});
});
