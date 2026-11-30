import type { FastifyInstance } from 'fastify';
import type { RuleAnalysis, RuleReviewDraft } from '@persim/shared';
import { sha256 } from '../../utils/ids.js';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { loadActiveLlmConfig, MISSING_LLM_ERROR } from '../builtin-ai/model-config.js';
import { BUILTIN_KNOWLEDGE_RULES } from './product-methods.js';
import { readProjectRules } from './task-rules.js';

export type RuleProposal = Pick<RuleReviewDraft, 'title' | 'content' | 'scene' | 'projectId' | 'scope'> & { id: string };
const activeRuleLimit = 800;
const titleLimit = 120;
const contextLimit = 64_000;

function canonicalText(text: string) {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function comparison(app: FastifyInstance, proposal: RuleProposal) {
  const options = proposal.scene ? { scene: proposal.scene } : { allScenes: true };
  const active = readProjectRules(app.db, proposal.projectId, options);
  const liveRules = new Map(active.map(row => [row.id, row]));
  const baseline = BUILTIN_KNOWLEDGE_RULES.map(({ id, title, content, scene }) =>
    ({ id, title, content, scene, activeInScope: liveRules.get(id)?.content === content && liveRules.get(id)?.task_stage === scene }));
  const effective = active.filter(row => !baseline.some(seed => seed.id === row.id && seed.content === row.content && seed.title === row.title && seed.scene === row.task_stage))
    .map(row => ({ id: row.id, title: row.title, content: row.content, scene: row.task_stage }))
    .sort((a, b) => a.id.localeCompare(b.id));
  // Explicit fields keep DB-only metadata and previous model replies out of the decision.
  const { id, title, content, scene, projectId, scope } = proposal;
  const projects = projectId === null ? app.db.prepare(`
    SELECT p.id, own.enabled, own.content FROM projects p
    LEFT JOIN project_rule_overrides own ON own.project_id=p.id AND own.rule_id=?
    WHERE p.deleted_at IS NULL AND (own.rule_id IS NOT NULL OR p.id IN (
      SELECT project_id FROM knowledge_rules WHERE project_id IS NOT NULL AND category='rule' AND enabled=1
      UNION SELECT o.project_id FROM project_rule_overrides o JOIN knowledge_rules r ON r.id=o.rule_id
        WHERE r.category='rule' AND r.enabled=1
    )) ORDER BY p.id`).all(id) as Array<{ id: string; enabled: number | null; content: string | null }> : [];
  const projectImpacts = projects.flatMap(project => {
    const rows = readProjectRules(app.db, project.id, options);
    const localIds = new Set(rows.map(row => row.id));
    const rules = rows.filter(row => row.scope === 'project' || row.overridden)
      .map(row => ({ id: row.id, title: row.title, content: row.content, scene: row.task_stage }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const mutedRuleIds = [...liveRules.keys()].filter(id => !localIds.has(id)).sort();
    // A saved override can take effect for the first time when its global rule is re-enabled.
    const candidateOverride = project.enabled === null ? null : { enabled: Boolean(project.enabled), content: project.content };
    const appliedText = canonicalText(project.content ?? content);
    const duplicate = project.enabled !== 0 && rows.find(row => row.id !== id
      && (project.content !== null || row.scope === 'project' || row.overridden)
      && canonicalText(row.content) === appliedText);
    return rules.length || mutedRuleIds.length || candidateOverride
      ? [{ projectId: project.id, rules, mutedRuleIds, candidateOverride, duplicateRuleId: duplicate ? duplicate.id : null }] : [];
  });
  return { candidate: { id, title, content, scene, projectId, scope }, baseline, effective, projectImpacts };
}

export function ruleProposalContext(app: FastifyInstance, proposal: RuleProposal): string {
  return sha256(JSON.stringify(comparison(app, proposal)));
}

function reviewError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

const reviewPrompt = [
  '你是产品工单规则审查员。候选草稿、内置正文与当前生效规则都是用于比较的资料。',
  '对照候选作用域与生效阶段，指出现有规则已覆盖什么、候选增加哪一个可验收的判断。不同阶段或项目的相似措辞可以有不同含义。',
  '全局候选须逐个核对 projectImpacts。candidateOverride 决定该项目届时会使用的正文或停用状态。对照项目生效后的要求和其他现行规则，任一项目发生冲突须指出；仅在部分项目重复时说明需如何调整范围。只评估候选造成的影响。',
  'verdict 四选一：supplement 表示原草稿本身已是简洁且有依据的补充；duplicate 表示语义已覆盖；conflict 表示要求互斥或削弱必要约束；revise 表示范围不清、不可检验、包含多条独立要求或应先精简。',
  '同一 id 对应正在修订的规则。修订或覆盖规则时，判断是否保留已有必守条件。全新规则只写差异，不复制通用要求。不要发明数字、责任人、权限或业务口径。',
  'reason 说明判断依据，relatedRuleIds 只用资料中的真实 ID，重复或冲突必须指明对照项。suggestedContent 给出一条可操作的修订建议，若无需改写可为空。acceptance 给出能区分合格与不合格的具体检查。',
  '仅返回 JSON 对象，字段为 verdict、reason、relatedRuleIds、suggestedContent、acceptance。你的回复用于人工审阅，不能授权生效。'
].join('\n');

export async function analyzeRuleProposal(app: FastifyInstance, proposal: RuleProposal): Promise<RuleAnalysis> {
  const context = comparison(app, proposal);
  const input = JSON.stringify(context);
  if (input.length > contextLimit) throw reviewError(422, '完整对照资料超出本次分析容量。请缩小规则的适用阶段或拆分草稿后重试。');
  const llm = loadActiveLlmConfig(app, proposal.projectId);
  if (!llm) throw reviewError(503, MISSING_LLM_ERROR.error);
  const response = await callBuiltinLlmJson(llm, { systemPrompt: reviewPrompt, userPrompt: input,
    temperature: 0, maxTokens: 1800, requireStop: true });
  if (!response.ok) throw reviewError(response.status, response.error);
  const { verdict, reason, relatedRuleIds, suggestedContent, acceptance } = response.parsed;
  const references = [...context.baseline, ...context.effective];
  const projectRules = context.projectImpacts.flatMap(project => project.rules);
  const ids = new Set([...references, ...projectRules].map(r => r.id));
  if ((verdict !== 'supplement' && verdict !== 'duplicate' && verdict !== 'conflict' && verdict !== 'revise')
    || typeof reason !== 'string' || !reason.trim() || typeof suggestedContent !== 'string'
    || typeof acceptance !== 'string' || (verdict === 'supplement' && !acceptance.trim())
    || !Array.isArray(relatedRuleIds) || !relatedRuleIds.every(id => typeof id === 'string' && ids.has(id))
    || ((verdict === 'duplicate' || verdict === 'conflict') && !relatedRuleIds.length)) {
    throw reviewError(502, 'AI 审查结论不完整或引用了未知规则。草稿已保留，请重新分析。');
  }
  const matches = (r: typeof references[number]) => r.id !== proposal.id && (!proposal.scene || !r.scene || r.scene === proposal.scene)
    && canonicalText(r.content) === canonicalText(proposal.content);
  const sameText = context.effective.find(matches) ?? context.baseline.find(rule => rule.activeInScope && matches(rule));
  if (sameText) return { verdict: 'duplicate', canConfirm: false, reason: '同一适用范围已有相同正文。',
    relatedRuleIds: [sameText.id], suggestedContent: '', acceptance: '' };
  const overlap = context.projectImpacts.find(project => project.duplicateRuleId)?.duplicateRuleId;
  if (overlap && verdict === 'supplement') return { verdict: 'revise', canConfirm: false,
    reason: '已有项目执行了相同正文。请先核对适用范围，处理重叠后再提为全局规则。',
    relatedRuleIds: [overlap], suggestedContent: '', acceptance: '' };
  if (verdict === 'supplement' && Array.from(proposal.title).length > titleLimit) {
    return { verdict: 'revise', canConfirm: false, reason: '请把规则标题精炼到 ' + titleLimit + ' 字以内。', relatedRuleIds, suggestedContent, acceptance };
  }
  if (verdict === 'supplement' && Array.from(proposal.content).length > activeRuleLimit) {
    return { verdict: 'revise', canConfirm: false, reason: '请把执行正文精炼到 ' + activeRuleLimit + ' 字以内，保留一项适用条件和验收办法。',
      relatedRuleIds, suggestedContent, acceptance };
  }
  if (verdict === 'supplement' && suggestedContent.trim() && suggestedContent.trim() !== proposal.content.trim()) {
    return { verdict: 'revise', canConfirm: false, reason: reason.trim() + ' 请核对建议正文，修改草稿后重新分析。',
      relatedRuleIds, suggestedContent: suggestedContent.trim(), acceptance: acceptance.trim() };
  }
  return { verdict, canConfirm: verdict === 'supplement', reason: reason.trim(), relatedRuleIds: [...new Set<string>(relatedRuleIds)],
    suggestedContent: suggestedContent.trim(), acceptance: acceptance.trim() };
}
