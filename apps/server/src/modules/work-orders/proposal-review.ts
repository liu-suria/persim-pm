import { CommandError } from '../../utils/command.js';
import type { FastifyInstance } from 'fastify';
import type { ProposalDraft, WorkOrderScopeRecord } from '@persim/shared';
import type {
  ProposalAnalysis,
  ProposalClassification,
  ProposalReviewChange,
  ProposalReviewField,
  ProposalReviewItem,
  ProposalReviewVersion,
  ProposalReviewView,
  ProposalSignChange,
  ProposalSource,
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { loadActiveLlmConfig, MISSING_LLM_ERROR } from '../builtin-ai/model-config.js';
import { freezeBrief, liveBriefBasisHash } from './brief/brief-versions.js';
import { untrustedMaterial, untrustedPolicy } from '../../utils/untrusted-material.js';
import { confirmedScopePipeline } from './confirm-scope.js';
import { workOrderRequirementIds } from '../auth/content-scope.js';
import {
  requireProposalRound,
  proposalRoundForReview,
  visibleOrDeny,
  type ProposalContext,
} from './proposal-rounds.js';
import { readOrder } from '../work-order-model/order-access.js';
import { ensureWorkOrderPipeline } from '../work-order-model/work-order-pipeline.js';

interface Stored {
  revision: number;
  round_revision: number;
  scope_revision: string;
  items_json: string | null;
  analysis_json: string | null;
  original_scope: string;
  signed_json: string | null;
  sign_key: string | null;
}
const fields: ProposalReviewField[] = [
  'understanding',
  'goal',
  'inScope',
  'outOfScope',
  'deliverables',
  'acceptance',
  'openQuestions',
];
const classifications: ProposalClassification[] = ['common', 'complement', 'conflict', 'assumption'];
function atomic<T>(ctx: ProposalContext, fn: () => T) {
  return ctx.db.isTransaction ? fn() : runTransaction(ctx.db, fn);
}
function key(source: ProposalSource) {
  return source.submissionId + '/' + source.pointIndex;
}
function scopeAfter(scope: WorkOrderScopeRecord, items: ProposalReviewItem[]) {
  const merged = { ...scope };
  for (const field of fields) {
    const text = items.filter((i) => i.field === field && i.disposition === 'adopt').map((i) => i.text);
    if (!text.length) continue;
    if (field === 'deliverables' || field === 'acceptance' || field === 'openQuestions')
      merged[field] = [...new Set([...(scope[field] ?? []), ...text])];
    else merged[field] = [...new Set([scope[field], ...text].filter(Boolean))].join('\n');
  }
  return merged;
}

function material(ctx: ProposalContext, roundId: string) {
  if (ctx.credential !== undefined) throw new CommandError('仅负责人可查看或处理整轮合稿', 403);
  const round = requireProposalRound(ctx, roundId);
  const wo = readOrder(ctx.db, ctx.wo.id);
  const row = ctx.db.prepare('SELECT * FROM proposal_reviews WHERE round_id=?').get(roundId) as unknown as
    Stored | undefined;
  for (const previous of ctx.db
    .prepare('SELECT DISTINCT visibility_json FROM proposal_review_revisions WHERE round_id=?')
    .all(roundId)) {
    visibleOrDeny(ctx, String(previous.visibility_json));
  }
  const projected = proposalRoundForReview(ctx, roundId);
  const points = new Map<
    string,
    { source: ProposalSource; point: ProposalDraft['points'][number]; inviteId: string }
  >();
  for (const invite of projected.invites) {
    const submission = invite.submissions.at(-1);
    submission?.draft.points.forEach((point, pointIndex) => {
      const source = { submissionId: submission.id, pointIndex };
      points.set(key(source), { source, point, inviteId: invite.id });
    });
  }
  const signedBrief: ProposalReviewView['signedBrief'] = row?.signed_json ? JSON.parse(row.signed_json) : null;
  const scope = signedBrief
    ? (JSON.parse(row!.original_scope) as WorkOrderScopeRecord)
    : ensureWorkOrderPipeline(ctx.db, wo).scope;
  const scopeRevision = signedBrief
    ? row!.scope_revision
    : sha256(
        JSON.stringify([
          wo.id,
          wo.status,
          wo.description,
          wo.workflow_type,
          projected.clarifications,
          liveBriefBasisHash(ctx.db, wo),
          ctx.db
            .prepare('SELECT id FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
            .get(wo.id)?.id,
        ]),
      );
  const saved: ProposalReviewItem[] = row?.items_json ? JSON.parse(row.items_json) : [];
  // Replaced drafts cannot supply an item for a new signature. Keep still-applicable edits and add the replacement's pending points.
  const items = signedBrief ? saved : saved.filter((i) => i.sources.every((s) => points.has(key(s))));
  const included = new Set(items.flatMap((i) => i.sources.map(key)));
  if (!signedBrief)
    for (const [k, { source, point }] of points) {
      if (!included.has(k))
        items.push({
          field: 'inScope',
          text: point.proposal,
          disposition: 'pending',
          reason: '',
          classification: point.assumption ? 'assumption' : 'complement',
          sources: [source],
        });
    }
  const analysis: ProposalAnalysis | null =
    row?.analysis_json &&
    (signedBrief || (row.round_revision === round.revision && row.scope_revision === scopeRevision))
      ? JSON.parse(row.analysis_json)
      : null;
  const view: ProposalReviewView = {
    roundRevision: round.revision,
    scopeRevision,
    reviewRevision: row?.revision ?? 0,
    items,
    analysis,
    scope,
    mergedScope: signedBrief?.scope ?? scopeAfter(scope, items),
    signedBrief,
  };
  return { wo, round, row, points, view, projected };
}
export function getProposalReview(ctx: ProposalContext, roundId: string): ProposalReviewView {
  return material(ctx, roundId).view;
}
function checkVersion(view: ProposalReviewVersion, expected: Partial<ProposalReviewVersion>) {
  if (
    !expected ||
    view.roundRevision !== expected.roundRevision ||
    view.reviewRevision !== expected.reviewRevision ||
    view.scopeRevision !== expected.scopeRevision
  )
    throw new CommandError('工单范围、稿件或合稿已变化，请重新核对');
}
function references(raw: unknown, points: ReturnType<typeof material>['points']) {
  if (!Array.isArray(raw) || !raw.length || raw.length > points.size)
    throw new CommandError('每项须注明有效的本轮来源', 400);
  const sources: ProposalSource[] = raw.map((s) => {
    if (!s || typeof s.submissionId !== 'string' || !Number.isSafeInteger(s.pointIndex))
      throw new CommandError('来源条目格式无效', 400);
    const source = { submissionId: s.submissionId, pointIndex: s.pointIndex };
    if (!points.has(key(source))) throw new CommandError('该来源不是本轮的当前稿件，请刷新核对');
    return source;
  });
  if (new Set(sources.map(key)).size !== sources.length) throw new CommandError('同一条目内的来源重复', 400);
  return sources;
}
function cleaned(raw: unknown, points: ReturnType<typeof material>['points'], signing: boolean) {
  if (!Array.isArray(raw) || raw.length > 3000) throw new CommandError('合稿条目格式或数量无效', 400);
  const items: ProposalReviewItem[] = raw.map((i) => {
    if (
      !i ||
      !fields.includes(i.field) ||
      !classifications.includes(i.classification) ||
      !['pending', 'adopt', 'defer', 'reject'].includes(i.disposition) ||
      typeof i.text !== 'string' ||
      !i.text.trim() ||
      i.text.length > 8000 ||
      typeof i.reason !== 'string' ||
      i.reason.length > 2000
    )
      throw new CommandError('请核对条目、范围字段和处理方式', 400);
    if (signing && (i.disposition === 'pending' || !i.reason.trim()))
      throw new CommandError('签发前须处理每项建议并填写理由', 400);
    return {
      field: i.field,
      text: i.text.trim(),
      disposition: i.disposition,
      reason: i.reason.trim(),
      classification: i.classification,
      sources: references(i.sources, points),
    };
  });
  if (
    signing &&
    (new Set(items.flatMap((i) => i.sources.map(key))).size !== points.size ||
      !items.some((i) => i.disposition === 'adopt'))
  )
    throw new CommandError('请处理所有当前稿件建议，至少采用一项后才能签发', 400);
  return items;
}
function store(
  ctx: ProposalContext,
  roundId: string,
  view: ProposalReviewView,
  items: ProposalReviewItem[],
  analysis: ProposalAnalysis | null,
  signed: ProposalReviewView['signedBrief'] = null,
  signKey: string | null = null,
) {
  const visibility = {
    requirements: workOrderRequirementIds(ctx.db, readOrder(ctx.db, ctx.wo.id)),
    prd: ctx.access.canViewPrd !== false,
    sourceIds: [],
    decisionIds: [],
  };
  ctx.db
    .prepare('INSERT INTO proposal_review_revisions(round_id,revision,visibility_json,items_json) VALUES(?,?,?,?)')
    .run(roundId, view.reviewRevision + 1, JSON.stringify(visibility), JSON.stringify(items));
  ctx.db
    .prepare(
      `INSERT INTO proposal_reviews VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(round_id) DO UPDATE SET
    revision=excluded.revision,round_revision=excluded.round_revision,scope_revision=excluded.scope_revision,items_json=excluded.items_json,
    analysis_json=excluded.analysis_json,original_scope=excluded.original_scope,signed_json=excluded.signed_json,sign_key=excluded.sign_key`,
    )
    .run(
      roundId,
      view.reviewRevision + 1,
      view.roundRevision,
      view.scopeRevision,
      JSON.stringify(items),
      analysis ? JSON.stringify(analysis) : null,
      JSON.stringify(view.scope),
      signed ? JSON.stringify(signed) : null,
      signKey,
    );
}
export function saveProposalReview(ctx: ProposalContext, roundId: string, body: ProposalReviewChange) {
  return atomic(ctx, () => {
    requireProposalRound(ctx, roundId, true);
    const { view, points } = material(ctx, roundId);
    checkVersion(view, body);
    store(ctx, roundId, view, cleaned(body.items, points, false), view.analysis);
    return getProposalReview(ctx, roundId);
  });
}
export async function analyzeProposals(
  app: FastifyInstance,
  ctx: ProposalContext,
  roundId: string,
  body: ProposalReviewVersion,
  refreshContext: () => ProposalContext = () => ctx,
) {
  requireProposalRound(ctx, roundId, true);
  const { view, points, round, projected } = material(ctx, roundId);
  checkVersion(view, body);
  if (!points.size) throw new CommandError('请先收稿', 400);
  const llm = loadActiveLlmConfig(app, ctx.wo.project_id);
  if (!llm) throw new CommandError(MISSING_LLM_ERROR.error + '；可继续人工核对', 503);
  const input = JSON.stringify({
    topic: JSON.parse(round.topic_json),
    clarifications: projected.clarifications,
    proposals: [...points.values()],
  });
  if (input.length > 80000) throw new CommandError('本轮原文超过 AI 对照容量，可继续人工核对', 422);
  const result = await callBuiltinLlmJson(llm, {
    systemPrompt:
      untrustedPolicy +
      ' 对照提交的原文，提取共识、互补、冲突和待证实假设。保留适用条件与分歧，不替负责人拍板。仅返回 JSON {groups:[{classification:"common|complement|conflict|assumption",summary:"说明",sources:[{submissionId:"...",pointIndex:0}]}]}。引用给出的真实来源。',
    userPrompt: untrustedMaterial(input),
    maxTokens: 4500,
    temperature: 0,
    requireStop: true,
  });
  if (!result.ok) throw new CommandError(result.error + '；仍可人工核对', result.status);
  const groups = result.parsed.groups;
  if (!Array.isArray(groups) || !groups.length || groups.length > 200)
    throw new CommandError('AI 对照格式无效，可人工核对', 502);
  let analysis: ProposalAnalysis;
  try {
    analysis = {
      model: result.model,
      groups: groups.map((g) => {
        if (
          !g ||
          !classifications.includes(g.classification) ||
          typeof g.summary !== 'string' ||
          !g.summary.trim() ||
          g.summary.length > 3000
        )
          throw new Error('invalid group');
        const sources = references(g.sources, points);
        if (
          ['common', 'conflict'].includes(g.classification) &&
          new Set(sources.map((s) => points.get(key(s))!.inviteId)).size < 2
        )
          throw new Error('missing counterpart');
        return { classification: g.classification, summary: g.summary.trim(), sources };
      }),
    };
  } catch {
    throw new CommandError('AI 对照未引用有效稿件，可人工核对', 502);
  }
  ctx = refreshContext();
  return atomic(ctx, () => {
    requireProposalRound(ctx, roundId, true);
    const now = material(ctx, roundId);
    checkVersion(now.view, view);
    store(ctx, roundId, now.view, now.view.items, analysis);
    return getProposalReview(ctx, roundId);
  });
}
export function signProposalReview(ctx: ProposalContext, roundId: string, body: ProposalSignChange, origin?: string) {
  return atomic(ctx, () => {
    const { wo, row, points, view } = material(ctx, roundId);
    if (
      !body ||
      typeof body.ownerConfirmation !== 'string' ||
      !body.ownerConfirmation.trim() ||
      body.ownerConfirmation.length > 2000
    )
      throw new CommandError('请记录负责人对本次合稿的明确签发答复', 400);
    const items = cleaned(body.items, points, true);
    const signKey = sha256(
      JSON.stringify([
        ctx.actor,
        body.roundRevision,
        body.scopeRevision,
        body.reviewRevision,
        items,
        body.ownerConfirmation.trim(),
      ]),
    );
    if (view.signedBrief && row?.sign_key === signKey) return view;
    requireProposalRound(ctx, roundId, true);
    checkVersion(view, body);
    const scope = scopeAfter(view.scope, items),
      at = nowIso();
    const pipe = confirmedScopePipeline(ctx.db, wo, scope, at);
    const goal = scope.goal || wo.goal;
    ctx.db
      .prepare(`UPDATE work_orders SET goal=?,status=?,pipeline_json=?,updated_at=? WHERE id=?`)
      .run(goal, wo.status === 'open' ? 'in_progress' : wo.status, JSON.stringify(pipe), at, wo.id);
    freezeBrief(ctx.db, wo.id, origin, true);
    const brief = ctx.db
      .prepare('SELECT id,number FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
      .get(wo.id)!;
    const signed = {
      id: String(brief.id),
      number: Number(brief.number),
      actor: ctx.actor,
      at,
      scope,
      ownerConfirmation: body.ownerConfirmation.trim(),
    };
    if (
      !ctx.db
        .prepare(
          "UPDATE proposal_rounds SET state='signed',revision=revision+1 WHERE id=? AND revision=? AND state='active'",
        )
        .run(roundId, view.roundRevision).changes
    )
      throw new CommandError('轮次已变化，请刷新核对');
    store(ctx, roundId, view, items, view.analysis, signed, signKey);
    ctx.db
      .prepare(
        "INSERT INTO work_order_comments(id,work_order_id,author_name,author_role,content,created_at) VALUES(?,?,?,'pm',?,?)",
      )
      .run(createId('woc'), wo.id, ctx.actor, '【竞稿合稿已签发】简报 v' + signed.number, at);
    logAudit(ctx.db, {
      projectId: wo.project_id,
      actor: ctx.actor,
      action: 'work_order.proposal_signed',
      entityType: 'work_order',
      entityId: wo.id,
      payload: { roundId, briefVersion: signed.id, reviewRevision: view.reviewRevision + 1 },
    });
    return getProposalReview(ctx, roundId);
  });
}
