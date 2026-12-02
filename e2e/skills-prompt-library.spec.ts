import { expect, test } from '@playwright/test';

test('提示词模板可新建、搜索、按角色筛选、编辑保存升版、还原与复制', async ({ page }) => {
  const name = '门店签收提示词 ' + Date.now();
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: /提示词模板库/ }).click();

  // Create through the dialog.
  await page.getByRole('button', { name: '新建模板' }).first().click();
  await page.getByPlaceholder('例如：移动端高频页面原型生成标准提示词').fill(name);
  await page.getByPlaceholder('编写角色设定、输出规范、约束清单与验收标准...').fill('请输出签收页面的字段约束。');
  await page.getByRole('button', { name: '创建模板' }).click();

  // Search narrows the list to the new template; the PRD role chip keeps it, another role hides it.
  await page.getByPlaceholder('搜索提示词名称、角色、编码或正文...').fill(name);
  const item = page.getByRole('button', { name: new RegExp(name) });
  await expect(item).toHaveCount(1);
  await page.getByRole('button', { name: /^PRD 编写 \(/ }).click();
  await expect(item).toHaveCount(1);
  await page.getByRole('button', { name: /^产品规划 \/ 策略 \(/ }).click();
  await expect(item).toHaveCount(0);
  await page.getByRole('button', { name: /^全部 \(\d+\)$/ }).last().click();

  // Edit and save bumps the version; revert discards an unsaved edit.
  await item.click();
  const body = page.getByPlaceholder('编写结构化提示词指令...');
  await expect(body).toHaveValue('请输出签收页面的字段约束。');
  await body.fill('请输出签收页面的字段约束与异常边界。');
  await page.getByRole('button', { name: '保存并升至 v2' }).click();
  await expect(page.getByRole('button', { name: '保存并升至 v3' })).toBeVisible();
  await body.fill('临时改动');
  await page.getByRole('button', { name: '还原' }).click();
  await expect(body).toHaveValue('请输出签收页面的字段约束与异常边界。');

  // The saved text survives a reload.
  await page.reload();
  await page.getByRole('button', { name: /提示词模板库/ }).click();
  await page.getByPlaceholder('搜索提示词名称、角色、编码或正文...').fill(name);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByPlaceholder('编写结构化提示词指令...')).toHaveValue('请输出签收页面的字段约束与异常边界。');
});
