/** Work-order brief assembly: picks the prompt roles, knowledge rules and project specs an AI agent gets for a work order. */
import type { DatabaseSync } from 'node:sqlite';
import {
  deliveryRuleScene,
  offlineDecisionExample,
  resolveTaskRuleScene,
  type ModelPersonaDialect,
  type RiskFlagKey,
  type TaskRuleScene
} from '@persim/shared';
import { getRawSystemSetting } from '../../../utils/system-settings.js';
import { untrustedMaterial, untrustedPolicy } from '../../../utils/untrusted-material.js';
import { decisionsForOrder, decisionText } from '../owner-decisions.js';
import { agentSources } from '../../intake/service.js';
import { workOrderReferenceText } from './work-order-references.js';
import { renderBriefLayout, type BriefLayout, type BriefSection } from './brief-rule-sections.js';
import { readProjectRules, coveredByGuard } from '../../knowledge/task-rules.js';
import { workbenchStandardsForAgents } from '../../workbench-standards/standards.js';
import { pageInScope, type AgentContentScope } from '../../auth/content-scope.js';
import { buildWorkOrderExecutionHeader, loadAskFirstPolicy } from '../../ai-governance/model-dialects.js';
import { activeProjectRiskFlags, projectRiskFlagMeta } from '../../ai-governance/risk-flags.js';
import { computeWorkOrderSiblingChecklist, formatSiblingChecklistMarkdown } from '../../ai-governance/sibling-impact.js';
import { loadWorkOrderRelatedAnnotations } from '../../annotations/service.js';
import { loadProjectDictionaries } from '../../project-config/dictionaries.js';
import { formatPageLibraryUsage, pageLibraryUsage, projectUiLibraries, workOrderEndpointIds } from '../../ui-library/agent-guide.js';
import { searchDesignReferences } from '../../design-references/service.js';
import { loadProjectEndpointStyleKits } from '../../templates/endpoint-style-kits.js';
import {
  standaloneGuidance,
  describePipelineProgress,
  ensureWorkOrderPipeline,
  loadWorkOrder,
  type WorkOrderPhase,
  type WorkOrderPipeline,
  type WorkOrderRow
} from '../../work-order-model/work-order-pipeline.js';
import { VALID_PROMPT_ROLES, type PromptRole } from '../../prompts/prompt-model.js';
import { compileProjectContextPack } from '../../lifecycle/context-pack.js';
import { compileArchitectureBriefContext } from '../../architecture/brief-context.js';
import {
  loadBriefFlowContext,
  loadBriefOpenDevIssues,
  loadBriefPageGraphContext,
  loadBriefPageIds,
  loadBriefStageSkills,
  loadWorkOrderBriefData
} from './brief-context-loaders.js';
import {
  formatAnnotationsSection,
  formatContractSection,
  formatFlowsSection,
  formatOpenDevIssuesSection,
  formatPageGraphSection,
  formatProjectSpecsAndEndpointsSection,
  formatPromptsSection,
  formatRelayPrompt,
  formatRequirementSection,
  formatStageSkillsSection,
  formatWorkOrderHeaderSection,
  summarizeText
} from './brief-sections.js';

export const editDraftGuidance = '关联清单供核对，范围外变更需另行授权。修改已有草稿前调用 get_working_draft，基于返回正文编辑，并在保存时传入 expectedRevision 和本次 workOrderId。遇到 409 请重读、合并并重新核对。';

export function coordinationGuidance(orderId: string, taskId: string) {
  return [
    '在当前对话向负责人提问，得到明确答复后记录原话。',
    '接入 MCP 时用 record_work_order_conversation 提交 taskId、decisionQuestion，保存返回的 questionId。答复时提交此 questionId、ownerReply 和稳定的 externalMessageId，检查返回状态。',
    '提问或答复涉及改变已确认的验收条件时，提交 scopeQuestion=true 并等待负责人签发。普通答复解除对应步骤的等待。',
    '离线交接时，已有问题编号可输出“拍板 问题编号”，换行写答复。尚无编号时，填写以下回执，使用本次实际执行的步骤编号，由负责人一次贴回来源工单。消息标识可用会话和消息编号，或生成一次并随回执保留，重试沿用。',
    offlineDecisionExample(orderId, taskId),
    '交付时逐条注明原验收条件、证据位置、产物版本和说明。接入 MCP 时通过 submit_work_order 的 criterionEvidence 按条件索引提交，返工先读 get_work_order_relay.criterionReview。'
  ].join('\n');
}

