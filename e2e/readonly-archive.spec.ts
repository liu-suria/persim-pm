import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('项目设置下载模板骨架，归档后仍可查看及显式恢复', async ({ page, request }) => {
  const slug = 'archive-' + Date.now();
  const r = await request.post('/api/projects', { data: { name: '归档和模板验证', slug } });
  expect(r.status()).toBe(201);
  const body = await r.json(),
    id = body.project?.id ?? body.id;
  const req = await request.post('/api/projects/' + id + '/requirements', { data: { title: '业务数据不进模板' } });
  expect(req.status()).toBe(201);
  await page.goto('/?project=' + slug + '&tab=settings');
  const portable = page.getByRole('region', { name: '项目便携包' });
  await portable.getByRole('button', { name: '预览模板骨架' }).click();
  const waiting = page.waitForEvent('download');
  await portable.getByRole('button', { name: '下载模板骨架' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe(slug + '-template.persim.json');
  const pkg = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(pkg.requirements).toEqual([]);
  expect(pkg.manifest.excluded).toContainEqual({ label: '需求', count: 1 });
  await page.getByRole('button', { name: '归档项目', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '归档项目', exact: true }).click();
  await expect(page.getByText('此项目已只读归档。需要编辑时，请负责人到项目设置解除归档。')).toBeVisible();
  await page.reload();
  await expect(page.getByText('此项目已只读归档。需要编辑时，请负责人到项目设置解除归档。')).toBeVisible();
  await page.getByRole('button', { name: '恢复项目', exact: true }).click();
  await expect(page.getByRole('button', { name: '归档项目', exact: true })).toBeVisible();
  await expect(page.getByText('此项目已只读归档。需要编辑时，请负责人到项目设置解除归档。')).toHaveCount(0);
});
