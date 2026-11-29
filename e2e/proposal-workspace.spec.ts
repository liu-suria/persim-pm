import { test, expect, type Locator } from '@playwright/test';

test('负责人在确认范围中邀请独立竞稿，按来源签发并返回同一需求', async ({ page, request }) => {
  const demo = (await (await request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo',
  );
  const post = async (url: string, data: Record<string, unknown>) => {
    const r = await request.post(url, { data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const base = '/api/projects/' + demo.id;
  const req = await post(base + '/requirements', { title: '独立确认签收流程 ' + Date.now() });
  const order = (await post(base + '/work-orders', { goal: '制作门店签收流程页面', requirementId: req.id })).workOrder;
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + order.id);
  await page.getByRole('button', { name: '确认范围并进入制作', exact: true }).first().click();
  await page.getByRole('dialog', { name: '确认本单交付范围' }).getByRole('button', { name: '多人独立竞稿' }).click();
  const dialog = page.getByRole('dialog', { name: '需求确认竞稿' });
  await dialog.getByLabel('共同问题').fill('签收凭证什么时候必填？');
  async function invite(n: number, name: string, angle: string) {
    const box = dialog.getByRole('group', { name: '独立受邀人 ' + n });
    await box.getByLabel('受邀人名称').fill(name);
    await box.getByLabel('分析角度').fill(angle);
  }
  await invite(1, '门店观察员', '现场流程');
  await invite(2, '异常复核员', '异常边界');
  await dialog.getByRole('button', { name: '发起独立竞稿' }).click();
  const byName = (name: string) =>
    dialog.locator('section').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) });
  const first = byName('门店观察员'),
    second = byName('异常复核员');
  async function draft(card: Locator, model: string, condition: string, proposal: string, messageId: string) {
    await card.getByRole('button', { name: /复制.*独立简报/ }).click();
    const copied = dialog.getByRole('textbox', { name: '完整独立简报' });
    await expect(copied).toHaveValue(new RegExp(model));
    const text = await copied.inputValue(),
      marker = '需求竞稿回执\n';
    const receipt = JSON.parse(text.slice(text.lastIndexOf(marker) + marker.length));
    receipt.messageId = messageId;
    receipt.draft = {
      model,
      points: [
        { topic: '签收凭证', condition, proposal, basis: '门店访谈记录', assumption: false, acceptance: '在现场样本复核' },
      ],
    };
    await card.getByRole('button', { name: '粘贴此人的离线回执' }).click();
    await card.getByLabel('离线竞稿回执').fill(JSON.stringify(receipt));
    await card.getByRole('button', { name: '登记回执' }).click();
    await expect(card).toContainText('第 ' + (receipt.expectedRevision + 1) + ' 版');
    return text;
  }
  const original = await draft(first, '门店观察员', '交接签收', '凭证必填', 'first-message');
  expect(original).toContain('get_proposal_invitation');
  await dialog.getByRole('button', { name: '向全员同步澄清' }).click();
  await dialog.getByLabel('共同澄清的问题').fill('夜班也要当场签收吗？');
  await dialog.getByLabel('负责人答复原文').fill('夜班交接也要留底');
  await dialog.getByRole('button', { name: '确认同步给本轮所有人' }).click();
  await expect(dialog).toContainText('夜班交接也要留底');
  const revised = await draft(first, '门店观察员', '交接签收', '夜班交接也保存凭证', 'revision-message');
  expect(revised).toContain('凭证必填');
  const independent = await draft(second, '异常复核员', '网络断开', '离线时保留纸质凭证', 'second-message');
  expect(independent).toContain('夜班交接也要留底');
  expect(independent).not.toContain('夜班交接也保存凭证');
  await dialog.getByRole('button', { name: '差异对照与签发' }).click();
  const review = dialog.getByRole('region', { name: '差异对照与签发' });
  await expect(review.getByRole('group', { name: '核对条目 1' })).toBeVisible();
  const rows = review.getByRole('group', { name: /核对条目/ });
  for (let i = 0; i < (await rows.count()); i++) {
    await rows.nth(i).getByLabel('处理决定').selectOption('adopt');
    await rows.nth(i).getByLabel('写入范围字段').selectOption('acceptance');
    await rows.nth(i).getByLabel('处理理由').fill('来源与本轮样本一致');
  }
  await review.getByRole('button', { name: '保存逐项处理' }).click();
  await expect(dialog.getByRole('status')).toContainText('已保存');
  await review.getByLabel('负责人签发确认').fill('确认将两项验收条件写入本需求');
  await review.getByRole('button', { name: '签发并返回需求' }).click();
  await expect(page).toHaveURL(new RegExp('req=' + req.id));
});