export function deliveryEndpointIds(db: DatabaseSync, wo: WorkOrderRow) {
  const ids = workOrderEndpointIds(db, wo);
  const selected = db.prepare(`SELECT j.value AS id FROM requirements r,
    json_each(CASE WHEN json_valid(r.endpoint_ids_json) THEN r.endpoint_ids_json ELSE '[]' END) j
    WHERE r.id=? AND r.project_id=? AND j.type='text'`).all(wo.requirement_id ?? '', wo.project_id);
  for (const row of selected) ids.add(String(row.id));
  return ids;
}

export function deliveryRiskFlags(db: DatabaseSync, wo: WorkOrderRow) {
  const req = db.prepare('SELECT risk_flags_json FROM requirements WHERE id=? AND project_id=?')
    .get(wo.requirement_id ?? '', wo.project_id);
  return [...new Set([...activeProjectRiskFlags(db, wo.project_id, String(req?.risk_flags_json ?? '[]')),
    ...activeProjectRiskFlags(db, wo.project_id, wo.risk_flags_json)])];
}

export interface AssembledWorkOrderBrief {
  workOrderId: string;
  projectId: string;
  relayPrompt: string;
  fullBrief: string;
  brief: string;
  metadata: {
    matchedPromptSlugs: string[];
    specCount: number;
    endpointCount: number;
    ruleCount: number;
    openAnnotationCount: number;
    hasPrdDraft: boolean;
    prdConfirmedVersion: number;
    currentPhase: WorkOrderPhase;
    currentPhaseLabel: string;
    currentTaskName: string;
    nextActionLabel: string;
    dialect?: ModelPersonaDialect;
    riskFlags?: RiskFlagKey[];
    reworkCount?: number;
    guardSlimmedRuleCount?: number;
  };
}

