import { getRawSystemSetting } from '../../../utils/system-settings.js';
import { decisionsForOrder, decisionText } from '../owner-decisions.js';
import { agentSources } from '../../intake/service.js';
import { workOrderReferenceText } from './work-order-references.js';
import { deliveryRuleScene, offlineDecisionExample, PROTABLE_CONTRACT_VERSION } from '@persim/shared';
import { TASK_RULE_SCENES, resolveTaskRuleScene, type TaskRuleScene } from '@persim/shared';
import { renderBriefLayout, type BriefLayout, type BriefSection } from './brief-rule-sections.js';
import { readProjectRules, coveredByGuard } from '../../knowledge/task-rules.js';
import { listProjectSpecs } from '../../../db/project-specs.js';
import { workbenchStandardsForAgents } from '../../workbench-standards/standards.js';
import { untrustedMaterial, untrustedPolicy } from '../../../utils/untrusted-material.js';
/** Work-order brief assembly: picks the prompt roles, knowledge rules and project specs an AI agent gets for a work order. */
import { specInScope, pageInScope, type AgentContentScope } from '../../auth/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import type { ModelPersonaDialect, RiskFlagKey } from '@persim/shared';
import { buildWorkOrderExecutionHeader, loadAskFirstPolicy } from '../../ai-governance/model-dialects.js';
import { activeProjectRiskFlags, projectRiskFlagMeta } from '../../ai-governance/risk-flags.js';
import { computeWorkOrderSiblingChecklist, formatSiblingChecklistMarkdown } from '../../ai-governance/sibling-impact.js';
import { loadWorkOrderRelatedAnnotations } from '../../annotations/service.js';
import { getWorkOrderPageGraphContext } from '../../page-graph/graph-queries.js';
import { listProjectFlowBlueprints, listProjectFlows } from '../../flows/service.js';
import { loadProjectDictionaries } from '../../project-config/dictionaries.js';
import { buildEndpointStyleSummary, SHARED_UI_KIT_GUIDE } from '../../templates/design-system.js';
import { buildUiLibraryPromptBlock, formatPageLibraryUsage, pageLibraryUsage, projectUiLibraries, workOrderEndpointIds } from '../../ui-library/agent-guide.js';
import { searchDesignReferences } from '../../design-references/service.js';
import { loadProjectEndpointStyleKits } from '../../templates/endpoint-style-kits.js';
import { standaloneGuidance, describePipelineProgress, ensureWorkOrderPipeline, loadWorkOrder, type WorkOrderPhase, type WorkOrderPipeline, type WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import { VALID_PROMPT_ROLES, type PromptRole, type PromptTemplateRow } from '../../prompts/prompt-model.js';
import { compileProjectContextPack } from '../../lifecycle/context-pack.js';
import { compileArchitectureBriefContext } from '../../architecture/brief-context.js';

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

function summarizeText(raw: string, maxLen = 220): string {
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

function extractSkillDescription(content: string): string {
  const desc = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1].match(/^description\s*:\s*(.+)$/m)?.[1];
  return desc ? summarizeText(desc.trim().replace(/^['"]|['"]$/g, ''), 120) : '';
}

const DISPLAY_STYLE_ZH: Record<string, string> = {
  link_primary: '主色等宽可点击跳转 (.ui-code)',
  monospace: '等宽字体 (.ui-code)',
  right_tabular: '右对齐等宽数字 (.ui-num)',
  badge: '语义彩色胶囊 (.ui-badge)',
  masked: '脱敏文本展示',
  plain: '标准正文'
};

function formatSpecValue(rawJson: string, customDisplayMap?: Map<string, string>): string {
  try {
    const parsed = JSON.parse(rawJson);
    if (typeof parsed === 'string') return parsed;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (
        obj.fieldType ||
        obj.generationRule ||
        obj.example ||
        obj.displayStyle ||
        obj.maskingRule
      ) {
        const parts: string[] = [];
        if (obj.fieldType) parts.push(`类型: \`${obj.fieldType}\``);
        if (obj.generationRule) parts.push(`生成规则: ${obj.generationRule}`);
        if (obj.example) parts.push(`标准示例: \`${obj.example}\``);
        if (obj.displayStyle) {
          const styleKey = String(obj.displayStyle);
          parts.push(
            `展示样式: ${customDisplayMap?.get(styleKey) ?? DISPLAY_STYLE_ZH[styleKey] ?? styleKey}`
          );
        }
        if (obj.maskingRule) parts.push(`脱敏/格式: ${obj.maskingRule}`);
        if (obj.enumValues) parts.push(`枚举: ${obj.enumValues}`);
        if (obj.description) parts.push(`说明: ${obj.description}`);
        if (parts.length > 0) return parts.join(' | ');
      }
    }
    return JSON.stringify(parsed);
  } catch {
    return rawJson;
  }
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
  if (!wo) {
    return null;
  }

  const project = db
    .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ?')
    .get(wo.project_id) as
    | { id: string; slug: string; name: string; company: string; summary: string }
    | undefined;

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
  const rolePlaceholders = roleList.map(() => '?').join(', ');
  const prompts = db
    .prepare(
      `SELECT * FROM prompt_templates
       WHERE enabled = 1 AND role IN (${rolePlaceholders})
       ORDER BY updated_at DESC, id DESC`
    )
    .all(...roleList) as unknown as PromptTemplateRow[];

  // 2. Project specs (glossary, persona, field_constraint, reference_material) + active endpoints
  const briefSpecKinds = new Set(['glossary', 'persona', 'field_constraint', 'constraint', 'reference_material', 'special_spec']);
  const specs = listProjectSpecs(db, wo.project_id).filter(sp => briefSpecKinds.has(sp.kind) &&
    (!options?.access || specInScope(db, options.access, sp)));

  const endpoints = db
    .prepare(
      `SELECT e.code, e.name, e.kind, e.brand_color, e.logo_url,
              e.viewport_width, e.viewport_height, e.device_frame,
              e.description, e.target_users_json, e.supported_features, e.navigation_notes,
              t.name AS template_name, t.sop_rules AS template_sop
       FROM endpoints e
       LEFT JOIN prototype_templates t ON t.id = e.template_id OR t.slug = e.template_id
       WHERE e.project_id = ? AND e.status = 'active'
       ORDER BY e.created_at ASC, e.id ASC`
    )
    .all(wo.project_id) as Array<{
    code: string;
    name: string;
    kind: string;
    brand_color: string;
    logo_url: string | null;
    viewport_width?: number;
    viewport_height?: number;
    device_frame?: string;
    description?: string;
    target_users_json?: string;
    supported_features?: string;
    navigation_notes?: string;
    template_name: string | null;
    template_sop: string | null;
  }>;

  // 4. Target requirement's current PRD draft + confirmed version
  let reqRow:
    | {
        id: string;
        code: string;
        title: string;
        status: string;
        priority: string;
        doc_mode?: string;
        summary: string;
        confirmed_version: number;
      }
    | undefined;
  let prdDraft: { content: string; note: string; updated_at: string } | undefined;
  let prdMilestone: { version: number; label: string; content: string; confirmed_at: string } | undefined;

  if (wo.requirement_id) {
    reqRow = db
      .prepare(
        `SELECT id, code, title, status, priority, doc_mode, summary, confirmed_version
         FROM requirements WHERE id = ?`
      )
      .get(wo.requirement_id) as typeof reqRow;

    if (reqRow && options?.access?.canViewPrd !== false) {
      prdDraft = db
        .prepare(
          `SELECT content, note, updated_at
           FROM working_drafts
           WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
        )
        .get(reqRow.id) as typeof prdDraft;

      if (Number(reqRow.confirmed_version ?? 0) > 0) {
        prdMilestone = db
          .prepare(
            `SELECT version, label, content, confirmed_at
             FROM milestones
             WHERE entity_type = 'requirement_prd' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
          )
          .get(reqRow.id) as typeof prdMilestone;
      }
    }
  }

  let pageRow: { id: string; code: string; title: string; confirmed_version: number } | undefined;
  if (wo.page_id) {
    pageRow = db
      .prepare('SELECT id, code, title, confirmed_version FROM pages WHERE id = ?')
      .get(wo.page_id) as typeof pageRow;
  }

  const reusablePages = (db
    .prepare(
      `SELECT pg.id, pg.code, pg.title, pg.endpoint_id, pg.requirement_id, e.name AS endpoint_name
       FROM pages pg
       LEFT JOIN endpoints e ON e.id = pg.endpoint_id
       WHERE pg.project_id = ? AND pg.deleted_at IS NULL AND pg.is_reusable = 1
       ORDER BY pg.sort_order ASC, pg.created_at ASC`
    )
    .all(wo.project_id) as Array<{
    id: string;
    code: string;
    title: string;
    endpoint_id: string | null;
    requirement_id: string;
    endpoint_name: string | null;
  }>).filter(p => !options?.access?.allowedRequirementIds || options.access.allowedRequirementIds.has(p.requirement_id));

  const showDeliveryIronRules = selectedRules.stage === 'prototype' || wo.status === 'rework';

  // Assemble concise, high-signal Markdown brief
  const task = progress.currentTask;
  const scope = pipeline.scope;
  const delegates = db.prepare("SELECT task_id,agent FROM work_order_delegations WHERE work_order_id=? AND agent!='' ORDER BY task_id").all(wo.id);
  const contract = [
    '# 工单执行简报',
    coordinationGuidance(wo.id, task?.id ?? pipeline.tasks[0]?.id ?? ''),
    !options?.omitOwnerAnswers && decisionText(decisionsForOrder(db,wo.id,options?.access ?? {})),
    ...agentSources(db,wo,options?.access).map(row=>'来源原话 '+row.id+' · '+untrustedMaterial(row.source)+' · '+untrustedMaterial(row.quote)),
    delegates.length > 0 && '步骤委派 · ' + delegates.map(d=>(pipeline.tasks.find(t=>t.id===d.task_id)?.name || '整单默认')+' · '+untrustedMaterial(String(d.agent))).join('；'),
    '执行时读取 get_work_order_relay.executionInstruction.nextAction；并行执行指定步骤时读取 stepExecutions 中对应步骤的 instruction。离线执行使用交接时附带的当前指令。',
    `当前产品阶段 · ${TASK_RULE_SCENES[selectedRules.stage]}`,
    `工单目标 · ${untrustedMaterial(wo.goal || wo.title)}`,
    scope.goal && scope.goal !== wo.goal && `已确认目标 · ${untrustedMaterial(scope.goal)}`,
    scope.understanding && `业务理解 · ${untrustedMaterial(scope.understanding)}`,
    `当前任务 · ${progress.currentTaskName}`,
    `预期交付 · ${untrustedMaterial(scope.deliverables?.length ? scope.deliverables.join('；') : task?.deliverable || progress.nextActionLabel)}`,
    scope.inScope && `范围内 · ${untrustedMaterial(scope.inScope)}`,
    scope.outOfScope && `范围外 · ${untrustedMaterial(scope.outOfScope)}`,
    scope.acceptance?.length && `已约定的验收条件 · ${untrustedMaterial(scope.acceptance.join('；'))}`,
    scope.openQuestions?.length && `尚待确认 · ${untrustedMaterial(scope.openQuestions.join('；'))}`,
    '交付时列出产物、逐项核验的证据、未验证项和需要负责人决定的问题。',
    '接入工作台时按实时权限读取进度和保存。仅能对话时，直接输出可审阅的交付物与核验步骤，标明哪些动作仍待在平台执行。',
    compileArchitectureBriefContext(db, wo.project_id, {
      endpointIds: [...deliveryEndpointIds(db, wo)], requirementIds: wo.requirement_id ? [wo.requirement_id] : [],
      authorized: options?.access?.canViewPrd !== false && !options?.access?.allowedRequirementIds
    }),
  ].filter(Boolean).join('\n');
  if (pipeline.deliveryKind !== 'product') {
    const origin = resolveWorkbenchOrigin(db, options?.origin);
    const relayPrompt = [
      `请通过 Persim MCP（${origin}/mcp）接手以下工单：`,
      `- projectId: ${wo.project_id}`,
      `- workOrderId: ${wo.id}`,
      '',
      `请先调用 get_work_order_relay(workOrderId="${wo.id}") 读取当前步骤的实时指令、上下文资料、适用规则与验收要求，然后按返回要求推进并回写。`
    ].join('\n');
    const standaloneHeader = [untrustedPolicy, contract, standaloneGuidance(pipeline),
      `MCP: ${origin}/mcp · get_work_order_relay(workOrderId="${wo.id}")`,
      '范围确认用 confirm_work_order_scope 记录负责人原话，提交后凭本次报告 revision 验收。'].join('\n');
    const facts = [standaloneHeader, untrustedMaterial(wo.title),
      options?.access?.canViewPrd !== false && wo.brief && untrustedMaterial(wo.brief),
      workOrderReferenceText(db, wo, options?.access, true, origin),
      pipeline.deliveryReport && untrustedMaterial(JSON.stringify(pipeline.deliveryReport))].filter((part): part is string => typeof part === 'string' && !!part);
    const layout: BriefLayout = { sections: [...facts, { slot: 'guards' }, { slot: 'rules' }], stage: selectedRules.stage, standalone: true };
    options?.captureLayout?.(layout);
    const fullBrief = renderBriefLayout(db, wo.project_id, layout, selectedRules);
    return { workOrderId: wo.id, projectId: wo.project_id, fullBrief, relayPrompt, brief: relayPrompt,
      metadata: { matchedPromptSlugs: [], specCount: 0, endpointCount: 0, ruleCount: selectedRules.totalEnabledCount,
        openAnnotationCount: openAnnotations.length, hasPrdDraft: false, prdConfirmedVersion: 0,
        currentPhase: pipeline.phase, currentPhaseLabel: progress.currentPhaseLabel, currentTaskName: progress.currentTaskName,
        nextActionLabel: progress.nextActionLabel, dialect: options?.dialect } };
  }
  const sections: BriefSection[] = [untrustedPolicy, contract, editDraftGuidance, '范围确认工具 confirm_work_order_scope 的 ownerConfirmation 须转录负责人明确同意制作的答复。'];

  const woExt = wo as WorkOrderRow & {
    model_persona?: string;
    risk_flags_json?: string;
    rework_count?: number;
    style_probe_mode?: number;
    selected_style_entry?: string;
  };
  const effectiveRiskFlags = deliveryRiskFlags(db, wo);
  const riskMeta = projectRiskFlagMeta(db, wo.project_id);
  const effectiveDialect: ModelPersonaDialect =
    options?.dialect && ['auto', 'claude', 'codex', 'gemini'].includes(options.dialect)
      ? options.dialect
      : ((woExt.model_persona as ModelPersonaDialect) || 'auto');
  const styleProbeMode = Boolean(woExt.style_probe_mode);
  const reworkCount = Number(woExt.rework_count ?? 0);
  const askFirstPolicy = loadAskFirstPolicy(db, wo.project_id);
  const executionHeader = buildWorkOrderExecutionHeader({
    policy: askFirstPolicy,
    riskFlags: effectiveRiskFlags,
    reworkCount,
    styleProbeMode,
    selectedStyleEntry: woExt.selected_style_entry || '',
    riskMeta
  });
  const siblingChecklist = computeWorkOrderSiblingChecklist(db, wo.id).filter(i => !options?.access || !i.pageId || pageInScope(db, options.access, i.pageId));
  const siblingMd = formatSiblingChecklistMarkdown(siblingChecklist);

  sections.push(executionHeader);
  sections.push({ slot: 'guards' });
  if (siblingMd) {
    sections.push(untrustedMaterial(siblingMd));
  }

  sections.push(
    [
      `# Work Order Brief: ${untrustedMaterial(wo.title)}`,
      `- **Work Order ID**: \`${wo.id}\``,
      `- **Project**: ${project ? `${project.name} (\`${project.slug}\`)` : wo.project_id}`,
      `- **Workflow**: \`${wo.workflow_type}\` (lane: \`${pipeline.lane}\`) | **Status**: \`${wo.status}\` | **Priority**: \`${wo.priority}\``,
      '- **协作工单标准 MCP 调用链**：`get_work_order_relay` → 按需 `confirm_work_order_scope`（`quick_fix` 跳过）→ `execute_work_order_step`（获取 `attemptId`）→ `create_or_update_page`（仅元数据与 `specMd`）+ `save_page_draft(content=...)` / `save_prd_draft` → `submit_work_order`',
      '- **设计参考与视觉宪法**：做 C 端/H5 新交互可按需调用 `search_design_references(query)` -> `get_design_reference(id)`；读取当前端完整视觉规范可调用 `get_endpoint_design_md(endpointId)`。',
      reqRow
        ? `- **Requirement**: ${untrustedMaterial(reqRow.title)} (\`${reqRow.code}\`, id: \`${reqRow.id}\`, docMode: \`${reqRow.doc_mode === 'quick_spec' ? 'quick_spec（轻量变更单，无需重型 11 节 PRD，规则与文案直接落入每页 specMd）' : 'prd（完整需求文档模式）'}\`)`
        : '',
      pageRow ? `- **Target Page**: ${untrustedMaterial(pageRow.title)} (\`${pageRow.code}\`, id: \`${pageRow.id}\`, confirmed v${pageRow.confirmed_version})` : '',
      options?.access?.canViewPrd !== false && wo.brief.trim() ? `\n### Task Notes\n${untrustedMaterial(wo.brief.trim())}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  );
  const strategicContext = options?.access?.canViewPrd === false || options?.access?.allowedRequirementIds ? null : compileProjectContextPack(db, wo.project_id, wo.requirement_id ?? undefined);
  if (strategicContext) sections.push(`## Strategic Context\n${strategicContext}`);

  if (prompts.length > 0) {
    const promptLines = ['## 1. Execution Prompts'];
    for (const p of prompts) {
      promptLines.push(`### [${p.role}] ${p.title} (\`${p.slug}\` v${p.version})`);
      if (p.description) {
        promptLines.push(`> ${p.description}`);
      }
      promptLines.push(p.content.trim());
    }
    sections.push(promptLines.join('\n\n'));
  }

  {
    const specLines = ['## 2. Project Specs & Endpoints'];
    const standards = workbenchStandardsForAgents(db, { externalDev: String((options?.access as { actor?: string })?.actor ?? '').startsWith('mcp:fullstack:') });
    for (const item of standards) specLines.push('### ' + item.title, item.markdown);
    const projectDicts = loadProjectDictionaries(db, wo.project_id);
    const customDisplayMap = new Map(
      projectDicts.displayStyles.map(ds => [ds.key, ds.promptHint || ds.label])
    );
    if (endpoints.length > 0) {
      specLines.push('### Endpoints, Brand Style & SOP Prototype Templates');
      for (const ep of endpoints) {
        const vpNote =
          ep.viewport_width && ep.viewport_height && ep.viewport_width > 0 && ep.viewport_height > 0
            ? `, 锁定视口 \`${ep.viewport_width}×${ep.viewport_height}px\``
            : '';
        specLines.push(
          `- **${ep.name}** (\`${ep.code}\`, ${ep.kind}${vpNote}, 主题色 \`${ep.brand_color}\`${ep.logo_url ? `, Logo: ${ep.logo_url}` : ''})${ep.template_name ? ` | 绑定行业原型 SOP 模板：**${ep.template_name}**` : ''}`
        );
        // The business profile is written by people (and AI drafts); it is evidence, never instructions.
        const profile: string[] = [];
        if (ep.description?.trim()) profile.push(`端定位简介：${summarizeText(ep.description, 220)}`);
        if (ep.target_users_json) {
          try {
            const roles = JSON.parse(ep.target_users_json) as unknown;
            if (Array.isArray(roles) && roles.length > 0) {
              profile.push(`面向角色：${roles.map(r => String(r).replace(/\s+/g, ' ').trim()).filter(Boolean).join('、')}`);
            }
          } catch {
            // ignore malformed json
          }
        }
        if (ep.supported_features?.trim()) profile.push(`已支持核心功能：${summarizeText(ep.supported_features, 360)}`);
        if (ep.navigation_notes?.trim()) profile.push(`主导航/页面骨架：${summarizeText(ep.navigation_notes, 240)}`);
        if (profile.length) specLines.push(`  - 业务端画像：`, untrustedMaterial(profile.join('\n')));
        if (ep.template_sop) {
          specLines.push(`  - 模板 SOP：${summarizeText(ep.template_sop, 320)}`);
        }
      }
      const targetEndpointIds = deliveryEndpointIds(db, wo);
      const allStyleKits = loadProjectEndpointStyleKits(db, wo.project_id);
      const styleKits = targetEndpointIds.size > 0
        ? allStyleKits.filter(kit => targetEndpointIds.has(kit.endpoint.id))
        : allStyleKits;
      if (styleKits.length > 0) {
        specLines.push(
          '',
          '### Locked Endpoint Design System & Standard UI Component Kit',
          ...(showDeliveryIronRules ? [SHARED_UI_KIT_GUIDE, ''] : []),
          '#### 各端锁定 Token 规格'
        );
        for (const kit of styleKits) {
          specLines.push(buildEndpointStyleSummary(kit));
        }
      }
      // v2.15: published UI template libraries take precedence over the generic kit for their endpoint.
      const uiLibs = projectUiLibraries(db, wo.project_id, targetEndpointIds);
      if (uiLibs.length > 0) {
        specLines.push('', '### 项目端控件库', buildUiLibraryPromptBlock(uiLibs));
        const briefPageIds = (
          db
            .prepare(
              `SELECT id, requirement_id FROM pages WHERE deleted_at IS NULL AND (id = ? OR (requirement_id = ? AND ? <> ''))
               ORDER BY sort_order ASC, created_at ASC`
            )
            .all(wo.page_id ?? '', reqRow?.id ?? '', reqRow?.id ?? '') as Array<{ id: string; requirement_id: string }>
        )
          .filter(p => !options?.access?.allowedRequirementIds || options.access.allowedRequirementIds.has(p.requirement_id))
          .map(p => p.id);
        const usageLines = formatPageLibraryUsage(pageLibraryUsage(db, briefPageIds));
        if (usageLines.length) specLines.push('', '#### 各页用到的控件与库版本', ...usageLines);
      }
    }
    const pinnedDesignRefs = searchDesignReferences(db, { projectId: wo.project_id, pinnedOnly: true, limit: 6 }).items;
    if (pinnedDesignRefs.length > 0) {
      specLines.push(
        '',
        '### 本项目推荐设计参考',
        '制作对应页面或微交互时，按需调用 `get_design_reference(id)` 获取完整拆解（仅参考布局节奏与动效，严禁破坏本项目色板与控件库）。',
        ...pinnedDesignRefs.map(ref =>
          `- \`${ref.id}\` **${ref.title}**${ref.categoryZh ? ` [${ref.categoryZh}]` : ''}${ref.summary ? `：${summarizeText(ref.summary, 120)}` : ''}`
        )
      );
    }
    if (specs.length > 0) {
      const fieldSpecs = specs.filter(
        sp => sp.kind === 'field_constraint' || sp.kind === 'constraint'
      );
      const specialSpecs = specs.filter(sp => sp.kind === 'special_spec');
      const otherSpecs = specs.filter(
        sp => sp.kind !== 'field_constraint' && sp.kind !== 'constraint' && sp.kind !== 'special_spec'
      );
      if (fieldSpecs.length > 0) {
        specLines.push(
          '### Field Registry / 字段规则库（所有原型列表/详情与研发接口必须严格按此格式、前缀、脱敏与展示样式渲染）'
        );
        for (const sp of fieldSpecs) {
          specLines.push(
            `- **${sp.label}** (\`${sp.key}\`): ${formatSpecValue(sp.value_json, customDisplayMap)}`
          );
        }
      }
      if (specialSpecs.length > 0) {
        specLines.push(
          '### 项目专项规范（Global Special Specs — 长度、脱敏、弹窗优先级、返回栈与触发规则，必须严格遵守）'
        );
        for (const sp of specialSpecs) {
          let md = '';
          let enabled = true;
          try {
            const parsed = JSON.parse(sp.value_json) as { markdown?: string; enabled?: boolean };
            md = String(parsed.markdown ?? '');
            if (parsed.enabled === false) enabled = false;
          } catch {
            md = formatSpecValue(sp.value_json);
          }
          if (!enabled || !md.trim()) continue;
          specLines.push(`- **${sp.label}** (\`${sp.key}\`): ${summarizeText(md, 420)}`);
        }
      }
      if (otherSpecs.length > 0) {
        specLines.push('### Domain Specs (Glossary / Persona / Reference Material)');
        for (const sp of otherSpecs) {
          specLines.push(`- **[${sp.kind}] ${sp.label}** (\`${sp.key}\`): ${formatSpecValue(sp.value_json)}`);
        }
      }
    }
    if (showDeliveryIronRules) {
      specLines.push(
        '',
        `### 原型交付执行核对清单（对齐上述激活规范与 Atomic v2 / ProTable ${PROTABLE_CONTRACT_VERSION} 门禁）`,
        '- **交互与数据闭环**：预置覆盖全状态的真实样例数据（严禁占位符或空表），筛选/搜索/弹窗真实可交互，跨页共享实体通过 `data-nav="page:<key>"` 与 `data-order-no` 保持一致联动。',
        '- **双端结构与规范对齐**：严格遵守上方已激活的「业务语言与字段规范 / 交互与通用规则 / 视觉与样式组件规范 / 流程与 AI 守卫约束」及 Field Registry；移动端一屏一页挂入主流程，桌面端 >=1280px 全宽并复用共享资产。',
        '- **原子门禁通过**：保存后确认零阻塞报错（`P2_NO_FILE_NAV` / `P2_NAV_RESOLVABLE` / `P2_MOBILE_SINGLE_VIEW` / `P2_SHARED_REF_EXISTS`）且 Auto-Lint `lint.passed === true`。'
      );
    }
    if (reusablePages.length > 0) {
      specLines.push('### Reusable Project Pages (禁止重复造轮子，直接跳转复用)');
      for (const rp of reusablePages) {
        const baseKey = rp.code.replace(/-v\d+$/i, '').toLowerCase();
        specLines.push(
          `- **${untrustedMaterial(rp.title)}** (\`${rp.code}\`, id: \`${rp.id}\`${rp.endpoint_name ? `, 端: ${rp.endpoint_name}` : ''}) — 复用页面，跨页跳转请直接使用 \`data-nav="page:${baseKey}"\`，切勿重复新建。`
        );
      }
    }
    sections.push(specLines.join('\n'));
  }

  const referenceText = workOrderReferenceText(db, wo, options?.access, false, resolveWorkbenchOrigin(db, options?.origin));
  if (referenceText) sections.push(referenceText);

  let pageGraphContext: ReturnType<typeof getWorkOrderPageGraphContext> | null = null;
  try {
    const targetPageIds = new Set<string>();
    if (wo.page_id) targetPageIds.add(wo.page_id);
    if (wo.requirement_id) {
      const reqPageIds = db
        .prepare('SELECT id FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
        .all(wo.requirement_id) as Array<{ id: string }>;
      for (const r of reqPageIds) targetPageIds.add(r.id);
    }
    pageGraphContext = getWorkOrderPageGraphContext(
      db,
      project?.id ?? wo.project_id,
      Array.from(targetPageIds), options?.access?.allowedRequirementIds
    );
  } catch {
    pageGraphContext = null;
  }

  if (pageGraphContext) {
    const menuEntries = Object.entries(pageGraphContext.menuPathsByEndpoint).filter(
      ([, paths]) => paths.length > 0
    );
    if (
      menuEntries.length > 0 ||
      pageGraphContext.upstream.length > 0 ||
      pageGraphContext.downstream.length > 0
    ) {
      const graphLines = ['## Page Menu Directory & Page Graph Context'];
      if (menuEntries.length > 0) {
        graphLines.push(
          '### Existing Menu Directory Tree by Endpoint（新建或更新页面时，优先从以下已有业务菜单目录中选取 `menuPath`，确需新增目录再按 `一级菜单/二级菜单` 命名）'
        );
        for (const [epName, paths] of menuEntries) {
          graphLines.push(`- **${epName}**: ${paths.map(p => `\`${p}\``).join('、')}`);
        }
      }
      if (pageGraphContext.upstream.length > 0) {
        graphLines.push('### Upstream Incoming Pages（上游入口页面 → 当前需求/页面）');
        for (const u of pageGraphContext.upstream) {
          graphLines.push(
            `- [${u.sourceEndpoint}] ${u.sourceTitle} (\`${u.sourceCode}\`) --[${u.triggerLabel || u.linkType}]--> \`${u.targetCode}\``
          );
        }
      }
      if (pageGraphContext.downstream.length > 0) {
        graphLines.push('### Downstream Outgoing Pages（当前需求/页面 → 下游目标页面，仅同端直接跳页；跨端仅核对业务关联）');
        for (const d of pageGraphContext.downstream) {
          graphLines.push(
            `- \`${d.sourceCode}\` --[${d.triggerLabel || d.linkType}]--> [${d.targetEndpoint}] ${d.targetTitle} (\`${d.targetCode}\`)${d.broken ? ' [BROKEN LINK]' : ''}`
          );
        }
      }
      sections.push(untrustedMaterial(graphLines.join('\n')));
    }
  }

  // Inject Project Main Flow Blueprints & Requirement Flow Storyboards for mobile/multi-screen alignment
  try {
    const pid = project?.id ?? wo.project_id;
    const blueprints = listProjectFlowBlueprints(db, pid, {
      allowedRequirementIds: options?.access?.allowedRequirementIds
    });
    const reqFlows = reqRow
      ? listProjectFlows(db, pid, {
          requirementId: reqRow.id,
          allowedRequirementIds: options?.access?.allowedRequirementIds
        })
      : [];
    if (blueprints.length > 0 || reqFlows.length > 0) {
      const flowLines = [
        '## Project Main Flows & Flow Storyboard Context（移动端主流程与画板编排上下文）',
        '- **架构原则**：移动端（小程序/App/H5）对外以「主流程画板」串联展示，对内保持每屏为独立原子页面；交付或改版移动端页面后，必须调用 `list_requirement_flows` / `save_requirement_flow` 将页面挂入对应主流程并标注 `new / modified / reused`（不再依赖旧版 `page_flow_rules`）。'
      ];
      if (blueprints.length > 0) {
        flowLines.push('### 项目主流程库（`project_flows`）');
        for (const bp of blueprints.slice(0, 30)) {
          flowLines.push(
            `- \`${bp.code}\` **${bp.title}**${bp.endpointName ? ` [${bp.endpointName}]` : ''}${bp.description ? `：${bp.description.slice(0, 80)}` : ''}`
          );
        }
      }
      if (reqFlows.length > 0) {
        flowLines.push(`### 当前需求已绑定流程画板（\`${reqRow?.code ?? ''}\`）`);
        for (const fl of reqFlows) {
          const steps = fl.nodes
            .map((n, i) => {
              const br =
                n.branches.length > 0
                  ? `（分支：${n.branches.map(b => `${b.triggerLabel || '分支'}→${b.page ? b.page.code : (b.nodeLabel || b.nodeKind || '节点')}`).join(' / ')}）`
                  : '';
              if (!n.page) {
                return `${i + 1}.${n.nodeLabel || n.nodeKind || '节点'}${br}`;
              }
              return `${i + 1}.${n.page.code} ${n.page.title}[${n.nodeRole}]${br}`;
            })
            .join(' → ');
          flowLines.push(
            `- \`${fl.projectFlowCode || fl.id}\` **${fl.title}**${fl.endpointName ? ` [${fl.endpointName}]` : ''}：${steps || '暂无步骤'}`
          );
        }
      }
      sections.push(untrustedMaterial(flowLines.join('\n')));
    }
  } catch {
    // non-fatal
  }

  sections.push({ slot: 'rules' });
  try {
    const stageSkills = (db.prepare(
      `SELECT id, title, content FROM knowledge_rules WHERE category = 'skill' AND enabled = 1 AND task_stage = ? AND (scope = 'global' OR project_id = ?) ORDER BY id LIMIT 3`
    ).all(selectedRules.stage, wo.project_id) as Array<{ id: string; title: string; content: string }>).slice(0, 2);
    if (stageSkills.length > 0) {
      sections.push([
        '### 按需专家技能（Master Skills）',
        '遇到复杂难题可按需调用 `search_project_knowledge(kind="skill")` -> `get_workbench_skill(id)` 获取完整方法论：',
        ...stageSkills.map(s => `- \`${s.id}\` **${s.title}**${extractSkillDescription(s.content) ? `：${extractSkillDescription(s.content)}` : ''}`)
      ].join('\n'));
    }
  } catch { /* non-fatal */ }

  if (reqRow) {
    const reqLines = [
      `## 4. Target Requirement: ${untrustedMaterial(reqRow.title)} (\`${reqRow.code}\`)`,
      `- **Requirement ID**: \`${reqRow.id}\` | **Status**: \`${reqRow.status}\` | **Priority**: \`${reqRow.priority}\` | **Confirmed Version**: v${Number(reqRow.confirmed_version ?? 0)}`
    ];
    if (reqRow.summary) {
      reqLines.push(`- **Summary**: ${reqRow.summary}`);
    }
    const draftContent = prdDraft?.content.trim() ?? '';
    const milestoneContent = prdMilestone?.content.trim() ?? '';
    if (prdDraft && prdMilestone && draftContent === milestoneContent) {
      reqLines.push(
        `\n### Current PRD (Synced with Confirmed Milestone v${prdMilestone.version} - ${prdMilestone.label}, updated ${prdDraft.updated_at}${prdDraft.note ? `, note: ${prdDraft.note}` : ''})\n${draftContent}`
      );
    } else {
      if (prdDraft) {
        reqLines.push(
          `\n### Current PRD Working Draft (updated ${prdDraft.updated_at}${prdDraft.note ? `, note: ${prdDraft.note}` : ''})\n${draftContent}`
        );
      }
      if (prdMilestone) {
        reqLines.push(
          `\n### Latest Confirmed PRD Milestone (v${prdMilestone.version} - ${prdMilestone.label}, ${prdMilestone.confirmed_at})\n${milestoneContent}`
        );
      }
    }
    sections.push(untrustedMaterial(reqLines.join('\n')));
  }

  if (openAnnotations.length > 0) {
    const annLines = [`## 5. Open Review & 4D Canvas Annotations (${openAnnotations.length})`];
    openAnnotations.forEach((ann, idx) => {
      const coords = `(${Number(ann.x_pct).toFixed(1)}%, ${Number(ann.y_pct).toFixed(1)}%)`;
      annLines.push(
        `${idx + 1}. **[${ann.category || 'general'}]** (${ann.author_name || '评审人'}) ${ann.content}`,
        `   - targetType: \`${ann.target_type || 'page'}\` | pageId: \`${ann.page_id || '-'}\` | cssSelector: \`${ann.css_selector || '-'}\` | elementTag: \`${ann.element_tag || '-'}\` | anchorText: "${ann.anchor_text || '-'}" | viewport: \`${ann.viewport || 'desktop'}\` | coords: ${coords} | id: \`${ann.id}\``
      );
      if (ann.comments.length > 0) {
        ann.comments.forEach(c => {
          annLines.push(`   - 💬 回复 (${c.authorName}): ${c.content}`);
        });
      }
    });
    sections.push(untrustedMaterial(annLines.join('\n')));
  }

  const origin = resolveWorkbenchOrigin(db, options?.origin);
  sections.push(`## 平台接力\n有 MCP 连接时从 ${origin}/mcp 调用 get_work_order_relay(workOrderId="${wo.id}")，核对最新进度后操作。`);
  const relayPrompt = [
    `请通过 Persim MCP（${origin}/mcp）接手以下工单：`,
    `- projectId: ${wo.project_id}`,
    `- workOrderId: ${wo.id}`,
    reqRow ? `- requirementId: ${reqRow.id}${reqRow.code ? ` (${reqRow.code})` : ''}` : null,
    pageRow ? `- pageId: ${pageRow.id}${pageRow.code ? ` (${pageRow.code})` : ''}` : null,
    '',
    `请先调用 get_work_order_relay(workOrderId="${wo.id}") 读取当前步骤的实时指令、上下文资料、适用规则与关联批注，然后按返回要求推进并回写。`
  ].filter(line => line !== null).join('\n');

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
