import assert from 'node:assert/strict';
import test from 'node:test';
import {
  definitionToFields, fieldsToDefinition, parseRequirementDefinition, splitLines, splitTokens,
} from '../src/pages/requirements-workspace/requirementDefinition.ts';

test('list fields split on the usual separators and keep thousands whole', () => {
  assert.deepEqual(splitTokens('门店店长、区域经理，客服;  1,000 单/日\n退款率'), ['门店店长', '区域经理', '客服', '1,000 单/日', '退款率']);
  assert.deepEqual(splitLines('1. 可提交\n- 可撤回\n\n• 可导出'), ['可提交', '可撤回', '可导出']);
});

test('form fields and the stored definition map onto each other', () => {
  const def = parseRequirementDefinition(JSON.stringify({
    background: '签收慢', goal: '一键签收', targetUsers: ['店长', '店员'], metrics: ['签收时长 -30%'],
    inScope: '签收页', outOfScope: '退货', acceptance: ['可签收', '可撤回'],
  }));
  const fields = definitionToFields(def, '门店签收', '摘要');
  assert.deepEqual(fields, {
    title: '门店签收', summary: '摘要', background: '签收慢', goal: '一键签收', targetUsersText: '店长、店员',
    metricsText: '签收时长 -30%', inScope: '签收页', outOfScope: '退货', acceptanceText: '可签收\n可撤回',
  });
  assert.deepEqual(fieldsToDefinition(fields), def);
});

test('a stored comma-separated legacy string keeps thousands whole too', () => {
  assert.deepEqual(parseRequirementDefinition(JSON.stringify({ metrics: '日单量 1,000、转化率' })).metrics, ['日单量 1,000', '转化率']);
});
