import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RuleAnalysis, RuleCaseSelection, RuleReviewDraft } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { logAudit } from '../../utils/crypto.js';
import { ensureBaselineRuleVersion, mapRuleRow, snapshotRuleVersion, type KnowledgeRuleRow } from './knowledge-service.js';
import { loadActiveLlmConfig, MISSING_LLM_ERROR } from '../builtin-ai/model-config.js';
import { analyzeCase, caseSource } from './rule-case-evidence.js';
import { analyzeRuleProposal, ruleProposalContext, type RuleProposal } from './rule-analysis.js';
import { refuse } from '../../utils/command.js';

interface DraftRow {
  id: string;
  rule_id: string;
  override_project_id: string | null;
  proposal_json: string;
  inherit: number;
  analysis_id: string | null;
  analysis_json: string | null;
  context_hash: string | null;
  source_hash: string;
}


function readPending(db: DatabaseSync, ruleId: string, project: string | null) {
  return db.prepare(`SELECT * FROM rule_review_drafts WHERE rule_id=? AND override_project_id IS ?
    AND status='pending'`).get(ruleId, project) as unknown as DraftRow | undefined;
}

function mapDraft(row: DraftRow): RuleReviewDraft {
  const { id, ...fields } = JSON.parse(row.proposal_json) as RuleProposal;
  const analysis: RuleAnalysis | null = row.analysis_json ? JSON.parse(row.analysis_json) : null;
  if (analysis && !analysis.caseStatus) { analysis.caseStatus = 'missing'; analysis.canConfirm = false; }
  return { ...fields, draftId: row.id, ruleId: id, analysisId: row.analysis_json ? row.analysis_id : null,
    analysis };
}

function sourceHash(db: DatabaseSync, ruleId: string, project: string | null) {
  const base = db.prepare('SELECT title,content,category,task_stage,enabled,scope,project_id,enforced_by_guard_id FROM knowledge_rules WHERE id=?').get(ruleId);
  const override = project && db.prepare('SELECT enabled,content FROM project_rule_overrides WHERE project_id=? AND rule_id=?')
    .get(project, ruleId);
  return sha256(JSON.stringify([base, override]));
}

export function pendingReviews(db: DatabaseSync, project: string | null, ruleIds?: string[]) {
  const where = "WHERE override_project_id IS ? AND status='pending'";
  const ids = ruleIds ? ' AND rule_id IN (SELECT value FROM json_each(?))' : '';
  const rows = db.prepare('SELECT * FROM rule_review_drafts ' + where + ids)
    .all(project, ...(ruleIds ? [JSON.stringify(ruleIds)] : [])) as unknown as DraftRow[];
  return rows.map(mapDraft);
}

export function pendingReview(db: DatabaseSync, ruleId: string, project: string | null = null) {
  const row = readPending(db, ruleId, project);
  return row && mapDraft(row);
}

export function closeReview(db: DatabaseSync, ruleId: string, project: string | null = null) {
  db.prepare("UPDATE rule_review_drafts SET status='superseded' WHERE rule_id=? AND override_project_id IS ? AND status='pending'").run(ruleId, project);
}

// Caller owns the transaction so changing a rule and replacing its draft are atomic.
export function proposeRule(db: DatabaseSync, proposal: RuleProposal, actor: string, overrideProject: string | null = null, inherit = false) {
  closeReview(db, proposal.id, overrideProject);
  const id = createId('draft');
  db.prepare(`INSERT INTO rule_review_drafts (id,rule_id,override_project_id,proposal_json,source_hash,inherit,status,created_by,created_at)
    VALUES (?,?,?,?,?,?,'pending',?,?)`).run(id, proposal.id, overrideProject, JSON.stringify(proposal), sourceHash(db, proposal.id, overrideProject), Number(inherit), actor, nowIso());
  return pendingReview(db, proposal.id, overrideProject)!;
}

export function proposalFor(row: KnowledgeRuleRow): RuleProposal {
  return { id: row.id, title: row.title, content: row.content, scope: row.scope, projectId: row.project_id, scene: row.task_stage ?? null };
}

