import { expect, test } from '@playwright/test';

test('outbox recovers from an initial read error and reports an unsuccessful redelivery', async ({ page }) => {
  let reads = 0;
  let retries = 0;
  await page.route('**/api/system/webhooks/deliveries?limit=20', async route => {
    if (++reads === 1) {
      return route.fulfill({ status: 503, json: { error: '投递日志服务暂时不可用' } });
    }
    return route.fulfill({ json: { deliveries: [{
      id: 'test-delivery', webhookName: '巡检通知', event: 'digest.project_health', status: 'failed',
      canRetry: true, attempts: 2 + retries, maxAttempts: 3, lastStatusCode: 503,
      lastError: retries ? '重发返回 HTTP 503' : '首次投递超时', createdAt: '2026-11-30T00:00:00Z'
    }] } });
  });
  await page.route('**/api/system/webhooks/deliveries/test-delivery/retry', async route => {
    expect(route.request().method()).toBe('POST');
    retries++;
    return route.fulfill({ json: { ok: true, delivery: { status: 'failed' } } });
  });

  await page.goto('/?tab=system', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /查看 Outbox 投递日志/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: '投递日志服务暂时不可用' })).toBeVisible();
  await expect(page.getByText('暂无持久化投递记录')).toHaveCount(0);
  await page.getByRole('button', { name: '刷新日志' }).click();
  await expect(page.getByText('首次投递超时')).toBeVisible();
  await expect(page.getByText('投递日志服务暂时不可用')).toHaveCount(0);
  await page.getByRole('button', { name: '立即重发' }).click();
  await expect(page.getByText('重发失败，请查看投递日志')).toBeVisible();
  await expect(page.getByText('重发返回 HTTP 503')).toBeVisible();
  await expect(page.getByText('失败 (3/3)')).toBeVisible();
  expect(retries).toBe(1);
  expect(reads).toBe(3);
});
