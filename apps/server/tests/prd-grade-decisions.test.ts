import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradePrdMarkdown, synthesizeIdeaBlueprint } from '@persim/shared';

test('unanswered coupon-refund template separates complete structure from missing business decisions', () => {
  const markdown = synthesizeIdeaBlueprint('优惠券退款后是否退回', {}).generatedPrdMarkdown;
  const grade = gradePrdMarkdown(markdown);
  assert.equal(grade.structureScore, 100);
  assert.equal(grade.score, 0);
  assert.equal(grade.level, 'needs_work');
  assert.ok(grade.pendingDecisions.some((d) => d.question === '待明确目标用户' && d.line));
  assert.ok(grade.pendingDecisions.some((d) => d.question.includes('继续保持已核销')));
  assert.ok(grade.pendingDecisions.some((d) => d.question.includes('触发退券')));
  assert.ok(grade.pendingDecisions.some((d) => d.question.includes('退券失败')));
});

test('coupon-refund answers clear only decisions that were filled in', () => {
  const prd = '# 优惠券退款规则\n全额退款后原券恢复可用；部分退款后优惠券保持已核销。';
  const grade = gradePrdMarkdown(prd);
  assert.equal(grade.pendingDecisions.length, 2);
  const trigger = prd + '\n订单服务在全额退款成功时触发退券。';
  assert.deepEqual(
    gradePrdMarkdown(trigger).pendingDecisions.map((d) => d.question),
    ['退券失败或超时后，如何恢复并记录结果？']
  );
  assert.deepEqual(
    gradePrdMarkdown(trigger + '\n退券失败后系统重试三次，仍失败则进入人工补偿队列。').pendingDecisions,
    []
  );
  assert.deepEqual(gradePrdMarkdown('# 优惠券退款\n退款后优惠券保持已核销，不退回。').pendingDecisions, []);
});

test('general pending items include source lines and exclude source code examples and named workflow states', () => {
  const text =
    '# 预约\n当前状态为待确认报价。\n## 待确认问题\n- 预约时间可否跨天？\n## 字段\n| 承诺时长 | 待定 |\n~~~\nTODO: mock\n~~~';
  assert.deepEqual(
    gradePrdMarkdown(text).pendingDecisions.map((d) => d.line),
    [4, 6]
  );
  assert.deepEqual(
    gradePrdMarkdown('# 模板\n## 空态与加载态\n```\n报错时要重试\n```').checks.filter((c) => c.passed),
    []
  );
});

test('question-only sections provide no affirmative PRD evidence', () => {
  const topics = ['目标与衡量指标', '主流程与步骤', '不在范围', '角色权限', '空态与加载态', '异常重试', '并发边界', '字段口径', '验收标准'];
  const grade = gradePrdMarkdown(topics.map(t => '## ' + t + '\n' + t + '如何定义？').join('\n'));
  assert.equal(grade.passedCount, 0);
  assert.equal(grade.pendingDecisions.length, topics.length);
});
