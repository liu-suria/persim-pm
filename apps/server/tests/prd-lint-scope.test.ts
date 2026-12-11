import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintPrdMarkdownDraft } from '../src/modules/drafts/lint.js';

describe('lintPrdMarkdownDraft scope boundary warning', () => {
  const baseBody = (extra: string) =>
    [
      '# 背景与目标',
      '用于验证 PRD 范围界定检查。',
      '# 交互与规则',
      '用户点击保存按钮后提交表单并校验字段。',
      '# 验收标准',
      '1. 保存后数据正确入库。',
      extra
    ].join('\n\n');

  it('does not warn on short PRDs (<= 600 chars) without scope section', () => {
    const shortPrd = baseBody('简短需求说明。');
    assert.ok(shortPrd.trim().length <= 600);
    const result = lintPrdMarkdownDraft(shortPrd);
    assert.equal(result.passed, true);
    assert.equal(
      result.issues.some(i => i.code === 'PRD_MISSING_SCOPE_BOUNDARY'),
      false
    );
  });

  it('emits a non-blocking warning on long PRDs (> 600 chars) missing scope / out-of-scope', () => {
    const longPrd = baseBody('补充详细业务流程与字段说明。'.repeat(50));
    assert.ok(longPrd.trim().length > 600);
    const result = lintPrdMarkdownDraft(longPrd);
    assert.equal(result.passed, true);
    assert.equal(result.errorCount, 0);
    const issue = result.issues.find(i => i.code === 'PRD_MISSING_SCOPE_BOUNDARY');
    assert.ok(issue, 'expected PRD_MISSING_SCOPE_BOUNDARY warning');
    assert.equal(issue.severity, 'warning');
  });

  it('does not warn when long PRD explicitly mentions scope / out-of-scope keywords', () => {
    for (const marker of ['本期范围', '不做', '不涉及', '范围外', 'Out of Scope', '非本期']) {
      const longPrd = baseBody(`${'补充详细业务流程与字段说明。'.repeat(50)}\n\n## ${marker}\n明确排除第三方结算改造。`);
      assert.ok(longPrd.trim().length > 600);
      const result = lintPrdMarkdownDraft(longPrd);
      assert.equal(result.passed, true);
      assert.equal(
        result.issues.some(i => i.code === 'PRD_MISSING_SCOPE_BOUNDARY'),
        false,
        `expected no PRD_MISSING_SCOPE_BOUNDARY warning for marker: ${marker}`
      );
    }
  });
});
