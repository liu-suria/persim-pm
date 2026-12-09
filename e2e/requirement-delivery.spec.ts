import { expect, test } from '@playwright/test';
import { openRequirementSources } from './support/sections';

test('a manager can read pilot evidence and download release A while release B stays active', async ({ page, request }) => {
  const post = async (url: string, data: Record<string, unknown>) => {
    const response = await request.post(url, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const project = await post('/api/projects', { name:'门店交付', slug:'pilot-' + Date.now() });
  const base = '/api/projects/' + project.id;
  const req = await post(base + '/requirements', { title:'离线签收' });
  const draft = '/api/drafts/requirement_prd/' + req.id;
  const revision = (await (await request.get(draft)).json()).revision;
  expect((await request.put(draft, {data:{content:'交付试点说明', expectedRevision:revision}})).ok()).toBeTruthy();
  await post(draft + '/confirm', {});
  const criteria = base + '/requirements/' + req.id + '/acceptance-items';
  const item = await post(criteria, {title:'A 版验收条件'});
  await post(base + '/snapshots', {versionLabel:'评审 A',activate:true});
  expect((await request.patch(criteria + '/' + item.id, {data:{title:'B 版验收条件'}})).ok()).toBeTruthy();
  await post(base + '/snapshots', {versionLabel:'评审 B',activate:true});
  const version = (await post(base + '/versions', {code:'V1',title:'门店试点',requirementIds:[req.id]})).version;
  await post(base + '/versions/' + version.id + '/rollouts', {requestId:'pilot',coverage:'第一家门店',
    releasedAt:'2022-03-02T00:00:00.000Z',evidence:'门店签收回单',requirementIds:[req.id]});
  await page.goto('/?project=' + project.id + '&tab=requirements&req=' + req.id);
  await openRequirementSources(page);
  const facts = page.getByRole('region', {name:'需求的计划、评审与投放'});
  for (const value of ['门店试点','评审 B','定稿 PRD','第一家门店','门店签收回单']) await expect(facts).toContainText(value);
  await page.goto('/?project=' + project.id + '&tab=snapshots-share');
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('link', {name:'下载 评审 A 的规格包'}).click();
  const stream = await (await downloadReady).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const html = Buffer.concat(chunks).toString();
  expect(html).toContain('A 版验收条件');
  expect(html).not.toContain('B 版验收条件');
  expect((await (await request.get(base + '/review-data?lite=1')).json()).activeSnapshot.versionLabel).toBe('评审 B');
});