function context(app: FastifyInstance, row: DraftRow, proposal: RuleProposal) {
  if (sourceHash(app.db, row.rule_id, row.override_project_id) !== row.source_hash) refuse('规则原文或启用状态已变更，请重新保存草稿', 409);
  return ruleProposalContext(app, proposal);
}

export function evidenceReviewState(app: FastifyInstance, draftId: string, analysisId: string, proposal: RuleProposal) {
  const row = app.db.prepare('SELECT * FROM rule_review_drafts WHERE id=?').get(draftId) as unknown as DraftRow & {status: string};
  if (row.analysis_id !== analysisId) return 'stale';
  if (row.status === 'confirmed') return 'confirmed';
  if (row.status !== 'pending' || !row.analysis_json || !row.context_hash) return 'stale';
  if (sourceHash(app.db, row.rule_id, row.override_project_id) !== row.source_hash) return 'stale';
  return ruleProposalContext(app, proposal) === row.context_hash ? 'current' : 'stale';
}

export async function analyzeDraft(app: FastifyInstance, ruleId: string, project: string | null, request: FastifyRequest, selection?: RuleCaseSelection, expectedDraft?: string) {
  const attempt = createId('analysis');
  const row = runTransaction(app.db, () => {
    const row = readPending(app.db, ruleId, project) ?? refuse('没有待审规则草稿', 404);
    if ((expectedDraft && expectedDraft !== row.id) || (selection && selection.draftId !== row.id)) refuse('草稿已变化，请重新打开', 409);
    app.db.prepare('UPDATE rule_review_drafts SET analysis_id=?,analysis_json=NULL,context_hash=NULL WHERE id=?').run(attempt, row.id);
    return row;
  });
  try {
    const proposal = JSON.parse(row.proposal_json) as RuleProposal;
    const hash = context(app, row, proposal);
    const source = selection ? caseSource(app, request, row.id, proposal, selection) : null;
    const analysis = await analyzeRuleProposal(app, proposal);
    const evidence = source && selection ? await analyzeCase(app, selection, source) : null;
    analysis.caseStatus = evidence ? evidence.applicable ? 'verified' : 'unrelated' : 'missing';
    analysis.canConfirm = analysis.canConfirm && analysis.caseStatus === 'verified';
    return runTransaction(app.db, () => {
      if (selection && source && caseSource(app, request, row.id, proposal, selection).sourceHash !== source.sourceHash) refuse('案例或工单规则已变更，请重新分析', 409);
      if (context(app, row, proposal) !== hash) refuse('规则或审查上下文已变更，请重新分析', 409);
      const saved = app.db.prepare(`UPDATE rule_review_drafts SET analysis_json=?,context_hash=?
        WHERE id=? AND analysis_id=? AND status='pending'`).run(JSON.stringify(analysis), hash, row.id, attempt);
      if (!saved.changes) refuse('草稿已变更，请重新分析', 409);
      if (evidence && source) app.db.prepare(`INSERT INTO rule_case_evidence
        (analysis_id,draft_id,project_id,work_order_id,source_hash,evidence_json) VALUES(?,?,?,?,?,?)`)
        .run(attempt,row.id,evidence.projectId,evidence.workOrderId,source.sourceHash,JSON.stringify(evidence));
      return { review: pendingReview(app.db, ruleId, project)!, evidence };
    });
  } catch (error) {
    app.db.prepare('UPDATE rule_review_drafts SET analysis_id=NULL WHERE id=? AND analysis_id=? AND analysis_json IS NULL').run(row.id, attempt);
    throw error;
  }
}

export function detachChangedRuleGuards(db: DatabaseSync, ruleId: string, content: string, scene: RuleProposal['scene']) {
  const changed = db.prepare('SELECT 1 FROM knowledge_rules WHERE id=? AND (content<>? OR task_stage IS NOT ?)').get(ruleId, content, scene);
  if (!changed) return;
  db.prepare('UPDATE custom_lint_guards SET linked_rule_id=NULL,updated_at=? WHERE linked_rule_id=?').run(nowIso(), ruleId);
  db.prepare('UPDATE knowledge_rules SET enforced_by_guard_id=NULL WHERE id=?').run(ruleId);
}

