import { test, expect, type Locator } from '@playwright/test';

test('负责人在确认范围中邀请独立竞稿，按来源签发并返回同一需求', async ({ page, request }) => {
  const reconciliationWarnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('same key')) reconciliationWarnings.push(message.text());
  });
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
    await expect(copied).toHaveValue(new RegExp('"expectedRevision": ' + (messageId === 'revision-message' ? 1 : 0)));
    const text = await copied.inputValue(),
      marker = '需求竞稿回执\n';
    const receipt = JSON.parse(text.slice(text.lastIndexOf(marker) + marker.length));
    receipt.messageId = order.id + '-' + messageId;
    receipt.draft = {
      model,
      points: [
        {
          topic: '签收凭证',
          condition,
          proposal,
          basis: '门店访谈记录',
          assumption: false,
          acceptance: '在现场样本复核',
        },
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
  expect(reconciliationWarnings).toEqual([]);
});

test('改题保留原轮，负责人说明原因后可回到常规范围确认', async ({ page, request }) => {
  const project = (await (await request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo',
  );
  const base = '/api/projects/' + project.id;
  const req = await (await request.post(base + '/requirements', { data: { title: '竞稿退出 ' + Date.now() } })).json();
  const { workOrder } = await (
    await request.post(base + '/work-orders', { data: { goal: '制作收银终端页面', requirementId: req.id } })
  ).json();
  const path = '/api/work-orders/' + workOrder.id + '/proposals';
  const opened = await request.post(path, {
    data: { action: 'open', question: '如何签收？', invites: [{ name: '门店', angle: '收银' }] },
  });
  expect(opened.ok(), await opened.text()).toBeTruthy();
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + workOrder.id);
  await page.getByRole('button', { name: '确认范围并进入制作', exact: true }).first().click();
  const scope = page.getByRole('dialog', { name: '确认本单交付范围' });
  await scope.getByRole('button', { name: '多人独立竞稿' }).click();
  const dialog = page.getByRole('dialog', { name: '需求确认竞稿' });
  await dialog.getByRole('button', { name: '改题另开一轮' }).click();
  await expect(dialog.getByLabel('受邀人名称')).toHaveValue('门店');
  await dialog.getByLabel('共同问题').fill('如何在月底签收？');
  await dialog.getByRole('button', { name: '发起独立竞稿' }).click();
  await expect(dialog.getByLabel('竞稿轮次').locator('option')).toHaveCount(2);
  await dialog.getByRole('button', { name: '结束竞稿，返回常规确认' }).click();
  const end = dialog.getByRole('button', { name: '确认结束本轮' });
  await expect(end).toBeDisabled();
  await dialog.getByLabel('结束原因').fill('该门店已有签收规范，可由负责人直接确认');
  await end.click();
  await expect(scope).toBeVisible();
  await scope.getByLabel('验收条件').fill('月底签收保留门店凭据');
  await scope.getByRole('button', { name: '确认并开始执行' }).click();
  await expect(scope).toHaveCount(0);
  const { rounds } = await (await request.get(path)).json();
  expect(rounds).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: 'closed', closeReason: '该门店已有签收规范，可由负责人直接确认' }),
      expect.objectContaining({ status: 'superseded', question: '如何签收？' }),
    ]),
  );
});

test('只有目标的协作单在常规确认后仍可处理已发起的竞稿并回到本单', async ({ page, request }) => {
  const project = (await (await request.get('/api/projects')).json()).projects.find(
    (p: { slug: string }) => p.slug === 'persim-demo',
  );
  const post = async (url: string, data: Record<string, unknown>) => {
    const response = await request.post(url, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const { workOrder } = await post('/api/projects/' + project.id + '/work-orders', { goal: '制作独立签收页面' });
  const path = '/api/work-orders/' + workOrder.id + '/proposals';
  await page.goto('/?project=persim-demo&tab=work-orders&wo=' + workOrder.id);
  await page.getByRole('button', { name: '确认范围并进入制作', exact: true }).first().click();
  const scope = page.getByRole('dialog', { name: '确认本单交付范围' });
  await expect(scope.getByRole('button', { name: '多人独立竞稿' })).toBeVisible();
  await scope.getByLabel('验收条件').fill('签收成功后留底');
  await scope.getByRole('button', { name: '确认并开始执行' }).click();
  await expect(scope).toHaveCount(0);
  const { roundId, invitations } = await post(path, {
    action: 'open',
    question: '交班时如何签收',
    invites: [{ name: '门店经理', angle: '现场交接' }],
  });
  await post(path, {
    action: 'submit',
    roundId,
    inviteId: invitations[0].inviteId,
    expectedRevision: 0,
    messageId: workOrder.id + '-raw',
    draft: {
      model: '门店经理',
      points: [
        {
          topic: '交班',
          condition: '存在夜班',
          proposal: '签收盖章',
          basis: '交班记录',
          acceptance: '检查留底',
          assumption: false,
        },
      ],
    },
  });
  // The record entry moved into the header's 更多 menu.
  await page.getByTitle('更多操作').click();
  await page.getByRole('button', { name: '需求确认竞稿记录' }).click();
  const dialog = page.getByRole('dialog', { name: '需求确认竞稿' });
  await dialog.getByRole('button', { name: '差异对照与签发' }).click();
  await dialog.getByLabel('处理决定').selectOption('adopt');
  await dialog.getByLabel('处理理由').fill('交班记录可核查');
  await dialog.getByRole('button', { name: '保存逐项处理' }).click();
  await expect(dialog.getByRole('status')).toContainText('已保存');
  await dialog.getByLabel('负责人签发确认').fill('将盖章条件补入本协作单');
  await dialog.getByRole('button', { name: '签发并返回协作单' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp('wo=' + workOrder.id));
  expect((await (await request.get(path)).json()).rounds[0].status).toBe('signed');
});
