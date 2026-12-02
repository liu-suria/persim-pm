import assert from 'node:assert/strict';
import test from 'node:test';
import { composeSpecMarkdown, logicHeadingOf, parseSpecSections, stripDuplicateLogicHeading } from '../src/lib/page-spec-sections.ts';

test('field and edge sections survive a parse → compose → parse round trip', () => {
  const md = [
    '## 字段约束与输入规则',
    '- **手机号** | 必填 | 匹配 `^1[3-9]\\d{9}$|^0\\d{2,3}-\\d{7,8}$`',
    '- **备注** | 非必填 | 最多 200 字',
    '  超出时截断并提示',
    '## 状态与异常边界',
    '- **网络断开** | 显示重试按钮 | 保留已填内容',
    '- 空列表：展示占位插画',
    '  并引导去新建',
  ].join('\n');
  const first = parseSpecSections(md);
  assert.deepEqual(first.fieldItems.map(f => [f.field, f.required, f.rule]), [
    ['手机号', 'required', '匹配 `^1[3-9]\\d{9}$|^0\\d{2,3}-\\d{7,8}$`'],
    ['备注', 'optional', '最多 200 字 超出时截断并提示'],
  ]);
  assert.deepEqual(first.edgeItems.map(e => [e.scene, e.behavior]), [
    ['网络断开', '显示重试按钮 | 保留已填内容'],
    ['空列表', '展示占位插画 并引导去新建'],
  ]);
  const again = parseSpecSections(composeSpecMarkdown({ ...first, copyItems: first.copyItems }));
  assert.deepEqual(again.fieldItems.map(f => [f.field, f.required, f.rule]), first.fieldItems.map(f => [f.field, f.required, f.rule]));
  assert.deepEqual(again.edgeItems.map(e => [e.scene, e.behavior]), first.edgeItems.map(e => [e.scene, e.behavior]));
});

test('unbulleted colon lines in the field section stay separate items', () => {
  const parsed = parseSpecSections(['## 字段约束', '手机号：必填，11 位', '验证码：必填，6 位数字'].join('\n'));
  assert.deepEqual(parsed.fieldItems.map(f => f.field), ['手机号', '验证码']);
});

test('the author\'s logic heading survives the visual editor', () => {
  const md = '## 交互逻辑与页面说明\n签收后更新状态';
  const parsed = parseSpecSections(md);
  assert.equal(composeSpecMarkdown({ ...parsed, logicMd: stripDuplicateLogicHeading(parsed.logicMd), logicHeading: logicHeadingOf(parsed.logicMd) }), md);
  assert.equal(composeSpecMarkdown({ copyItems: [], logicMd: '无标题正文' }), '## 业务与交互规则\n无标题正文');
});
