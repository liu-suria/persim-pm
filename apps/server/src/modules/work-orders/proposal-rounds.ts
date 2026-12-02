import { CommandError } from '../../utils/command.js';
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ProposalDraft,
  ProposalInvitation,
  ProposalRound,
  ProposalSubmission,
  ProposalWorkspace,
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { agentSources } from '../intake/service.js';
import { workOrderRequirementIds } from '../auth/content-scope.js';
import { workOrderReferenceText } from './brief/work-order-references.js';
import { untrustedMaterial } from '../../utils/untrusted-material.js';
import { activeOrder, decisionsForOrder, textValue } from './owner-decisions.js';
import { assertOrderAccess, readOrder, type OrderAccess } from '../work-order-model/order-access.js';
import { ensureWorkOrderPipeline, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

export interface ProposalContext {
  db: DatabaseSync;
  wo: WorkOrderRow;
  access: OrderAccess;
  actor: string;
  /** The authenticated MCP connection key; never accepted from the request body. */
  credential?: string;
  origin?: string;
}
type Input = Record<string, unknown>;
type RoundRow = {
  id: string;
  work_order_id: string;
  number: number;
  state: 'active' | 'superseded' | 'signed';
  revision: number;
  topic_json: string;
  visibility_json: string;
  deadline: string;
  created_at: string;
  created_by: string;
};
type InviteRow = {
  id: string;
  round_id: string;
  agent: string;
  focus: string;
  visibility_json: string;
  bound_key: string | null;
};
type DraftRow = {
  id: string;
  invite_id: string;
  revision: number;
  payload_json: string;
  source: 'mcp' | 'offline';
  created_at: string;
  visibility_json: string;
};
type Visibility = {
  requirements: string[] | null;
  prd: boolean;
  sourceIds: string[];
  decisionIds: string[];
  pageIds?: string[];
};

function atomic<T>(ctx: ProposalContext, fn: () => T): T {
  return ctx.db.isTransaction ? fn() : runTransaction(ctx.db, fn);
}
function coordinator(ctx: ProposalContext) {
  if (ctx.credential !== undefined) throw new CommandError('仅负责人可整轮统筹竞稿', 403);
}
function current(ctx: ProposalContext) {
  const order = readOrder(ctx.db, ctx.wo.id);
  assertOrderAccess(ctx.db, order, ctx.access);
  return order;
}
function object(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommandError('格式无效', 400);
  return value as Input;
}
function text(value: unknown, max: number, required = true) {
  return textValue(value, max, required);
}
function visibility(ctx: ProposalContext, sourceIds: string[] = [], decisionIds: string[] = []): Visibility {
  return {
    requirements: workOrderRequirementIds(ctx.db, current(ctx)),
    prd: ctx.access.canViewPrd !== false,
    sourceIds,
    decisionIds,
  };
}
function canRead(ctx: ProposalContext, raw: string) {
  const v = JSON.parse(raw) as Visibility;
  if (
    (v.prd && ctx.access.canViewPrd === false) ||
    (ctx.access.allowedRequirementIds &&
      (!v.requirements || v.requirements.some((id) => !ctx.access.allowedRequirementIds!.has(id))))
  )
    return false;
  for (const id of v.pageIds ?? []) {
    const page = ctx.db
      .prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=? AND deleted_at IS NULL')
      .get(ctx.wo.project_id, id);
    if (
      !page ||
      (ctx.access.allowedRequirementIds && !ctx.access.allowedRequirementIds.has(String(page.requirement_id)))
    )
      return false;
  }
  const sources = v.sourceIds.length ? new Set(agentSources(ctx.db, ctx.wo, ctx.access).map((s) => s.id)) : null;
  const decisions = v.decisionIds.length
    ? new Set(decisionsForOrder(ctx.db, ctx.wo.id, ctx.access).map((d) => d.id))
    : null;
  return v.sourceIds.every((id) => sources!.has(id)) && v.decisionIds.every((id) => decisions!.has(id));
}
export function visibleOrDeny(ctx: ProposalContext, raw: string) {
  if (!canRead(ctx, raw)) throw new CommandError('竞稿资料不在当前授权范围内', 403);
}
function writable(ctx: ProposalContext, round: RoundRow) {
  activeOrder(current(ctx));
  if (round.state !== 'active') throw new CommandError('本轮已结束，不能继续修改');
}
export function requireProposalRound(ctx: ProposalContext, id: unknown, write = false): RoundRow {
  current(ctx);
  const round = ctx.db
    .prepare('SELECT * FROM proposal_rounds WHERE work_order_id=? AND id=?')
    .get(ctx.wo.id, text(id, 120)) as unknown as RoundRow | undefined;
  if (!round) throw new CommandError('本工单没有该竞稿轮次', 404);
  visibleOrDeny(ctx, round.visibility_json);
  if (write) writable(ctx, round);
  return round;
}
function snapshotTopic(ctx: ProposalContext, question: string) {
  const wo = current(ctx),
    pipe = ensureWorkOrderPipeline(ctx.db, wo);
  const sources = agentSources(ctx.db, wo, ctx.access);
  const decisions = decisionsForOrder(ctx.db, wo.id, ctx.access).filter((d) => d.answeredAt);
  const material = [
    ['工单目标', wo.goal || wo.title],
    ['负责人描述', wo.description],
    ['工单原始简报', ctx.access.canViewPrd === false ? '' : wo.brief],
    ['范围及已确认约束', JSON.stringify(pipe.scope)],
    ...sources.map((s) => ['来源原话 ' + s.id, s.source + '\n' + s.quote]),
    ...decisions.map((d) => ['已确认决定 ' + d.id, d.question + '\n' + d.answer]),
  ];
  const pageIds: string[] = [];
  const references = workOrderReferenceText(ctx.db, wo, ctx.access, true, ctx.origin ?? '', (part) => {
    if (part.key.startsWith('page/')) pageIds.push(part.key.slice(5));
  });
  const version = ctx.db
    .prepare('SELECT id,number FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
    .get(wo.id);
  const brief = [
    version ? '关联签发简报 v' + version.number + ' · ' + version.id : '',
    ...material.filter(([, v]) => v).map(([label, v]) => label + '\n' + untrustedMaterial(v)),
    references,
  ]
    .filter(Boolean)
    .join('\n\n');
  const scope = visibility(
    ctx,
    sources.map((s) => s.id),
    decisions.map((d) => d.id),
  );
  return { topic: { question, brief }, visibility: { ...scope, pageIds } };
}
function bump(ctx: ProposalContext, id: string) {
  ctx.db.prepare('UPDATE proposal_rounds SET revision=revision+1 WHERE id=?').run(id);
}
function addInvite(ctx: ProposalContext, roundId: string, args: Input) {
  const name = text(args.name, 120),
    angle = text(args.angle, 2400, false);
  if (
    ctx.db
      .prepare('SELECT id FROM proposal_invites WHERE round_id=? AND agent=? AND focus=?')
      .get(roundId, name, angle)
  )
    throw new CommandError('本轮已邀请该供稿者查看同一角度');
  const inviteId = createId('invite'),
    inviteToken = randomBytes(32).toString('base64url');
  ctx.db
    .prepare('INSERT INTO proposal_invites(id,round_id,agent,focus,visibility_json,token_hash) VALUES (?,?,?,?,?,?)')
    .run(inviteId, roundId, name, angle, JSON.stringify(visibility(ctx)), sha256(inviteToken));
  return { inviteId, inviteToken };
}
export function openProposalRound(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    coordinator(ctx);
    activeOrder(current(ctx));
    const previous = ctx.db
      .prepare('SELECT * FROM proposal_rounds WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
      .get(ctx.wo.id) as unknown as RoundRow | undefined;
    if ((previous?.id ?? null) !== (args.previousRoundId ?? null))
      throw new CommandError('轮次已变化，请核对上一轮再开题');
    if (previous) {
      proposalRoundForReview(ctx, previous.id);
      ctx.db
        .prepare("UPDATE proposal_rounds SET state='superseded',revision=revision+1 WHERE id=? AND state='active'")
        .run(previous.id);
    }
    if (!Array.isArray(args.invites) || !args.invites.length || args.invites.length > 40)
      throw new CommandError('请选择 1 至 40 名供稿者', 400);
    const question = text(args.question, 8000),
      rawDeadline = text(args.deadline, 100, false);
    if (rawDeadline && (!Number.isFinite(Date.parse(rawDeadline)) || Date.parse(rawDeadline) <= Date.now()))
      throw new CommandError('截稿时间须在将来', 400);
    const deadline = rawDeadline ? new Date(rawDeadline).toISOString() : '';
    const { topic, visibility: scope } = snapshotTopic(ctx, question),
      roundId = createId('round');
    ctx.db
      .prepare(
        `INSERT INTO proposal_rounds(id,work_order_id,number,state,topic_json,visibility_json,deadline,created_at,created_by)
      VALUES (?,?,?,'active',?,?,?,?,?)`,
      )
      .run(
        roundId,
        ctx.wo.id,
        (previous?.number ?? 0) + 1,
        JSON.stringify(topic),
        JSON.stringify(scope),
        deadline,
        nowIso(),
        ctx.actor,
      );
    return { roundId, invitations: args.invites.map((invite) => addInvite(ctx, roundId, object(invite))) };
  });
}
export function addProposalInvite(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    coordinator(ctx);
    const round = requireProposalRound(ctx, args.roundId, true);
    if (round.deadline && round.deadline <= nowIso()) throw new CommandError('本轮已截稿，追加复核请开新轮');
    const invite = addInvite(ctx, round.id, args);
    bump(ctx, round.id);
    return { roundId: round.id, invitations: [invite] };
  });
}
function forOwner(ctx: ProposalContext, round: RoundRow, id: unknown) {
  coordinator(ctx);
  const row = ctx.db
    .prepare('SELECT * FROM proposal_invites WHERE round_id=? AND id=?')
    .get(round.id, text(id, 120)) as unknown as InviteRow | undefined;
  if (!row) throw new CommandError('邀请不属于本轮', 404);
  visibleOrDeny(ctx, row.visibility_json);
  return row;
}
export function rotateProposalInvite(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    const round = requireProposalRound(ctx, args.roundId, true),
      invite = forOwner(ctx, round, args.inviteId);
    const inviteToken = randomBytes(32).toString('base64url');
    ctx.db
      .prepare('UPDATE proposal_invites SET token_hash=?,bound_key=NULL WHERE id=?')
      .run(sha256(inviteToken), invite.id);
    return { roundId: round.id, invitations: [{ inviteId: invite.id, inviteToken }] };
  });
}
function forConnection(ctx: ProposalContext, round: RoundRow, token: unknown) {
  if (!ctx.credential) throw new CommandError('请从受认证的邀请连接进入', 403);
  const invite = ctx.db
    .prepare('SELECT * FROM proposal_invites WHERE round_id=? AND token_hash=?')
    .get(round.id, sha256(text(token, 240))) as unknown as InviteRow | undefined;
  const key = sha256(ctx.credential);
  const prior = ctx.db
    .prepare('SELECT invite_id FROM proposal_connections WHERE round_id=? AND credential_hash=?')
    .get(round.id, key);
  if (!invite || (invite.bound_key && invite.bound_key !== key) || (prior && prior.invite_id !== invite.id))
    throw new CommandError('邀请与本轮连接不匹配', 403);
  visibleOrDeny(ctx, invite.visibility_json);
  if (!invite.bound_key) {
    writable(ctx, round);
    ctx.db.prepare('INSERT OR IGNORE INTO proposal_connections VALUES (?,?,?)').run(round.id, key, invite.id);
    ctx.db.prepare('UPDATE proposal_invites SET bound_key=? WHERE id=?').run(key, invite.id);
  }
  return invite;
}
type ClarificationRow = {
  id: string;
  question: string;
  answer: string;
  decision_id: string | null;
  visibility_json: string;
};
function clarifications(ctx: ProposalContext, round: RoundRow): ProposalRound['clarifications'] {
  const rows = ctx.db
    .prepare('SELECT * FROM proposal_clarifications WHERE round_id=? ORDER BY rowid')
    .all(round.id) as unknown as ClarificationRow[];
  const result = rows.map((row) => {
    visibleOrDeny(ctx, row.visibility_json);
    return { id: row.decision_id ?? row.id, question: row.question, answer: row.answer };
  });
  const linked = ctx.db
    .prepare(
      'SELECT decision_id FROM proposal_questions WHERE round_id=? AND included_at_close IS NOT 0 ORDER BY rowid',
    )
    .all(round.id);
  const decisions = linked.length ? decisionsForOrder(ctx.db, ctx.wo.id, ctx.access) : [];
  for (const link of linked) {
    const d = decisions.find((decision) => decision.id === link.decision_id);
    if (!d) throw new CommandError('共同澄清不在当前授权范围内', 403);
    if (d.answeredAt && !d.scopeQuestion && !result.some((item) => item.id === d.id))
      result.push({ id: d.id, question: d.question, answer: d.answer });
  }
  return result;
}
function submission(row: DraftRow): ProposalSubmission {
  return {
    id: row.id,
    revision: row.revision,
    submittedAt: row.created_at,
    source: row.source,
    draft: JSON.parse(row.payload_json),
  };
}
function history(ctx: ProposalContext, invite: InviteRow): ProposalSubmission[] {
  visibleOrDeny(ctx, invite.visibility_json);
  const rows = ctx.db
    .prepare('SELECT * FROM proposal_drafts WHERE invite_id=? ORDER BY revision')
    .all(invite.id) as unknown as DraftRow[];
  return rows.map((row) => {
    visibleOrDeny(ctx, row.visibility_json);
    return submission(row);
  });
}
function invitation(ctx: ProposalContext, round: RoundRow, invite: InviteRow): ProposalInvitation {
  const topic = JSON.parse(round.topic_json) as { question: string; brief: string };
  const submissions = history(ctx, invite);
  return {
    workOrderId: ctx.wo.id,
    roundId: round.id,
    roundNumber: round.number,
    ...topic,
    name: invite.agent,
    angle: invite.focus,
    inviteId: invite.id,
    expectedRevision: submissions.at(-1)?.revision ?? 0,
    submissions,
    clarifications: clarifications(ctx, round),
  };
}
export function proposalInvitation(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    const round = requireProposalRound(ctx, args.roundId);
    return invitation(ctx, round, forConnection(ctx, round, args.inviteToken));
  });
}
export function previewProposalInvite(ctx: ProposalContext, args: Input) {
  const round = requireProposalRound(ctx, args.roundId);
  return invitation(ctx, round, forOwner(ctx, round, args.inviteId));
}
/** The coordinator must be able to read all source revisions before comparing or signing. */
export function proposalRoundForReview(ctx: ProposalContext, id: unknown, write = false): ProposalRound {
  coordinator(ctx);
  const round = requireProposalRound(ctx, id, write);
  const rows = ctx.db
    .prepare('SELECT * FROM proposal_invites WHERE round_id=? ORDER BY rowid')
    .all(round.id) as unknown as InviteRow[];
  const closure = ctx.db
    .prepare('SELECT reason,visibility_json FROM proposal_closures WHERE round_id=?')
    .get(round.id);
  if (closure) visibleOrDeny(ctx, String(closure.visibility_json));
  return {
    id: round.id,
    number: round.number,
    status: closure ? 'closed' : round.state === 'active' ? 'open' : round.state,
    revision: round.revision,
    closeReason: closure ? String(closure.reason) : '',
    createdAt: round.created_at,
    deadline: round.deadline,
    ...JSON.parse(round.topic_json),
    clarifications: clarifications(ctx, round),
    invites: rows.map((i) => ({ id: i.id, name: i.agent, angle: i.focus, submissions: history(ctx, i) })),
  };
}
export function proposalWorkspace(ctx: ProposalContext): ProposalWorkspace {
  coordinator(ctx);
  current(ctx);
  const result: ProposalRound[] = [];
  for (const row of ctx.db
    .prepare('SELECT id FROM proposal_rounds WHERE work_order_id=? ORDER BY number DESC')
    .all(ctx.wo.id)) {
    try {
      result.push(proposalRoundForReview(ctx, row.id));
    } catch (e) {
      if (!(e instanceof CommandError && e.statusCode === 403)) throw e;
    }
  }
  return { rounds: result };
}
function parseDraft(raw: unknown): ProposalDraft {
  const input = object(raw);
  if (!Array.isArray(input.points) || !input.points.length || input.points.length > 60)
    throw new CommandError('请提交 1 至 60 条建议', 400);
  const points = input.points.map((item) => {
    const p = object(item);
    if (typeof p.assumption !== 'boolean') throw new CommandError('请明确标记该项是否为假设', 400);
    return {
      topic: text(p.topic, 500),
      condition: text(p.condition, 2400),
      proposal: text(p.proposal, 5000),
      basis: text(p.basis, 4000),
      acceptance: text(p.acceptance, 3000),
      assumption: p.assumption,
    };
  });
  const refs = input.decisionIds ?? [];
  if (!Array.isArray(refs) || refs.length > 100) throw new CommandError('引用决定格式无效', 400);
  return { model: text(input.model, 200, false), points, decisionIds: [...new Set(refs.map((id) => text(id, 120)))] };
}
export function submitProposal(ctx: ProposalContext, args: Input): ProposalSubmission {
  return atomic(ctx, () => {
    if (args.workOrderId !== undefined && args.workOrderId !== ctx.wo.id)
      throw new CommandError('回执工单不匹配', 400);
    const round = requireProposalRound(ctx, args.roundId);
    const invite =
      ctx.credential !== undefined
        ? forConnection(ctx, round, args.inviteToken)
        : forOwner(ctx, round, args.inviteId);
    if (args.inviteId !== undefined && args.inviteId !== invite.id) throw new CommandError('回执邀请不匹配', 400);
    const message = text(args.messageId, 300);
    if (
      message === '本次会话的唯一消息标识' ||
      !Number.isSafeInteger(args.expectedRevision) ||
      Number(args.expectedRevision) < 0
    )
      throw new CommandError('请填写实际消息标识与原修订号', 400);
    const draft = parseDraft(args.draft),
      payload = JSON.stringify(draft);
    // Hand-entered receipts may be retried by a different authorized coordinator.
    const credential = ctx.credential === undefined ? 'offline' : 'mcp:' + sha256(ctx.credential);
    const sender = invite.id + '/' + credential;
    const prior = ctx.db
      .prepare('SELECT * FROM proposal_drafts WHERE invite_id=? AND sender_key IN (?,?) AND message_id=?')
      .get(invite.id, sender, credential, message) as unknown as DraftRow | undefined;
    if (prior) {
      if (
        prior.invite_id !== invite.id ||
        prior.payload_json !== payload ||
        prior.revision !== Number(args.expectedRevision) + 1
      )
        throw new CommandError('该消息标识已用于另一份回执');
      visibleOrDeny(ctx, prior.visibility_json);
      return submission(prior);
    }
    writable(ctx, round);
    if (round.deadline && round.deadline <= nowIso()) throw new CommandError('已到本轮截稿时间');
    const mine = invitation(ctx, round, invite);
    if (mine.expectedRevision !== args.expectedRevision)
      throw new CommandError('稿件版本已变化，请重新读取自己的邀请');
    const references = new Set(mine.clarifications.map((c) => c.id));
    const initial = JSON.parse(round.visibility_json) as Visibility;
    for (const id of initial.decisionIds) references.add(id);
    if (draft.decisionIds?.some((id) => !references.has(id)))
      throw new CommandError('稿件只能引用本轮已共享的决定', 400);
    const id = createId('proposal'),
      revision = mine.expectedRevision + 1,
      at = nowIso(),
      source = ctx.credential === undefined ? 'offline' : 'mcp';
    // Round visibility already covers the issue; only actual canonical decision IDs need additional ACL checks.
    const canonical = new Set(decisionsForOrder(ctx.db, ctx.wo.id, ctx.access).map((d) => d.id));
    const scope = visibility(
      ctx,
      [],
      draft.decisionIds?.filter((id) => canonical.has(id)),
    );
    ctx.db
      .prepare(
        `INSERT INTO proposal_drafts(id,invite_id,revision,payload_json,actor,source,sender_key,message_id,created_at,visibility_json)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(id, invite.id, revision, payload, ctx.actor, source, sender, message, at, JSON.stringify(scope));
    bump(ctx, round.id);
    return { id, revision, submittedAt: at, source, draft };
  });
}
export function clarifyProposalRound(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    const round = requireProposalRound(ctx, args.roundId, true);
    if (ctx.credential !== undefined) {
      forConnection(ctx, round, args.inviteToken);
      if (
        !args.decisionId ||
        !ctx.db
          .prepare('SELECT 1 FROM proposal_questions WHERE round_id=? AND decision_id=?')
          .get(round.id, text(args.decisionId, 120))
      )
        throw new CommandError('参与者仅可同步本轮已明确共享的问题答复', 403);
    }
    const decisionId = text(args.decisionId, 120, false);
    const decision =
      decisionId && decisionsForOrder(ctx.db, ctx.wo.id, ctx.access).find((d) => d.id === decisionId && d.answeredAt);
    if (decisionId && !decision) throw new CommandError('找不到本单可见的已生效决定', 404);
    if (decision) {
      const existing = ctx.db
        .prepare('SELECT * FROM proposal_clarifications WHERE round_id=? AND decision_id=?')
        .get(round.id, decisionId);
      if (existing) {
        visibleOrDeny(ctx, String(existing.visibility_json));
        return { id: decisionId };
      }
    }
    const question = decision ? decision.question : text(args.question, 2400, false) || '负责人补充说明';
    const answer = decision ? decision.answer : text(args.text, 8000),
      id = createId('clarification');
    const scope = visibility(ctx, [], decisionId ? [decisionId] : []);
    ctx.db
      .prepare(
        `INSERT INTO proposal_clarifications(id,round_id,question,answer,decision_id,actor,created_at,visibility_json)
      VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(id, round.id, question, answer, decisionId || null, ctx.actor, nowIso(), JSON.stringify(scope));
    bump(ctx, round.id);
    return { id: decisionId || id };
  });
}

/** Called inside the same transaction as a participant's explicitly shared, newly asked question. */
export function linkProposalQuestion(ctx: ProposalContext, args: Input) {
  return atomic(ctx, () => {
    const round = requireProposalRound(ctx, args.roundId, true);
    const invite = forConnection(ctx, round, args.inviteToken);
    const id = text(args.decisionId, 120);
    const question = decisionsForOrder(ctx.db, ctx.wo.id, ctx.access).find(
      (d) => d.id === id && d.sourceOrderId === ctx.wo.id,
    );
    if (!question || question.askedBy !== ctx.actor || question.scopeQuestion)
      throw new CommandError('仅可共享本邀请在来源工单提出的普通问题', 403);
    const prior = ctx.db.prepare('SELECT invite_id FROM proposal_questions WHERE decision_id=?').get(id);
    if (prior?.invite_id === invite.id) return { id };
    if (prior || question.answeredAt) throw new CommandError('只能在首次提出问题时关联本邀请');
    ctx.db
      .prepare('INSERT INTO proposal_questions(decision_id,round_id,invite_id) VALUES (?,?,?)')
      .run(id, round.id, invite.id);
    bump(ctx, round.id);
    return { id };
  });
}

export function closeProposalRound(ctx: ProposalContext, args: Input): ProposalRound {
  return atomic(ctx, () => {
    const round = proposalRoundForReview(ctx, args.roundId, true);
    if (!Number.isSafeInteger(args.expectedRevision) || round.revision !== args.expectedRevision)
      throw new CommandError('竞稿轮次已变化，请重新核对再结束');
    const reason = text(args.reason, 2400);
    const result = ctx.db
      .prepare(
        "UPDATE proposal_rounds SET state='superseded',revision=revision+1 WHERE id=? AND revision=? AND state='active'",
      )
      .run(round.id, args.expectedRevision);
    if (!result.changes) throw new CommandError('轮次已结束或已变更');
    ctx.db
      .prepare('INSERT INTO proposal_closures(round_id,actor,reason,created_at,visibility_json) VALUES (?,?,?,?,?)')
      .run(round.id, ctx.actor, reason, nowIso(), JSON.stringify(visibility(ctx)));
    return proposalRoundForReview(ctx, round.id);
  });
}
