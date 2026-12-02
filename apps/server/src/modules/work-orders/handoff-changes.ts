import type { DatabaseSync } from 'node:sqlite';
import type { WorkOrderExecutionView } from '@persim/shared';
import type { AgentContentScope } from '../auth/content-scope.js';
import { handoffBasis } from './brief/brief-versions.js';
import { untrustedMaterial } from '../../utils/untrusted-material.js';
import { handoffEvidenceGaps } from './criterion-review.js';
import { decisionsForOrder } from './owner-decisions.js';
import type { WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

type Step = WorkOrderExecutionView['tasks'][number];

/** A current supplement to the signed text. Follow actual handoffs, never an unrelated re-run. */
export function handoffChanges(
  db: DatabaseSync,
  order: WorkOrderRow,
  access: AgentContentScope,
  step: Step,
  current: WorkOrderExecutionView['currentVersion'],
) {
  const head = step.attempts[0];
  if (!head) return '';
  const latest = db
    .prepare(
      'SELECT id FROM work_order_step_attempts WHERE work_order_id=? AND task_id=? ORDER BY ordinal DESC LIMIT 1',
    )
    .get(order.id, step.id);
  if (head.id !== latest?.id) return '';
  const chain = [head];
  for (const attempt of step.attempts.slice(1)) {
    if (chain.at(-1)!.predecessorId !== attempt.id || attempt.state !== 'handed_off') break;
    chain.push(attempt);
  }
  const original = chain.at(-1)!;
  const before = original.version && handoffBasis(db, order.id, original.version.id, access);
  const after = current && handoffBasis(db, order.id, current.id, access);
  const decisions = decisionsForOrder(db, order.id, access).filter((d) => {
    if (!d.answeredAt) return false;
    if (before) return !before.decisions.includes(d.id);
    const link = db
      .prepare('SELECT linked_at FROM work_order_decision_links WHERE work_order_id=? AND decision_id=?')
      .get(order.id, d.id);
    return d.answeredAt >= original.startedAt || String(link?.linked_at ?? '') >= original.startedAt;
  });
  const lines = [
    '## 本步骤接手变化（实时）',
    step.name + '（' + step.id + '） · 从执行 ' + original.id + ' 起',
    '当前委派 · ' + untrustedMaterial(step.assignedAgent || '未指定'),
  ];
  const section = (title: string, entries: string[]) => {
    if (entries.length) lines.push(title, ...entries.map(untrustedMaterial));
  };
  const values = before?.criteria ?? original.criteria.slice(1);
  if (after) {
    lines.push(
      '签发依据 · ' +
        (original.version ? 'v' + original.version.number : '认领时尚未签发') +
        ' → v' +
        current!.number,
    );
    section(
      '新增验收条件',
      after.criteria.filter((c) => !values.includes(c)),
    );
    section(
      '移除验收条件',
      values.filter((c) => !after.criteria.includes(c)),
    );
  }
  section(
    '新增负责人决定',
    decisions.map((d) => [d.sourceTitle + ' · ' + d.id, d.question, d.answer, d.answeredBy + ' · ' + d.answeredAt].join('\n')),
  );
  section('仍需补齐或更正的逐项证据', handoffEvidenceGaps(db, order, access, after?.criteria ?? []));
  section(
    '执行人留下的交接记录',
    chain
      .filter((a) => a.state === 'handed_off')
      .reverse()
      .map((a) => [a.agent + ' → ' + a.handedTo, a.summary, a.evidence].join('\n')),
  );
  section('本次执行记录', [
    head.id,
    ...[
      head.state !== 'handed_off' && head.summary,
      head.state !== 'handed_off' && head.evidence,
      head.condition,
      head.reasoning,
      ...(head.writes ?? []).map((w) => [w.tool, w.artifact, w.revision].join(' · ')),
    ].filter((value): value is string => !!value),
  ]);
  return lines.join('\n');
}
