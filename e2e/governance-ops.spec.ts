import { expect, test } from '@playwright/test';

test('a failed budget read cannot overwrite saved settings and running a digest preserves edits', async ({ page }) => {
  let failBudget = true;
  let budgetWrites = 0;
  const config = { monthlyBudgetUsd: 830, warnThresholdPct: 71, autoDegradeModelId: 'economy' };
  await page.route('**/api/system/ai-budget', async route => {
    if (route.request().method() === 'PUT') budgetWrites++;
    await route.fulfill(failBudget ? { status: 503, json: { error: '预算暂时不可读' } } : {
      json: { config, spend: { estimatedMonthlyUsd: 0, usedPct: 0, status: 'ok', byModel: [] } }
    });
  });
  await page.route('**/api/system/digest-config', route => route.fulfill({
    json: { enabled: true, frequency: 'weekly', staleDays: 14, dispatchWebhooks: false, lastRunAt: null }
  }));
  await page.route('**/api/system/digest/run', route => route.fulfill({
    json: { generatedAt: '2026-11-30T12:00:00.000Z', markdown: '测试巡检报告', webhookDispatched: false }
  }));
  await page.goto('/?tab=system');
  await expect(page.getByRole('button', { name: '重新读取预算配置' })).toBeVisible();
  await expect(page.getByRole('button', { name: '保存预算阈值' })).toBeDisabled();
  await expect(page.getByLabel('滞留工单阈值（天）')).toHaveValue('14');
  failBudget = false;
  await page.getByRole('button', { name: '重新读取预算配置' }).click();
  const amount = page.getByLabel('月预算上限（USD）');
  await expect(amount).toHaveValue('830');
  await amount.fill('456');
  await page.getByLabel('滞留工单阈值（天）').fill('28');
  await page.getByRole('button', { name: '立即生成巡检日报' }).click();
  await expect(page.getByText('测试巡检报告')).toBeVisible();
  await expect(page.getByText(/上次运行：2026-11-30 12:00/)).toBeVisible();
  await expect(amount).toHaveValue('456');
  await expect(page.getByLabel('滞留工单阈值（天）')).toHaveValue('28');
  await expect(page.getByLabel(/超预算时使用的模型/)).toHaveValue('economy');
  expect(budgetWrites).toBe(0);
});
