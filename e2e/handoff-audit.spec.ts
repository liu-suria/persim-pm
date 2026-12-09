import { test, expect } from '@playwright/test';
import { openWorkOrderProcess } from './support/sections';
import { readFile } from 'node:fs/promises';

test('交接人下载核对过的清单，并从协作单查看该对象的审计', async ({ page, request }) => {
  const { projects } = await (await request.get('/api/projects')).json();
  const project = projects.find((p: { slug: string }) => p.slug === 'persim-demo');
  const created = await request.post('/api/projects/' + project.id + '/work-orders', {
    data: { goal: '复核项目交接详情' },
  });
  expect(created.ok()).toBeTruthy();
  const { workOrder } = await created.json();
  await page.goto('/?project=persim-demo&tab=settings');
  const section = page.getByRole('region', { name: '项目便携包' });
  await section.getByRole('button', { name: '查看导出清单' }).click();
  await expect(section.getByRole('heading', { name: '未纳入' })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await section.getByRole('button', { name: '下载此便携包' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('persim-demo.persim.json');
  const bundle = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(bundle.manifest.included.find((x: { label: string }) => x.label === '需求').count).toBe(
    bundle.requirements.length,
  );
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + workOrder.id);
  await openWorkOrderProcess(page);
  const search = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/audit-logs');
  await page.getByRole('button', { name: '查看对象审计' }).click();
  const url = new URL((await search).url());
  expect(url.searchParams.get('entityId')).toBe(workOrder.id);
  expect(url.searchParams.get('projectId')).toBe(project.id);
  expect(url.searchParams.get('entityType')).toBe('work_order');
  const dialog = page.getByRole('dialog', { name: '对象审计' });
  await expect(dialog.getByText(workOrder.id, { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