export function resolveWorkbenchOrigin(db: DatabaseSync, explicitOrigin?: string): string {
  if (explicitOrigin && explicitOrigin.trim()) {
    return explicitOrigin.trim().replace(/\/+$/, '');
  }
  try {
    const origin = getRawSystemSetting(db, 'workbenchUrl')?.trim();
    if (origin) return origin.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  return 'http://localhost:4200';
}

export interface ContextKnowledgeRuleItem {
  id: string;
  scope: string;
  category: string;
  title: string;
  summary: string;
  truncated: boolean;
  version: number;
}

export interface ContextKnowledgeRuleIndexItem {
  id: string;
  scope: string;
  category: string;
  title: string;
}

export interface SelectedContextKnowledgeRules {
  rules: ContextKnowledgeRuleItem[];
  ruleIndex: ContextKnowledgeRuleIndexItem[];
  totalEnabledCount: number;
  guardSlimmedCount?: number;
  stage: TaskRuleScene;
  guardNotes: string[];
  offlineRules: Array<{ id: string; title: string; content: string }>;
}

const legacySpecialistRoles: Array<[string, PromptRole]> = [
  ['prd', 'prd'], ['proto', 'prototype'], ['front', 'frontend'], ['back', 'backend'], ['research', 'research'],
];

/**
 * Unified prompt-role resolution shared by assembleWorkOrderBrief and MCP get_work_order_relay.
 */
export function resolveTargetPromptRoles(
  wo: Pick<WorkOrderRow, 'workflow_type' | 'status'>,
  pipeline: Pick<WorkOrderPipeline, 'phase' | 'lane'> & Partial<Pick<WorkOrderPipeline, 'deliveryKind'>>,
  openAnnotationCount: number,
  quickSpec: boolean,
  scene: TaskRuleScene
): PromptRole[] {
  if (pipeline.deliveryKind && pipeline.deliveryKind !== 'product') return pipeline.deliveryKind === 'research' ? ['research'] : [];
  const wf = String(wo.workflow_type ?? '').trim().toLowerCase();
  const targetRoles = new Set<PromptRole>();
  // An explicitly assigned specialist keeps its own templates, including project-authored ones.
  const specialist = VALID_PROMPT_ROLES.find(role => role !== 'product' && role === wf)
    ?? legacySpecialistRoles.find(([name]) => wf.includes(name))?.[1];
  if (specialist) targetRoles.add(specialist);
  else if (pipeline.lane !== 'project_tidy') {
    if (scene === 'review') targetRoles.add('qa');
    else if (scene === 'discovery' || (pipeline.phase === 'discovery' && (scene === 'prd' || scene === 'prototype'))) targetRoles.add('product');
    else if (scene === 'prd' || scene === 'prototype') targetRoles.add(scene);
  }
  if (wo.status === 'rework' || openAnnotationCount > 0) targetRoles.add('rework');

  if (quickSpec || pipeline.lane === 'project_tidy') targetRoles.delete('prd');
  if (pipeline.lane === 'project_tidy') targetRoles.delete('prototype');
  return Array.from(targetRoles);
}

/**
 * Select enabled rules for the current project and task. Imported methods remain available by ID.
 * Prioritize project-scoped rules and matching global rules (up to maxFullRules, default 16)
 * with concise summaries (<= 240 chars, or full body if shorter), and returns ruleIndex for the rest.
 */
export function selectContextKnowledgeRules(
  db: DatabaseSync,
  options: {
    projectId: string;
    workflowType?: string | null;
    phase?: WorkOrderPhase | string | null;
    taskId?: string | null;
    goal?: string;
    maxFullRules?: number;
    scene?: TaskRuleScene | null;
  }
): SelectedContextKnowledgeRules {
  const maxFullRules = Math.max(1, options.maxFullRules ?? 16);
  const scene = options.scene ?? resolveTaskRuleScene(options.workflowType, options.phase, options.taskId, options.goal);
  const rawRows = readProjectRules(db, options.projectId, { scene });
  const slimmedRows = rawRows.filter(coveredByGuard);
  // readProjectRules orders project rules first, followed by stage-specific and general rules.
  const ordered = rawRows.filter(r => !coveredByGuard(r));
  const fullSlice = ordered.slice(0, maxFullRules);
  const restSlice = ordered.slice(maxFullRules);

  const guardIndex = slimmedRows.map(r => ({
    id: r.id, scope: r.scope, category: r.category,
    title: `${r.title} [🛡️已由机械守卫 ${r.enforced_guard_code} 检查 ${r.target_type}，严重度 ${r.severity}]`
  }));
  return {
    rules: fullSlice.map(r => ({
      id: r.id,
      scope: r.scope,
      category: r.category,
      title: r.title,
      version: r.version, truncated: r.content.trim().length > 240,
      summary: summarizeText(r.content, 240)
    })),
    ruleIndex: [
      ...restSlice.map(r => ({
        id: r.id,
        scope: r.scope,
        category: r.category,
        title: r.title
      })),
      ...guardIndex
    ],
    guardNotes: guardIndex.map(r => r.title),
    stage: scene,
    offlineRules: ordered.map(({ id, title, content }) => ({ id, title, content })),
    totalEnabledCount: rawRows.length,
    guardSlimmedCount: slimmedRows.length
  };
}

export function assembleWorkOrderBrief(
  db: DatabaseSync,
  workOrderId: string,
  options?: { origin?: string; dialect?: ModelPersonaDialect; omitOwnerAnswers?: boolean; access?: AgentContentScope; captureLayout?: (layout: BriefLayout) => void }
): AssembledWorkOrderBrief | null {
  const wo = loadWorkOrder(db, workOrderId);
  if (!wo) return null;

  const pipeline = ensureWorkOrderPipeline(db, wo);
  const progress = describePipelineProgress(pipeline, wo.status);
  const openAnnotations = loadWorkOrderRelatedAnnotations(db, wo, { onlyOpen: true, access: options?.access });

  // Rules and prompt templates must refer to the same work stage.
  const selectedRules = selectContextKnowledgeRules(db, {
    projectId: wo.project_id,
    workflowType: wo.workflow_type,
    phase: pipeline.phase,
    scene: wo.task_stage ?? deliveryRuleScene(pipeline.deliveryKind),
    taskId: progress.currentTask?.id,
    goal: wo.goal || wo.title,
    maxFullRules: 16
  });

  const quickSpec = db.prepare('SELECT doc_mode FROM requirements WHERE id=?').get(wo.requirement_id ?? '')?.doc_mode === 'quick_spec';
  const roleList = resolveTargetPromptRoles(wo, pipeline, openAnnotations.length, quickSpec, selectedRules.stage);
  const {
    project, prompts, specs, endpoints, reqRow, prdDraft, prdMilestone, pageRow, reusablePages, delegates
  } = loadWorkOrderBriefData(db, wo, roleList, options?.access);

  const showDeliveryIronRules = selectedRules.stage === 'prototype' || wo.status === 'rework';
  const task = progress.currentTask;
  const contract = formatContractSection({
    wo,
    pipeline,
    currentTaskName: progress.currentTaskName,
    currentTaskDeliverable: task?.deliverable,
    nextActionLabel: progress.nextActionLabel,
    stage: selectedRules.stage,
    coordinationText: coordinationGuidance(wo.id, task?.id ?? pipeline.tasks[0]?.id ?? ''),
    ownerDecisionsText: !options?.omitOwnerAnswers && decisionText(decisionsForOrder(db, wo.id, options?.access ?? {})),
    sources: agentSources(db, wo, options?.access),
    delegates,
    architectureContext: compileArchitectureBriefContext(db, wo.project_id, {
      endpointIds: [...deliveryEndpointIds(db, wo)],
      requirementIds: wo.requirement_id ? [wo.requirement_id] : [],
      authorized: options?.access?.canViewPrd !== false && !options?.access?.allowedRequirementIds
    })
  });

  const origin = resolveWorkbenchOrigin(db, options?.origin);
  if (pipeline.deliveryKind !== 'product') {
    const relayPrompt = formatRelayPrompt({ origin, wo, standalone: true });
    const standaloneHeader = [
      untrustedPolicy,
      contract,
      standaloneGuidance(pipeline),
      `MCP: ${origin}/mcp · get_work_order_relay(workOrderId="${wo.id}")`,
      '范围确认用 confirm_work_order_scope 记录负责人原话，提交后凭本次报告 revision 验收。'
    ].join('\n');
    const facts = [
      standaloneHeader,
      untrustedMaterial(wo.title),
      options?.access?.canViewPrd !== false && wo.brief && untrustedMaterial(wo.brief),
      workOrderReferenceText(db, wo, options?.access, true, origin),
      pipeline.deliveryReport && untrustedMaterial(JSON.stringify(pipeline.deliveryReport))
    ].filter((part): part is string => typeof part === 'string' && !!part);
    const layout: BriefLayout = { sections: [...facts, { slot: 'guards' }, { slot: 'rules' }], stage: selectedRules.stage, standalone: true };
    options?.captureLayout?.(layout);
    const fullBrief = renderBriefLayout(db, wo.project_id, layout, selectedRules);
    return {
      workOrderId: wo.id,
      projectId: wo.project_id,
      fullBrief,
      relayPrompt,
      brief: relayPrompt,
      metadata: {
        matchedPromptSlugs: [], specCount: 0, endpointCount: 0, ruleCount: selectedRules.totalEnabledCount,
        openAnnotationCount: openAnnotations.length, hasPrdDraft: false, prdConfirmedVersion: 0,
        currentPhase: pipeline.phase, currentPhaseLabel: progress.currentPhaseLabel,
        currentTaskName: progress.currentTaskName, nextActionLabel: progress.nextActionLabel, dialect: options?.dialect
      }
    };
  }

  const sections: BriefSection[] = [
    untrustedPolicy,
    contract,
    editDraftGuidance,
    '范围确认工具 confirm_work_order_scope 的 ownerConfirmation 须转录负责人明确同意制作的答复。'
  ];

  const woExt = wo as WorkOrderRow & {
    model_persona?: string;
    risk_flags_json?: string;
    rework_count?: number;
    style_probe_mode?: number;
    selected_style_entry?: string;
  };
  const effectiveRiskFlags = deliveryRiskFlags(db, wo);
  const effectiveDialect: ModelPersonaDialect =
    options?.dialect && ['auto', 'claude', 'codex', 'gemini'].includes(options.dialect)
      ? options.dialect
      : ((woExt.model_persona as ModelPersonaDialect) || 'auto');
  const reworkCount = Number(woExt.rework_count ?? 0);
  sections.push(buildWorkOrderExecutionHeader({
    policy: loadAskFirstPolicy(db, wo.project_id),
    riskFlags: effectiveRiskFlags,
    reworkCount,
    styleProbeMode: Boolean(woExt.style_probe_mode),
    selectedStyleEntry: woExt.selected_style_entry || '',
    riskMeta: projectRiskFlagMeta(db, wo.project_id)
  }));
  sections.push({ slot: 'guards' });

  const siblingChecklist = computeWorkOrderSiblingChecklist(db, wo.id).filter(
    i => !options?.access || !i.pageId || pageInScope(db, options.access, i.pageId)
  );
  const siblingMd = formatSiblingChecklistMarkdown(siblingChecklist);
  if (siblingMd) sections.push(untrustedMaterial(siblingMd));

  sections.push(formatWorkOrderHeaderSection({
    wo, project, lane: pipeline.lane, reqRow, pageRow, canViewPrd: options?.access?.canViewPrd !== false
  }));

  const strategicContext = options?.access?.canViewPrd === false || options?.access?.allowedRequirementIds
    ? null
    : compileProjectContextPack(db, wo.project_id, wo.requirement_id ?? undefined);
  if (strategicContext) sections.push(`## Strategic Context\n${strategicContext}`);

  const promptsSection = formatPromptsSection(prompts);
  if (promptsSection) sections.push(promptsSection);

  const standards = workbenchStandardsForAgents(db, {
    externalDev: String((options?.access as { actor?: string })?.actor ?? '').startsWith('mcp:fullstack:')
  });
  const projectDicts = loadProjectDictionaries(db, wo.project_id);
  const customDisplayMap = new Map(projectDicts.displayStyles.map(ds => [ds.key, ds.promptHint || ds.label]));
  const targetEndpointIds = deliveryEndpointIds(db, wo);
  const allStyleKits = loadProjectEndpointStyleKits(db, wo.project_id);
  const styleKits = targetEndpointIds.size > 0
    ? allStyleKits.filter(kit => targetEndpointIds.has(kit.endpoint.id))
    : allStyleKits;
  const uiLibs = endpoints.length > 0 ? projectUiLibraries(db, wo.project_id, targetEndpointIds) : [];
  const usageLines = uiLibs.length > 0
    ? formatPageLibraryUsage(pageLibraryUsage(db, loadBriefPageIds(db, wo, reqRow?.id, options?.access)))
    : [];
  const pinnedDesignRefs = searchDesignReferences(db, { projectId: wo.project_id, pinnedOnly: true, limit: 6 }).items;

  sections.push(formatProjectSpecsAndEndpointsSection({
    standards, customDisplayMap, endpoints, styleKits, uiLibs, usageLines,
    pinnedDesignRefs, specs, showDeliveryIronRules, reusablePages
  }));

  const referenceText = workOrderReferenceText(db, wo, options?.access, false, origin);
  if (referenceText) sections.push(referenceText);

  const projectId = project?.id ?? wo.project_id;
  const pageGraphSection = formatPageGraphSection(loadBriefPageGraphContext(db, projectId, wo, options?.access));
  if (pageGraphSection) sections.push(pageGraphSection);

  const flowContext = loadBriefFlowContext(db, projectId, reqRow?.id, options?.access);
  if (flowContext) {
    const flowsSection = formatFlowsSection(flowContext.blueprints, flowContext.reqFlows, reqRow?.code);
    if (flowsSection) sections.push(flowsSection);
  }

  sections.push({ slot: 'rules' });
  const skillsSection = formatStageSkillsSection(loadBriefStageSkills(db, selectedRules.stage, wo.project_id));
  if (skillsSection) sections.push(skillsSection);

  if (reqRow) sections.push(formatRequirementSection(reqRow, prdDraft, prdMilestone));

  const annotationsSection = formatAnnotationsSection(openAnnotations);
  if (annotationsSection) sections.push(annotationsSection);

  const openDevIssuesSection = formatOpenDevIssuesSection(loadBriefOpenDevIssues(db, wo, options?.access));
  if (openDevIssuesSection) sections.push(openDevIssuesSection);

  sections.push(`## 平台接力\n有 MCP 连接时从 ${origin}/mcp 调用 get_work_order_relay(workOrderId="${wo.id}")，核对最新进度后操作。`);
  const relayPrompt = formatRelayPrompt({ origin, wo, reqRow, pageRow, standalone: false });

  const layout: BriefLayout = { sections, stage: selectedRules.stage, standalone: false };
  options?.captureLayout?.(layout);
  const fullBrief = renderBriefLayout(db, wo.project_id, layout, selectedRules);

  return {
    workOrderId: wo.id,
    projectId: wo.project_id,
    relayPrompt,
    fullBrief,
    brief: relayPrompt,
    metadata: {
      matchedPromptSlugs: prompts.map(p => p.slug),
      specCount: specs.length,
      endpointCount: endpoints.length,
      ruleCount: selectedRules.totalEnabledCount,
      openAnnotationCount: openAnnotations.length,
      hasPrdDraft: Boolean(prdDraft),
      prdConfirmedVersion: Number(reqRow?.confirmed_version ?? 0),
      currentPhase: pipeline.phase,
      currentPhaseLabel: progress.currentPhaseLabel,
      currentTaskName: progress.currentTaskName,
      nextActionLabel: progress.nextActionLabel,
      dialect: effectiveDialect,
      riskFlags: effectiveRiskFlags,
      reworkCount,
      guardSlimmedRuleCount: selectedRules.guardSlimmedCount ?? 0
    }
  };
}
