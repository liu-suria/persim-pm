import type { DatabaseSync } from 'node:sqlite';
import type { CollaborationTimings } from '@persim/shared';
import type { AgentContentScope } from '../auth/content-scope.js';
import { decisionsForOrder } from './owner-decisions.js';
import { firstDecisionProgress } from './decision-progress.js';
import { effectiveDelegation, executions } from './step-executions.js';
import type { WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

export function collaborationTimings(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access: AgentContentScope,
  canRecord: boolean,
): CollaborationTimings {
  const { tasks } = executions(db, wo, access);
  const assignments: CollaborationTimings['assignments'] = [];
  // Select the real first claim before applying per-attempt visibility.
  const firstByAssignment = new Map<string, string>();
  const key = (task: string, agent: string, at: string | null | undefined) => JSON.stringify([task, agent, at]);
  for (const row of db
    .prepare(
      "SELECT id,task_id,agent,json_extract(record,'$.assignedAt') AS at FROM work_order_step_attempts WHERE work_order_id=? ORDER BY task_id,ordinal",
    )
    .all(wo.id)) {
    if (typeof row.at !== 'string' || !row.at) continue;
    const episode = key(String(row.task_id), String(row.agent), row.at);
    if (!firstByAssignment.has(episode)) firstByAssignment.set(episode, String(row.id));
  }
  for (const task of tasks) {
    for (const attempt of [...task.attempts].reverse()) {
      if (
        attempt.assignedAt &&
        firstByAssignment.get(key(task.id, attempt.agent, attempt.assignedAt)) !== attempt.id
      )
        continue;
      assignments.push({
        task: task.name,
        agent: attempt.agent,
        assignedAt: attempt.assignedAt || null,
        claimedAt: attempt.startedAt || null,
        attemptId: attempt.id,
        source: attempt.source,
      });
    }
    if (task.assignedAgent && !task.retired) {
      const at = effectiveDelegation(db, wo.id, task.id)?.assignedAt ?? null;
      if (
        !firstByAssignment.has(key(task.id, task.assignedAgent, at)) &&
        (at || !task.attempts.some((a) => a.agent === task.assignedAgent))
      ) {
        assignments.push({
          task: task.name,
          agent: task.assignedAgent,
          assignedAt: at,
          claimedAt: null,
          attemptId: null,
          source: null,
        });
      }
    }
  }
  const names = new Map(tasks.map((t) => [t.id, t.name]));
  const consumed = firstDecisionProgress(db, wo.id, access);
  const decisions = decisionsForOrder(db, wo.id, access)
    .filter((d) => d.sourceOrderId === wo.id)
    .map((d) => ({
      id: d.id,
      taskId: d.taskId,
      task: names.get(d.taskId) ?? d.taskId,
      question: d.question,
      askedAt: d.askedAt,
      askedBy: d.askedBy,
      answer: d.answer,
      answeredAt: d.answeredAt,
      answeredBy: d.answeredBy,
      answerSource: d.answerSource,
      progress: consumed.get(d.id) ?? null,
    }));
  const capturedSince = String(
    db.prepare('SELECT started_at FROM decision_progress_tracking LIMIT 1').get()?.started_at ?? '',
  );
  return {
    assignments,
    decisions,
    capturedSince,
    canRecord: canRecord && ['open', 'in_progress', 'rework'].includes(wo.status),
  };
}
