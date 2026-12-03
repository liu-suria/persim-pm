import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RuleCaseEvidence, RuleCaseSelection } from '@persim/shared';
import { deliveryRuleScene, resolveTaskRuleScene } from '@persim/shared';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { loadActiveLlmConfig, MISSING_LLM_ERROR } from '../builtin-ai/model-config.js';
import { assertOrderAccess, orderAccess, readOrder } from '../work-order-model/order-access.js';
import { describePipelineProgress, ensureWorkOrderPipeline } from '../work-order-model/work-order-pipeline.js';
import { readProjectRules } from './task-rules.js';
import type { RuleProposal } from './rule-analysis.js';
import { sha256 } from '../../utils/ids.js';
import { refuse } from '../../utils/command.js';


export function requireCaseProject(app: FastifyInstance, req: FastifyRequest, projectId: string) {
  if (!app.db.prepare('SELECT id FROM projects WHERE id=? AND deleted_at IS NULL').get(projectId)) refuse('找不到可用的案例项目', 404);
  const access = orderAccess(app.db, req, projectId);
  if (access.allowedRequirementIds !== null || access.canViewPrd === false) refuse('案例分析需要该项目的完整工单和文档读取权限', 403);
  return access;
}

export function caseSource(app: FastifyInstance, request: FastifyRequest, draftId: string, proposal: RuleProposal, selection: RuleCaseSelection) {
  if (selection.draftId !== draftId) refuse('草稿已变化，请重新选择工单', 409);
  if (typeof selection.projectId !== 'string' || typeof selection.workOrderId !== 'string'
    || (proposal.projectId !== null && proposal.projectId !== selection.projectId)) refuse('案例必须来自所选作用域', 400);
  const access = requireCaseProject(app, request, selection.projectId);
  if (!app.db.prepare('SELECT 1 FROM work_orders WHERE id=? AND project_id=?').get(selection.workOrderId, selection.projectId)) refuse('项目中没有该工单', 404);
  const row = readOrder(app.db, selection.workOrderId);
  assertOrderAccess(app.db, row, access);
  const pipeline = ensureWorkOrderPipeline(app.db, row);
  const stage = row.task_stage ?? deliveryRuleScene(pipeline.deliveryKind) ?? resolveTaskRuleScene(row.workflow_type, pipeline.phase,
    describePipelineProgress(pipeline, row.status).currentTask?.id, row.goal || row.title);
  if (proposal.scene && proposal.scene !== stage) refuse('该工单当前阶段与规则不符，请选择同阶段工单', 422);
  const facts = { title: row.title, goal: row.goal, brief: row.brief, description: row.description };
  const rules = readProjectRules(app.db, selection.projectId, { scene: stage }).map(r => ({ id: r.id, content: r.content, title: r.title }));
  const override = app.db.prepare('SELECT enabled,content FROM project_rule_overrides WHERE project_id=? AND rule_id=?').get(selection.projectId, proposal.id);
  if (proposal.scope === 'global' && override && (!override.enabled || override.content !== null)) refuse('该项目覆盖了这条全局规则，请选择会采用草稿正文的工单', 422);
  const input = { facts, stage, rules, candidate: { title: proposal.title, content: proposal.content } };
  const sourceHash = sha256(JSON.stringify([input, row.updated_at, row.pipeline_json, row.status, row.requirement_id, row.page_id,
    row.linked_requirement_ids_json, row.linked_page_ids_json, row.human_delivery_json, row.submission_json]));
  return { input, sourceHash, updatedAt: row.updated_at };
}

const systemPrompt = '就给出的真实工单事实、现行规则和拟议正文，评估该规则是否适用。只解释这张工单。'
  + 'before 是按现状可能采用的做法；after 是采用草稿后会如何改变及如何验收；cost 是增加的具体工作或取舍。'
  + '这些是反事实推演，不能声称已经发生。无依据时 applicable=false，指出还缺什么。'
  + '从 facts 选择一段直接相关的逐字引文 quote 及对应 sourceField。禁止虚构工单、事件、数值、链接、角色或来源。'
  + '仅输出 JSON：applicable 布尔值，sourceField、quote、before、after、cost 均为字符串。';

export async function analyzeCase(app: FastifyInstance, selection: RuleCaseSelection, source: ReturnType<typeof caseSource>): Promise<RuleCaseEvidence> {
  const model = loadActiveLlmConfig(app, selection.projectId);
  if (!model) refuse(MISSING_LLM_ERROR.error, 503);
  const input = JSON.stringify(source.input);
  if (input.length > 64000) refuse('工单及现行规则超出本次举证容量，请选择另一张工单', 422);
  const result = await callBuiltinLlmJson(model, { systemPrompt, userPrompt: input, temperature: 0, maxTokens: 1400, requireStop: true });
  if (!result.ok) refuse(result.error, result.status);
  const { applicable, sourceField, quote, before, after, cost } = result.parsed;
  if (typeof applicable !== 'boolean' || typeof sourceField !== 'string' || !Object.hasOwn(source.input.facts, sourceField)
    || typeof quote !== 'string' || !quote.trim() || quote.length > 400
    || !source.input.facts[sourceField as RuleCaseEvidence['sourceField']].includes(quote)
    || ![before, after, cost].every(v => typeof v === 'string' && v.trim() && v.length <= 2000)) {
    refuse('AI 的引用或前后对照无法从工单核验，请重新分析', 502);
  }
  return { projectId: selection.projectId, workOrderId: selection.workOrderId, workOrderTitle: source.input.facts.title,
    updatedAt: source.updatedAt, sourceField: sourceField as RuleCaseEvidence['sourceField'], quote, applicable,
    before: String(before).trim(), after: String(after).trim(), cost: String(cost).trim() };
}
