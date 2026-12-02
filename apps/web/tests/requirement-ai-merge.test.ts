import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeAiProposal } from '../src/pages/requirements-workspace/requirement-ai-merge.ts';
import type { RequirementFormFields } from '../src/pages/requirements-workspace/requirementDefinition.ts';

const fields = (over: Partial<RequirementFormFields> = {}): RequirementFormFields => ({
  title: '', summary: '', background: '', goal: '', targetUsersText: '', metricsText: '', inScope: '', outOfScope: '', acceptanceText: '', ...over,
});

test('fill empty keeps written fields and the title; polish all rewrites both', () => {
  const sent = fields({ title: '对账', goal: '人工目标' });
  const proposal = { title: 'AI 标题', goal: 'AI 目标', background: 'AI 背景' };
  const fill = mergeAiProposal('fill_empty', sent, sent, proposal, new Map());
  assert.deepEqual(fill.updates, { background: 'AI 背景' });
  const polish = mergeAiProposal('polish_all', sent, sent, proposal, new Map());
  assert.deepEqual(polish.updates, { title: 'AI 标题', goal: 'AI 目标', background: 'AI 背景' });
  assert.equal(polish.applied.get('goal')?.before, '人工目标');
});

test('a field typed while AI ran, blank proposals and unchanged text are left alone', () => {
  const sent = fields();
  const live = fields({ summary: '运行中手写' });
  const merged = mergeAiProposal('polish_all', sent, live, { summary: 'AI 摘要', goal: '  ', background: '' }, new Map());
  assert.deepEqual(merged.updates, {});
  assert.deepEqual(merged.changed, []);
});

test('undo returns to the value before AI first ran, unless the user edited after an earlier run', () => {
  const first = mergeAiProposal('polish_all', fields({ goal: '原始' }), fields({ goal: '原始' }), { goal: 'AI 一' }, new Map());
  const second = mergeAiProposal('polish_all', fields({ goal: 'AI 一' }), fields({ goal: 'AI 一' }), { goal: 'AI 二' }, first.applied);
  assert.equal(second.applied.get('goal')?.before, '原始');
  const edited = mergeAiProposal('polish_all', fields({ goal: '人工改过' }), fields({ goal: '人工改过' }), { goal: 'AI 三' }, second.applied);
  assert.equal(edited.applied.get('goal')?.before, '人工改过');
});