export function confirmDraft(app: FastifyInstance, ruleId: string, project: string | null, analysisId: unknown, actor: string, request: FastifyRequest) {
  const db = app.db;
  return runTransaction(db, () => {
    const row = readPending(db, ruleId, project) ?? refuse('没有待审规则草稿', 404);
    if (!row.analysis_json || typeof analysisId !== 'string' || analysisId !== row.analysis_id) refuse('请先分析当前草稿，再确认该次分析结果', 409);
    const analysis = JSON.parse(row.analysis_json) as RuleAnalysis;
    if (analysis.caseStatus !== 'verified') refuse('请选择真实工单完成适用性举证，再确认生效', 409);
    if (analysis.verdict !== 'supplement' || analysis.canConfirm !== true) refuse('规则存在重复、冲突或待修改内容，请修改后重新分析', 409);
    const proposal = JSON.parse(row.proposal_json) as RuleProposal;
    const proof = db.prepare('SELECT work_order_id,project_id,source_hash FROM rule_case_evidence WHERE analysis_id=? AND draft_id=?').get(row.analysis_id,row.id);
    if (!proof) refuse('未找到该次审核的真实工单举证，请重新分析', 409);
    const selected = { projectId: String(proof.project_id), workOrderId: String(proof.work_order_id), draftId: row.id };
    if (caseSource(app,request,row.id,proposal,selected).sourceHash !== proof.source_hash) refuse('工单或其适用规则已变更，请重新分析', 409);
    if (!loadActiveLlmConfig(app,proposal.projectId) || !loadActiveLlmConfig(app,selected.projectId)) {
      refuse(MISSING_LLM_ERROR.error, 503);
    }
    if (context(app, row, proposal) !== row.context_hash) refuse('规则或审查上下文已变更，请重新分析', 409);
    let version: number | null = null;
    if (project) {
      if (row.inherit) db.prepare('DELETE FROM project_rule_overrides WHERE project_id=? AND rule_id=?').run(project, ruleId);
      else db.prepare(`INSERT INTO project_rule_overrides(project_id,rule_id,enabled,content) VALUES (?,?,1,?)
        ON CONFLICT(project_id,rule_id) DO UPDATE SET enabled=1,content=excluded.content`).run(project, ruleId, proposal.content);
    } else {
      detachChangedRuleGuards(db, ruleId, proposal.content, proposal.scene);
      const previous = db.prepare('SELECT * FROM knowledge_rules WHERE id=? AND first_public_version IS NOT NULL').get(ruleId) as unknown as KnowledgeRuleRow | undefined;
      if (previous) ensureBaselineRuleVersion(db, previous, actor);
      version = snapshotRuleVersion(db, { id: ruleId, title: proposal.title, content: proposal.content, category: 'rule' }, '人工确认 AI 审查结果', actor);
      db.prepare(`UPDATE knowledge_rules SET first_public_version=COALESCE(first_public_version,?), title=?, content=?, category='rule', task_stage=?, enabled=1, updated_at=? WHERE id=?`)
        .run(version, proposal.title, proposal.content, proposal.scene, nowIso(), ruleId);
    }
    db.prepare("UPDATE rule_review_drafts SET status='confirmed',confirmed_version=?,confirmed_by=?,confirmed_at=? WHERE id=?").run(version, actor, nowIso(), row.id);
    logAudit(db, { projectId: proposal.projectId, actor, action: 'knowledge_rule.confirm', entityType: 'knowledge_rule',
      entityId: ruleId, payload: { draftId: row.id, analysisId, version } });
    if (project) return { ok: true, effective: Boolean(db.prepare('SELECT enabled FROM knowledge_rules WHERE id=?').get(ruleId)?.enabled) };
    const active = db.prepare('SELECT * FROM knowledge_rules WHERE id=?').get(ruleId) as unknown as KnowledgeRuleRow;
    return { ok: true, rule: mapRuleRow(active) };
  });
}
