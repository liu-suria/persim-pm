import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('sets the project time zone and labels the requirement observation date', async ({ page, request }) => {
  const create = await request.post('/api/projects', { data: { name: '时区门店', slug: 'zone-' + Date.now() } });
  expect(create.ok()).toBeTruthy();
  const project = await create.json();
  const result = await request.post('/api/projects/' + project.id + '/requirements', { data: { title: '门店签收' } });
  expect(result.ok()).toBeTruthy();
  const req = await result.json();
  await page.goto('/?project=' + project.slug + '&tab=settings&section=profile');
  const zone = page.getByRole('combobox', { name: /项目时区/ });
  await zone.fill('Asia/Shanghai');
  await page.getByRole('button', { name: '保存基础档案' }).click();
  await expect.poll(async () => (await (await request.get('/api/projects/' + project.id)).json()).timeZone).toBe('Asia/Shanghai');
  await page.goto('/?project=' + project.slug + '&tab=requirements&req=' + req.id);
  await openRequirementSources(page);
  await expect(page.getByLabel('观察日期（Asia/Shanghai）')).toBeVisible();
});
