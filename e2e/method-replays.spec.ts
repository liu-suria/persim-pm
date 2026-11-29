import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { createApp } from '../apps/server/src/app';

test('compare two actual deliveries and rerun only current rules against frozen work-order evidence', async ({ page, request }) => {
  const inputs: string[] = [];
  const provider = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    inputs.push(body.messages.map((m: { content: string }) => m.content).join('\n'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '客服可从订单详情查看版本号。' } }] }));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const baseUrl = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port;
  const oldTargets = process.env.SURIA_V2_MODEL_TARGETS;
  process.env.SURIA_V2_MODEL_TARGETS = JSON.stringify({ [baseUrl]: '127.0.0.1' });
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true });
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const url = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: origin + url.pathname + url.search,
        headers: { ...route.request().headers(), origin, referer: origin + '/' } }) });
    });
    const { projects } = await (await request.get(origin + '/api/projects')).json();
    const project = projects.find((p: { slug: string }) => p.slug === 'persim-demo');
    const path = origin + '/api/projects/' + project.id;
    const order = await request.post(path + '/work-orders', { data: { title: '回放发布工单', goal: '为客服写发布说明，说明查询入口' } });
    expect(order.ok()).toBeTruthy();
    const { workOrder } = await order.json();
    await page.goto('/?tab=skills');
    await page.getByRole('button', { name: '跨模型工单回放' }).click();
    await page.getByLabel('回放项目').selectOption(project.id);
    await page.getByLabel('来源工单').selectOption(workOrder.id);
    await page.getByLabel(/负责人认可的验收条件/).fill('交代客服的查询入口');
    await page.getByRole('button', { name: '确认条件并冻结简报' }).click();
    await expect(page.getByText(/此项目暂无可用模型/)).toBeVisible();
    await page.getByLabel('模型与版本').fill('External A');
    await page.getByLabel('实际交付', { exact: true }).fill('从帮助中心进入。');
    await page.getByRole('button', { name: '保存外部交付' }).click();
    const external = page.locator('article').filter({ hasText: 'External A' });
    await expect(external).toContainText('生成参数由外部设置');
    await external.getByRole('button', { name: '逐项评估' }).click();
    await external.getByLabel('判断').selectOption('revise');
    await external.getByLabel('原因').fill('没有说明客服订单入口');
    await external.getByRole('button', { name: '保存人工评估' }).click();
    await expect(page.getByRole('table')).toContainText('需修正 · 没有说明客服订单入口');
    const integration = await request.post(origin + '/api/integrations', { data: { provider: 'llm', projectId: project.id, name: '回放测试',
      config: { model: 'local-replay', baseUrl, apiKey: 'fixture' } } });
    expect(integration.ok()).toBeTruthy();
    await page.reload();
    await page.getByRole('button', { name: '跨模型工单回放' }).click();
    await page.getByLabel('回放项目').selectOption(project.id);
    await page.getByRole('button', { name: '运行一次' }).click();
    const local = page.locator('article').filter({ hasText: 'local-replay' });
    await expect(local).toContainText('客服可从订单详情查看版本号。');
    await expect(local).toContainText('温度 0');
    const sampleId = await page.getByLabel('已冻结样例').inputValue();
    const source = (await (await request.get(path + '/method-replays/' + sampleId)).json()).sample;
    expect(inputs).toEqual([source.input]);
    app.db.prepare("UPDATE work_orders SET goal='后续变化，不属于冻结合同' WHERE id=?").run(workOrder.id);
    // Change an effective rule without invoking a real provider or modifying an external database.
    app.db.prepare("UPDATE knowledge_rules SET content=? WHERE id='task_release_evidence'").run('逐个核对上线时的版本编号');
    await page.getByRole('button', { name: '用当前规则再评' }).click();
    await expect(page.getByRole('heading', { name: '回放发布工单 · v2' })).toBeVisible();
    await page.getByRole('button', { name: '运行一次' }).click();
    await expect(page.getByRole('table')).toContainText('v2 · local-replay');
    await expect(page.getByRole('table')).toContainText('v1 · External A');
    expect(inputs[1]).toContain('逐个核对上线时的版本编号');
    expect(inputs[1]).toContain('为客服写发布说明，说明查询入口');
    expect(inputs[1]).not.toContain('后续变化，不属于冻结合同');
  } finally {
    await app.close();
    provider.close();
    if (oldTargets === undefined) delete process.env.SURIA_V2_MODEL_TARGETS;
    else process.env.SURIA_V2_MODEL_TARGETS = oldTargets;
  }
});
