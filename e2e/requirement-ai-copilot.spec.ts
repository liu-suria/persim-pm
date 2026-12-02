import { expect, test } from '@playwright/test';

const definition = (over: Record<string, unknown> = {}) => ({
  ok: true, model: 'fixture', mode: 'fill_empty', hasPrdContext: false, missingQuestions: ['对账周期按自然月还是结算周期？'],
  definition: {
    suggestedTitle: '', summary: 'AI 摘要', background: 'AI 背景', goal: 'AI 目标', targetUsers: ['平台财务'],
    metrics: ['对账耗时 ≤ 1 天'], inScope: 'AI 范围', outOfScope: 'AI 排除', acceptance: ['可线上确认'], ...over,
  },
});

test('需求 AI 助手只补空白、不覆盖运行中的人工输入，并可整体还原', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=requirements');
  await page.getByRole('button', { name: '新建需求', exact: true }).click();
  const title = page.getByPlaceholder(/输入清晰、具体的需求名称/);
  const goal = page.getByPlaceholder('明确本期要达成的业务流程或核心成果...');
  const background = page.getByPlaceholder('描述当前痛点、业务触发场景或现状瓶颈...');
  const summary = page.getByPlaceholder('简要概括核心用户价值与业务范围...');
  await title.fill('服务商月度对账');
  await goal.fill('人工写的目标');

  // Fill empty only: the typed goal stays, empty fields are filled; a field typed while AI runs wins.
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  let calls = 0;
  await page.route('**/requirements/polish-definition', async route => {
    calls += 1;
    if (calls === 1) {
      await gate;
      return route.fulfill({ json: definition() });
    }
    return route.fulfill({ json: definition({ goal: 'AI 重写目标', background: 'AI 重写背景' }) });
  });
  await page.getByRole('button', { name: /仅补全空白/ }).click();
  await expect.poll(() => calls).toBe(1);
  await summary.fill('人工在 AI 运行时写的摘要');
  release();
  await expect(background).toHaveValue('AI 背景');
  await expect(goal).toHaveValue('人工写的目标');
  await expect(summary).toHaveValue('人工在 AI 运行时写的摘要');
  await expect(page.getByText('对账周期按自然月还是结算周期？')).toBeVisible();

  // Polish everything, then undo all AI changes back to what was there before the first run.
  await page.getByRole('button', { name: /全面梳理润色/ }).click();
  await expect(goal).toHaveValue('AI 重写目标');
  await expect(background).toHaveValue('AI 重写背景');
  await page.getByRole('button', { name: /全部还原/ }).click();
  await expect(goal).toHaveValue('人工写的目标');
  await expect(background).toHaveValue('');
  await expect(summary).toHaveValue('人工在 AI 运行时写的摘要');
});

test('需求 AI 助手逐项撤销：只还原仍是 AI 写入的字段，之后手改的保留；空表单先提示补充想法', async ({ page }) => {
  await page.goto('/?project=persim-demo&tab=requirements');
  await page.getByRole('button', { name: '新建需求', exact: true }).click();
  await page.getByRole('button', { name: /仅补全空白/ }).click();
  await expect(page.getByText('请先输入需求标题或几句想法，再点击内置 AI 完善')).toBeVisible();

  await page.getByPlaceholder(/输入清晰、具体的需求名称/).fill('服务商月度对账');
  await page.route('**/requirements/polish-definition', route => route.fulfill({ json: definition() }));
  await page.getByRole('button', { name: /仅补全空白/ }).click();
  const background = page.getByPlaceholder('描述当前痛点、业务触发场景或现状瓶颈...');
  const goal = page.getByPlaceholder('明确本期要达成的业务流程或核心成果...');
  await expect(background).toHaveValue('AI 背景');
  await expect(page.getByText(/AI 已更新 \d+ 项/)).toBeVisible();
  const before = Number((await page.getByText(/AI 已更新 \d+ 项/).textContent())!.match(/\d+/)![0]);

  // Undo one field: it returns to empty and the count drops by one.
  const undoButtons = page.getByRole('button', { name: '撤销', exact: true });
  await expect(undoButtons).toHaveCount(before);
  await goal.fill('人工改过的目标');
  await undoButtons.first().click();
  await expect(page.getByText(`AI 已更新 ${before - 1} 项`)).toBeVisible();

  // Undo all: fields AI still holds go back; the goal edited by hand afterwards stays.
  await page.getByRole('button', { name: /全部还原/ }).click();
  await expect(background).toHaveValue('');
  await expect(goal).toHaveValue('人工改过的目标');
});

test('切到另一条需求后一键补全，不会带上上一条需求里已放弃的补充想法', async ({ page, request }) => {
  const project = await request.post('/api/projects', { data: { name: 'AI 想法隔离', slug: 'ai-idea-' + Date.now() } });
  const pid = (await project.json()).id;
  const create = async (title: string) => (await (await request.post('/api/projects/' + pid + '/requirements', { data: { title } })).json()).id as string;
  const a = await create('需求甲 对账');
  await create('需求乙 结算');

  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/requirements/polish-definition', route => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: definition() });
  });
  await page.goto('/?project=' + pid + '&tab=requirements&req=' + a);
  await page.getByRole('button', { name: '编辑需求定义' }).click();
  const idea = page.getByPlaceholder(/把缺失的范围边界和验收标准补全/);
  await idea.fill('只属于需求甲的想法');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '放弃修改' }).click();
  await expect(idea).toHaveCount(0);

  await page.getByText('需求乙 结算').first().click();
  await page.getByRole('button', { name: /内置 AI 一键补全定义/ }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0].idea).toBeUndefined();
  await expect(page.getByPlaceholder(/把缺失的范围边界和验收标准补全/)).toHaveValue('');
});
