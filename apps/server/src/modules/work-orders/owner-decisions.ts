import { CommandError } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type { OwnerDecision } from '@persim/shared';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { workOrderInScope, workOrderRequirementIds, type AgentContentScope } from '../auth/content-scope.js';
import { ensureWorkOrderPipeline, foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { transitionError } from '../work-order-model/status-machine.js';
import { REVIEWABLE_WORK_ORDER_STATUSES } from '@persim/shared';
import { untrustedMaterial } from '../../utils/untrusted-material.js';

interface Visibility {
  requirements: string[] | null;
  prd: boolean;
}
interface Stored extends Omit<OwnerDecision, 'options' | 'blocking' | 'scopeQuestion' | 'proposals'> {
  options_json: string;
  blocking: number;
  scope_question: number;
  visibility_json: string;
}
const projection = `d.id,d.source_order_id AS sourceOrderId,d.source_title AS sourceTitle,d.task_id AS taskId,d.blocking,
  d.scope_question,d.answer_source AS answerSource,d.credential_tag AS credentialTag,d.question,d.options_json,d.recommendation,d.asked_by AS askedBy,d.asked_at AS askedAt,d.answer,d.answered_by AS answeredBy,
  d.answered_at AS answeredAt,d.visibility_json`;
export function decisionOrder(db: DatabaseSync, id: string) {
  const row = db.prepare('SELECT * FROM work_orders WHERE id=?').get(id) as unknown as WorkOrderRow | undefined;
  if (!row) throw new CommandError('找不到工单', 404);
  return row;
}
export function textValue(input: unknown, limit: number, required = false) {
  if (input != null && typeof input !== 'string') throw new CommandError('请填写文字', 400);
  const text = String(input ?? '').trim();
  if ((required && !text) || text.length > limit) throw new CommandError('必填内容缺失或超出长度限制', 400);
  return text;
}
export function strings(input: unknown, max: number, limit: number) {
  if (!Array.isArray(input) || input.length > max) throw new CommandError('列表格式或数量无效', 400);
  return [...new Set(input.map((v) => textValue(v, limit, true)))];
}
export function activeOrder(wo: WorkOrderRow) {
  if (transitionError(wo.status, 'progress') || REVIEWABLE_WORK_ORDER_STATUSES.has(wo.status))
    throw new CommandError('工单当前不可更改，请先退回或重开');
}
function snapshot(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope, previous?: Visibility): Visibility {
  const refs = workOrderRequirementIds(db, wo);
  return {
    requirements:
      refs && previous?.requirements !== null ? [...new Set([...refs, ...(previous?.requirements ?? [])])] : null,
    prd: access.canViewPrd !== false || previous?.prd === true
  };
}
function visible(db: DatabaseSync, row: Stored, access: AgentContentScope) {
  const v = JSON.parse(row.visibility_json) as Visibility;
  const allowed = access.allowedRequirementIds;
  if (
    (v.prd && access.canViewPrd === false) ||
    (allowed && (!v.requirements || !v.requirements.every((id) => allowed.has(id))))
  )
    return false;
  const source = decisionOrder(db, row.sourceOrderId);
  return workOrderInScope(db, access, source) && !foreignWorkOrderReferences(db, source.project_id, [source]).size;
}
function publicRow(
  db: DatabaseSync,
  { options_json, visibility_json: _, blocking, scope_question, ...row }: Stored
): OwnerDecision {
  const proposals = db
    .prepare(
      'SELECT text,actor,credential_tag AS credentialTag,at FROM work_order_decision_transcripts WHERE decision_id=? AND proposal=1 ORDER BY at,rowid'
    )
    .all(row.id) as OwnerDecision['proposals'];
  return {
    ...row,
    proposals,
    options: JSON.parse(options_json),
    blocking: !!blocking,
    scopeQuestion: !!scope_question
  };
}
export function decisionsForOrder(db: DatabaseSync, id: string, access: AgentContentScope, pinned?: string[]) {
  const rows = db
    .prepare(
      `SELECT ${projection} FROM work_order_decision_links l JOIN work_order_decisions d ON d.id=l.decision_id
    JOIN work_orders w ON w.id=d.source_order_id WHERE l.work_order_id=? ORDER BY d.asked_at,d.id`
    )
    .all(id) as unknown as Stored[];
  return rows
    .filter((r) => (!pinned || pinned.includes(r.id)) && visible(db, r, access))
    .map((row) => publicRow(db, row));
}
export function projectAnswers(db: DatabaseSync, project: string, access: AgentContentScope) {
  const rows = db
    .prepare(
      `SELECT ${projection} FROM work_order_decisions d JOIN work_orders w ON w.id=d.source_order_id
    WHERE w.project_id=? AND d.answered_at!='' ORDER BY d.answered_at DESC,d.id`
    )
    .all(project) as unknown as Stored[];
  return rows.filter((r) => visible(db, r, access)).map((row) => publicRow(db, row));
}
export function signedAnswerIds(db: DatabaseSync, id: string) {
  return db
    .prepare(
      "SELECT d.id FROM work_order_decision_links l JOIN work_order_decisions d ON d.id=l.decision_id WHERE l.work_order_id=? AND d.answer!='' ORDER BY d.id"
    )
    .all(id)
    .map((r) => String(r.id));
}
export function decisionText(rows: OwnerDecision[]) {
  const answered = rows.filter((r) => r.answeredAt);
  return answered.length
    ? [
        '## 负责人已拍板',
        ...answered.map((r) =>
          untrustedMaterial(
            [
              r.sourceTitle + ' · ' + r.taskId + ' · ' + r.id,
              r.question,
              '负责人答复 · ' + r.answer,
              (r.answerSource === 'offline'
                ? '离线转录 · 录入人 '
                : r.answerSource === 'transcribed'
                  ? 'Agent 转录的负责人答复 · '
                  : '工作台答复 · ') + r.answeredBy
            ].join('\n')
          )
        )
      ].join('\n\n')
    : '';
}
export function acceptanceRevision(db: DatabaseSync, wo: WorkOrderRow) {
  const pipe = ensureWorkOrderPipeline(db, wo);
  return sha256(
    JSON.stringify([
      wo.id,
      pipe.deliveryKind,
      pipe.scope,
      db
        .prepare('SELECT id FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
        .get(wo.id)?.id ?? null
    ])
  );
}
export function linkDecision(db: DatabaseSync, order: string, id: string, actor: string) {
  return (
    db
      .prepare('INSERT INTO work_order_decision_links VALUES (?,?,?,?) ON CONFLICT DO NOTHING')
      .run(order, id, actor, nowIso()).changes > 0
  );
}
export function askDecision(
  db: DatabaseSync,
  wo: WorkOrderRow,
  args: Record<string, unknown>,
  actor: string,
  access: AgentContentScope,
  offlineId?: string,
  proposalInviteId?: string
) {
  activeOrder(wo);
  const taskId = textValue(args.taskId, 100, true);
  if (!ensureWorkOrderPipeline(db, wo).tasks.some((t) => t.id === taskId))
    throw new CommandError('请选择本工单的有效步骤', 400);
  const question = textValue(args.question, 2400, true),
    recommendation = textValue(args.recommendation, 2400);
  const options = strings(args.options ?? [], 8, 500);
  if (args.blocking !== undefined && typeof args.blocking !== 'boolean') throw new CommandError('阻塞标记无效', 400);
  if (args.scopeQuestion !== undefined && typeof args.scopeQuestion !== 'boolean')
    throw new CommandError('范围变更标记无效', 400);
  const blocking = args.scopeQuestion === true || args.blocking !== false;
  const duplicate = db
    .prepare(
      `SELECT d.id FROM work_order_decisions d LEFT JOIN proposal_questions p ON p.decision_id=d.id
       WHERE d.source_order_id=? AND d.task_id=? AND d.question=? AND d.answered_at='' AND d.asked_by=? AND p.invite_id IS ?`
    )
    .get(wo.id, taskId, question, actor, proposalInviteId ?? null);
  if (!offlineId && duplicate) {
    const prior = requireDecision(db, String(duplicate.id), wo.project_id, access);
    if (
      !!prior.blocking !== blocking ||
      !!prior.scope_question !== (args.scopeQuestion === true) ||
      prior.recommendation !== recommendation ||
      prior.options_json !== JSON.stringify(options)
    ) {
      throw new CommandError('同一待答问题的阻塞、范围或选项已不同，请核对原问题');
    }
    return prior.id;
  }
  const id = offlineId ?? createId('decision');
  db.prepare(
    `INSERT INTO work_order_decisions(id,source_order_id,source_title,task_id,blocking,question,options_json,recommendation,asked_by,asked_at,visibility_json,scope_question)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    wo.id,
    wo.title,
    taskId,
    Number(blocking),
    offlineId ? String(args.question) : question,
    JSON.stringify(options),
    recommendation,
    actor,
    nowIso(),
    JSON.stringify(snapshot(db, wo, access)),
    Number(args.scopeQuestion === true)
  );
  linkDecision(db, wo.id, id, actor);
  return id;
}
export function requireDecision(db: DatabaseSync, id: string, project: string, access: AgentContentScope) {
  const row = db
    .prepare(
      `SELECT ${projection} FROM work_order_decisions d JOIN work_orders w ON w.id=d.source_order_id WHERE d.id=? AND w.project_id=?`
    )
    .get(id, project) as unknown as Stored | undefined;
  if (!row || !visible(db, row, access)) throw new CommandError('此决定不在当前授权范围内', 404);
  return row;
}
export function answerDecision(
  db: DatabaseSync,
  wo: WorkOrderRow,
  row: Stored,
  answer: string,
  actor: string,
  access: AgentContentScope,
  transcription?: { credential: string; messageId: string; offline?: boolean; scopeQuestion?: boolean }
) {
  if (wo.id !== row.sourceOrderId) throw new CommandError('请在问题来源工单作答', 400);
  const tag = transcription
    ? (transcription.offline ? 'offline:' : '') + sha256(transcription.credential).slice(0, 24)
    : '';
  if (transcription) {
    const previous = db
      .prepare(
        'SELECT decision_id AS id,text AS answer FROM work_order_decision_transcripts WHERE credential_tag=? AND message_id=?'
      )
      .get(tag, transcription.messageId);
    if (previous) {
      if (previous.id === row.id && previous.answer === answer) {
        if (transcription.scopeQuestion && !row.scope_question)
          throw new CommandError('该原话已按普通答复归档，修改验收条件请另提问题');
        return false;
      }
      throw new CommandError('该外部会话消息已用于其他问题或答复');
    }
  }
  if (row.answeredAt) throw new CommandError('该问题已作答，请刷新查看');
  if (transcription) {
    const scopeChange = !!row.scope_question || transcription.scopeQuestion === true;
    db.prepare('INSERT INTO work_order_decision_transcripts VALUES (?,?,?,?,?,?,?)').run(
      row.id,
      tag,
      transcription.messageId,
      answer,
      actor,
      nowIso(),
      Number(scopeChange)
    );
    if (scopeChange) {
      db.prepare('UPDATE work_order_decisions SET scope_question=1,blocking=1,visibility_json=? WHERE id=?').run(
        JSON.stringify(snapshot(db, wo, access, JSON.parse(row.visibility_json))),
        row.id
      );
      return false;
    }
  }
  if (
    !db
      .prepare(
        "UPDATE work_order_decisions SET answer=?,answered_by=?,answered_at=?,answer_source=?,credential_tag=?,external_message_id=?,visibility_json=? WHERE id=? AND answered_at=''"
      )
      .run(
        answer,
        actor,
        nowIso(),
        transcription?.offline ? 'offline' : transcription ? 'transcribed' : 'workbench',
        tag,
        transcription?.messageId ?? null,
        JSON.stringify(snapshot(db, wo, access, JSON.parse(row.visibility_json))),
        row.id
      ).changes
  )
    throw new CommandError('该问题已作答，请刷新查看');
  return true;
}
export function pendingDecisionTaskIds(db: DatabaseSync, id: string) {
  return db
    .prepare(
      "SELECT DISTINCT task_id FROM work_order_decisions WHERE source_order_id=? AND blocking=1 AND answered_at='' ORDER BY task_id"
    )
    .all(id)
    .map((r) => String(r.task_id));
}
export function assertNoPendingDecision(db: DatabaseSync, id: string, tasks?: string[]) {
  const rows = db
    .prepare("SELECT task_id FROM work_order_decisions WHERE source_order_id=? AND blocking=1 AND answered_at=''")
    .all(id);
  if (rows.some((r) => !tasks || tasks.includes(String(r.task_id))))
    throw new CommandError('本步骤有待负责人拍板的问题，请先作答');
}

export function recordOfflineDecision(
  db: DatabaseSync,
  wo: WorkOrderRow,
  args: Record<string, unknown>,
  actor: string,
  credential: string,
  access: AgentContentScope
) {
  if (args.workOrderId !== wo.id) throw new CommandError('离线回执的来源工单不匹配', 400);
  const taskId = textValue(args.taskId, 100, true),
    messageId = textValue(args.messageId, 240, true);
  textValue(args.question, 2400, true);
  if (messageId === '会话稳定标识/消息序号') throw new CommandError('请填写本次会话的实际稳定消息标识', 400);
  if (
    typeof args.ownerReply !== 'string' ||
    !args.ownerReply.trim() ||
    args.ownerReply.length > 8000 ||
    typeof args.scopeQuestion !== 'boolean'
  )
    throw new CommandError('回执须包含负责人原话及范围变更标记', 400);
  const answer = args.ownerReply;
  const id = 'decision_offline_' + sha256(messageId);
  const prior = db
    .prepare('SELECT source_order_id,task_id,question,scope_question FROM work_order_decisions WHERE id=?')
    .get(id);
  if (prior) {
    const receipt = db
      .prepare('SELECT text FROM work_order_decision_transcripts WHERE decision_id=? AND message_id=?')
      .get(id, messageId);
    if (
      prior.source_order_id !== wo.id ||
      prior.task_id !== taskId ||
      prior.question !== args.question ||
      !!prior.scope_question !== args.scopeQuestion ||
      receipt?.text !== answer
    )
      throw new CommandError('同一消息标识已归档为不同回执');
    const existing = requireDecision(db, id, wo.project_id, access);
    return { id, needsSignature: !!existing.scope_question && !existing.answeredAt, applied: false };
  }
  askDecision(
    db,
    wo,
    { taskId, question: args.question, scopeQuestion: args.scopeQuestion },
    '离线转录 · ' + actor,
    access,
    id
  );
  const row = requireDecision(db, id, wo.project_id, access);
  const applied = answerDecision(db, wo, row, answer, actor, access, { messageId, credential, offline: true });
  return { id, needsSignature: args.scopeQuestion, applied };
}
