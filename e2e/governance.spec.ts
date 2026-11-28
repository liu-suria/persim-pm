import { expect, test, type APIRequestContext } from '@playwright/test';

const SLUG = 'persim-demo';

async function projectId(request: APIRequestContext): Promise<string> {
  const projects = (await (await request.get('/api/projects')).json()).projects as Array<{ id: string; slug: string }>;
  return projects.find(p => p.slug === SLUG)!.id;
}

// v2.7.11 multi-model collaboration governance: the four PM-facing moments.
test.describe('AI governance flows', () => {
  // v2.7.15 moved risk flags off the creation dialog; they ride on the work order and show in its strip.
  test('risk flags and style samples show in the strip, which stays one quiet line', async ({ page, request }) => {
    const pid = await projectId(request);
    const res = await (
      await request.post(`/api/projects/${pid}/work-orders`, {
        data: { title: 'E2E 治理：师傅端结算金额展示', goal: '师傅端结算金额展示', riskFlags: ['financial'], styleProbeMode: true },
      })
    ).json();
    const created = (res.workOrder ?? res) as { id: string; riskFlags: string[]; styleProbeMode: boolean };
    expect(created.riskFlags).toEqual(['financial']);
    expect(created.styleProbeMode).toBe(true);

    await page.goto(`/?project=${SLUG}&tab=work-orders&wo=${created.id}`);
    const strip = page.getByTestId('governance-strip');
    await expect(strip).toContainText('深审：资损与计费计算');
    await expect(strip).toContainText('先出小样');
    const box = await strip.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(44);

    // Settings live in a popover over the canvas: opening it does not change the strip height.
    await strip.getByRole('button', { name: 'AI 协同设置' }).click();
    await expect(strip.getByText(/高风险内容/)).toBeVisible();
    await expect(strip.getByText('派给哪个模型')).toHaveCount(0);
    const after = await strip.boundingBox();
    expect(after!.height).toBe(box!.height);
  });

  test('lights up after two reworks and lets the PM pass with follow-ups', async ({ page, request }) => {
    const pid = await projectId(request);
    const created = await (
      await request.post(`/api/projects/${pid}/work-orders`, { data: { title: 'E2E 熔断协作工单', goal: '返工测试' } })
    ).json();
    const woId = (created.workOrder?.id ?? created.id) as string;
    // v2.14.x: one submit rule everywhere — start work and confirm scope before each submission.
    const step = async (data: Record<string, unknown>, url = `/api/work-orders/${woId}`, method: 'patch' | 'post' = 'patch') => {
      const res = await request[method](url, { data });
      expect(res.ok(), await res.text()).toBeTruthy();
      return res.json();
    };
    await step({ status: 'in_progress' });
    await step({ action: 'confirm_scope' }, `/api/work-orders/${woId}/stage-action`, 'post');
    for (let round = 0; round < 2; round++) {
      await step({ status: 'awaiting_review', summary: `第 ${round + 1} 轮交付` });
      const back = await step({ status: 'rework' });
      const st = (back.workOrder ?? back).status;
      if (st !== 'in_progress' && round === 0) await step({ status: 'in_progress' });
    }

    await page.goto(`/?project=${SLUG}&tab=work-orders&wo=${woId}`);
    const strip = page.getByTestId('governance-strip');
    const chip = strip.getByRole('button', { name: /已返工 2 轮/ });
    await expect(chip).toBeVisible();
    await chip.click();
    await strip.getByRole('button', { name: '带建议通过，次要问题转待办' }).click();
    await expect(page.getByText('已放行，次要问题已转成一张待办协作工单')).toBeVisible();
    await expect(strip.getByRole('button', { name: /已返工 2 轮/ })).toHaveCount(0);
  });

  test('builds a lint guard from a pasted bad example without writing regex', async ({ page }) => {
    await page.goto('/?tab=skills');
    await page.getByRole('button', { name: '工单执行规则与检查', exact: true }).click();
    await page.getByRole('button', { name: '新增检查' }).click();
    const builder = page.getByTestId('lint-guard-builder');
    await builder.getByRole('button', { name: '贴一段错误示例' }).click();
    await builder.getByLabel('错误示例').fill('暂无数据，请点击右上角按钮');
    await builder.getByLabel('试一试文本').fill('列表为空：暂无数据,请点击右上角按钮 去创建');
    await expect(builder.getByTestId('lint-guard-sample-preview').locator('mark')).toHaveText('暂无数据,请点击右上角按钮');
    await expect(builder.getByTestId('lint-guard-dry-run')).toContainText('检查了');
    await builder.getByLabel('改法提示').fill('空状态只写现状加一个主按钮');
    await builder.getByRole('button', { name: '启用这条检查' }).click();
    await expect(page.getByText(/检查已启用/)).toBeVisible();
    await expect(page.locator('main')).toContainText('不要出现「暂无数据，请点击右上角按钮」');
  });

});
