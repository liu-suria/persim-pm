import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { createApp } from '../apps/server/src/app';

test('从示例纪要核对三类事项，下次打开原纪要可找到选中待办的跟进人和实时状态', async ({ page }) => {
  const items = [
    { suggestion: 'decision', quote: '林岚拍板，12 月 1 日起仅在南区试点。', statement: '南区先行试点' },
    { suggestion: 'proposal', quote: '是否扩到西区，下次会上再决定。', statement: '西区范围待拍板' },
    { suggestion: 'action', quote: '周宁在 12 月 4 日前核对样本。', statement: '核对本次试点样本' }
  ].map((r, i) => ({ ...r, scope: '门店试点', locator: '第 ' + (i + 1) + ' 行' }));
  const provider = createServer(async (req, res) => {
    for await (const _ of req) {
      /* consume the model request */
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items }) } }] }));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const url = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port;
  const previous = process.env.SURIA_V2_MODEL_TARGETS;
  process.env.SURIA_V2_MODEL_TARGETS = JSON.stringify({ [url]: '127.0.0.1' });
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.route(
      (u) => u.pathname.startsWith('/api/'),
      async (route) => {
        const u = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({
            url: origin + u.pathname + u.search,
            headers: { ...route.request().headers(), origin, referer: origin + '/' }
          })
        });
      }
    );
    const p = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '纪要试点' } })).json();
    app.db
      .prepare(
        "INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES ('meeting','llm','试点',?,'now')"
      )
      .run(JSON.stringify({ baseUrl: url, apiKey: 'fixture', model: 'meeting-test' }));
    await page.goto('/?project=' + p.id + '&tab=materials');
    await page.getByRole('button', { name: '收录资料' }).click();
    const form = page.getByRole('form', { name: '收录项目资料' });
    await form.getByLabel('资料标题').fill('示例会议纪要');
    await form.getByLabel('资料类别').selectOption('strategy');
    await form
      .getByLabel('上传 UTF-8 文件', { exact: false })
      .setInputFiles({
        name: '纪要.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from(items.map((i) => i.quote).join('\n'))
      });
    await form.getByLabel(/允许将此来源各版本的原文/).check();
    await form.getByRole('button', { name: '保存原件' }).click();
    const review = page.getByRole('region', { name: '资料详情' });
    await review.getByRole('button', { name: 'AI 提取候选' }).click();
    for (const item of items) {
      const card = review.getByRole('group', { name: item.statement, exact: true });
      await expect(card.getByLabel('纪要事项性质')).toHaveValue(item.suggestion);
      if (item.suggestion === 'decision') {
        await card.getByLabel('决策人').fill('林岚');
        await card.getByLabel('生效日期').fill('2026-12-01');
      }
      await card.getByRole('button', { name: '确认记录' }).click();
      await expect(card).toContainText('已确认');
    }
    await expect(review.getByRole('button', { name: '转为协作单' })).toHaveCount(1);
    const action = review.getByRole('group', { name: items[2].statement });
    await action.getByRole('button', { name: '转为协作单' }).click();
    await action.getByLabel(/协作单目标/).fill('12 月 4 日前核对样本');
    await action.getByLabel('跟进人', { exact: true }).fill('周宁');
    await page.getByRole('button', {name:'已确认知识'}).click();
    await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
    await action.getByRole('button',{name:'取消',exact:true}).click();
    await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
    await expect(action.getByLabel('跟进人',{exact:true})).toHaveValue('周宁');
    await action.getByRole('button',{name:'取消',exact:true}).click();
    await page.getByRole('alertdialog').getByRole('button',{name:'放弃委派'}).click();
    await action.getByRole('button',{name:'转为协作单'}).click();
    await expect(action.getByLabel('跟进人',{exact:true})).toHaveValue('');
    await action.getByLabel(/协作单目标/).fill('12 月 4 日前核对样本');
    await action.getByLabel('跟进人',{exact:true}).fill('周宁');
    await action.getByRole('button', { name: '确认创建' }).click();
    await expect(action).toContainText('周宁（仅登记联系人）');
    await expect(action).toContainText('待处理');
    const link = action.getByRole('link', { name: '12 月 4 日前核对样本' });
    const orderId = new URL((await link.getAttribute('href'))!, origin).searchParams.get('wo');
    await link.click();
    await expect(page).toHaveURL(new RegExp('wo=' + orderId));
    const transition = await app.inject({
      method: 'POST',
      url: '/api/work-orders/' + orderId + '/stage-action',
      payload: { action: 'confirm_scope' }
    });
    expect(transition.statusCode).toBe(200);
    await page.goto('/?project=' + p.id + '&tab=materials');
    await page.getByRole('button', { name: /示例会议纪要/ }).click();
    await expect(action).toContainText('周宁（仅登记联系人）');
    await expect(action).toContainText('执行中');
    await expect(action.getByRole('button', { name: '转为协作单' })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
    await app.close();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    if (previous === undefined) delete process.env.SURIA_V2_MODEL_TARGETS;
    else process.env.SURIA_V2_MODEL_TARGETS = previous;
  }
});
