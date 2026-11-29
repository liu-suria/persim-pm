import { deliveryRuleScene } from '@persim/shared';
import { TASK_RULE_SCENES, resolveTaskRuleScene, type TaskRuleScene } from '@persim/shared';
import { readProjectRules, coveredByGuard, projectGuardHints } from '../knowledge/task-rules.js';
import { listProjectSpecs } from '../../db/project-specs.js';
import { workbenchStandardsForAgents } from '../workbench-standards/standards.js';
import { untrustedMaterial, untrustedPolicy } from './untrusted.js';
/** Work-order brief assembly: picks the prompt roles, knowledge rules and project specs an AI agent gets for a work order. */
import { specInScope, pageInScope, type AgentContentScope } from '../dev-collab/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import type { ModelPersonaDialect, RiskFlagKey } from '@persim/shared';
import { buildWorkOrderExecutionHeader, loadAskFirstPolicy } from '../ai-governance/model-dialects.js';
import { activeProjectRiskFlags, projectRiskFlagMeta } from '../ai-governance/risk-flags.js';
import { computeWorkOrderSiblingChecklist, formatSiblingChecklistMarkdown } from '../ai-governance/sibling-impact.js';
import { loadWorkOrderRelatedAnnotations } from '../annotations/routes.js';
import { getWorkOrderPageGraphContext } from '../page-graph/service.js';
import { loadProjectDictionaries } from '../project-config/dictionaries.js';
import { buildEndpointStyleSummary, SHARED_UI_KIT_GUIDE } from '../templates/design-system.js';
import { buildUiLibraryPromptBlock, formatPageLibraryUsage, pageLibraryUsage, projectUiLibraries, workOrderEndpointIds } from '../ui-library/agent-guide.js';
import { loadProjectEndpointStyleKits } from '../templates/endpoint-style-kits.js';
import { standaloneGuidance, describePipelineProgress, ensureWorkOrderPipeline, type WorkOrderPhase, type WorkOrderPipeline, type WorkOrderRow } from '../work-orders/work-order-pipeline.js';
import { VALID_PROMPT_ROLES, type PromptRole, type PromptTemplateRow } from './prompt-model.js';

export const editDraftGuidance = '关联清单供核对，范围外变更需另行授权。修改已有草稿前调用 get_working_draft，基于返回正文编辑，并在保存时传入 expectedRevision 和本次 workOrderId。遇到 409 请重读、合并并重新核对。';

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

export function summarizeText(raw: string, maxLen = 220): string {
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

export const DISPLAY_STYLE_ZH: Record<string, string> = {
  link_primary: '主色等宽可点击跳转 (.ui-code)',
  monospace: '等宽字体 (.ui-code)',
  right_tabular: '右对齐等宽数字 (.ui-num)',
  badge: '语义彩色胶囊 (.ui-badge)',
  masked: '脱敏文本展示',
  plain: '标准正文'
};

export function formatSpecValue(rawJson: string, customDisplayMap?: Map<string, string>): string {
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
    const row = db
      .prepare("SELECT value FROM system_settings WHERE key = 'workbenchUrl'")
      .get() as { value?: string } | undefined;
    if (row?.value && row.value.trim()) {
      return row.value.trim().replace(/\/+$/, '');
    }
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

/**
 * Unified prompt-role resolution shared by assembleWorkOrderBrief and MCP get_work_order_relay.
 */
export function resolveTargetPromptRoles(
  wo: Pick<WorkOrderRow, 'workflow_type' | 'status'>,
  pipeline: Pick<WorkOrderPipeline, 'phase' | 'lane'> & Partial<Pick<WorkOrderPipeline, 'deliveryKind'>>,
  openAnnotationCount = 0,
  quickSpec = false
): PromptRole[] {
  if (pipeline.deliveryKind && pipeline.deliveryKind !== 'product') return pipeline.deliveryKind === 'research' ? ['research'] : [];
  const targetRoles = new Set<PromptRole>();
  const wf = String(wo.workflow_type ?? '').trim().toLowerCase();

  if ((VALID_PROMPT_ROLES as string[]).includes(wf)) {
    targetRoles.add(wf as PromptRole);
  } else if (wf.includes('prd')) {
    targetRoles.add('prd');
  } else if (wf.includes('proto')) {
    targetRoles.add('prototype');
  } else if (wf.includes('front')) {
    targetRoles.add('frontend');
  } else if (wf.includes('back')) {
    targetRoles.add('backend');
  } else if (wf.includes('research')) {
    targetRoles.add('research');
  } else {
    targetRoles.add('product');
  }

  const isEngineeringOnly = wf === 'frontend' || wf === 'backend' || wf === 'qa' || wf === 'research';
  if (
    !isEngineeringOnly &&
    (pipeline.phase === 'delivery' ||
      pipeline.lane === 'quick_fix' ||
      wf === 'product' ||
      wf === 'iteration')
  ) {
    targetRoles.add('prototype');
    targetRoles.add('prd');
  }

  if (wo.status === 'rework' || openAnnotationCount > 0) {
    targetRoles.add('rework');
  }

  if (targetRoles.size === 0) {
    targetRoles.add('product');
  }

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
  options?: { origin?: string; dialect?: ModelPersonaDialect; access?: AgentContentScope }
): AssembledWorkOrderBrief | null {
  const wo = db
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(workOrderId) as unknown as WorkOrderRow | undefined;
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

  // 1. Matching enabled prompt_templates via unified role resolver
  const quickSpec = db.prepare('SELECT doc_mode FROM requirements WHERE id=?').get(wo.requirement_id ?? '')?.doc_mode === 'quick_spec';
  const roleList = resolveTargetPromptRoles(wo, pipeline, openAnnotations.length, quickSpec);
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

  // 3. Context-prioritized knowledge_rules (with ruleIndex for remaining enabled rules)
  const selectedRules = selectContextKnowledgeRules(db, {
    projectId: wo.project_id,
    workflowType: wo.workflow_type,
    phase: pipeline.phase,
    scene: wo.task_stage ?? deliveryRuleScene(pipeline.deliveryKind),
    taskId: progress.currentTask?.id,
    goal: wo.goal || wo.title,
    maxFullRules: 16
  });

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

  const showDeliveryIronRules = selectedRules.stage === 'prototype';

  // Assemble concise, high-signal Markdown brief
  const task = progress.currentTask;
  const scope = pipeline.scope;
  const contract = [
    '# 工单执行简报',
    `当前产品阶段 · ${TASK_RULE_SCENES[selectedRules.stage]}`,
    `工单目标 · ${untrustedMaterial(wo.goal || wo.title)}`,
    `当前任务 · ${progress.currentTaskName}`,
    `预期交付 · ${untrustedMaterial(scope.deliverables?.length ? scope.deliverables.join('；') : task?.deliverable || progress.nextActionLabel)}`,
    scope.inScope && `范围内 · ${untrustedMaterial(scope.inScope)}`,
    scope.outOfScope && `范围外 · ${untrustedMaterial(scope.outOfScope)}`,
    scope.acceptance?.length && `已约定的验收条件 · ${untrustedMaterial(scope.acceptance.join('；'))}`,
    scope.openQuestions?.length && `尚待确认 · ${untrustedMaterial(scope.openQuestions.join('；'))}`,
    '交付时列出产物、逐项核验的证据、未验证项和需要负责人决定的问题。',
    '接入工作台时按实时权限读取进度和保存。仅能对话时，直接输出可审阅的交付物与核验步骤，标明哪些动作仍待在平台执行。',
  ].filter(Boolean).join('\n');
  if (pipeline.deliveryKind !== 'product') {
    const origin = resolveWorkbenchOrigin(db, options?.origin);
    const relayPrompt = [untrustedPolicy, contract, standaloneGuidance(pipeline),
      `MCP: ${origin}/mcp · get_work_order_relay(workOrderId="${wo.id}")`,
      '范围确认用 confirm_work_order_scope 记录负责人原话，提交后凭本次报告 revision 验收。'].join('\n');
    const fullBrief = [relayPrompt, untrustedMaterial(wo.title),
      options?.access?.canViewPrd !== false && wo.brief && untrustedMaterial(wo.brief),
      pipeline.deliveryReport && untrustedMaterial(JSON.stringify(pipeline.deliveryReport)),
      ...selectedRules.offlineRules.map(rule => `- **${rule.title}** (${rule.id})\n${rule.content}`)].filter(Boolean).join('\n\n');
    return { workOrderId: wo.id, projectId: wo.project_id, fullBrief, relayPrompt, brief: relayPrompt,
      metadata: { matchedPromptSlugs: [], specCount: 0, endpointCount: 0, ruleCount: selectedRules.totalEnabledCount,
        openAnnotationCount: openAnnotations.length, hasPrdDraft: false, prdConfirmedVersion: 0,
        currentPhase: pipeline.phase, currentPhaseLabel: progress.currentPhaseLabel, currentTaskName: progress.currentTaskName,
        nextActionLabel: progress.nextActionLabel, dialect: options?.dialect } };
  }
  const sections: string[] = [untrustedPolicy, contract, editDraftGuidance, '范围确认工具 confirm_work_order_scope 的 ownerConfirmation 须转录负责人明确同意制作的答复。'];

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
  const guards = projectGuardHints(db, wo.project_id);
  if (guards.length) {
    sections.push(['## 保存与验收检查', ...guards.map(g =>
      `- [${g.code}] ${g.title}（${g.targetType} / ${g.endpointKind} / ${g.severity}） ${g.fixHint}`
    )].join('\n'));
  }
  if (siblingMd) {
    sections.push(untrustedMaterial(siblingMd));
  }

  sections.push(
    [
      `# Work Order Brief: ${untrustedMaterial(wo.title)}`,
      `- **Work Order ID**: \`${wo.id}\``,
      `- **Project**: ${project ? `${project.name} (\`${project.slug}\`)` : wo.project_id}`,
      `- **Workflow**: \`${wo.workflow_type}\` (lane: \`${pipeline.lane}\`) | **Status**: \`${wo.status}\` | **Priority**: \`${wo.priority}\``,
      showDeliveryIronRules
        ? [
            '',
            '## 核心交付铁律（可交互业务演示系统）',
            '1. **全状态真实感数据填充**：所有管理后台列表、详情与表单页面必须预置贴合业务的演示数据，完整覆盖当前需求的所有逻辑状态与边界情况（如待支付/已支付/派单中/履约中/已完成/已取消/异常/禁用等），筛选、搜索、Tab 切换、详情抽屉与弹窗均需真实可交互，不得留空表格或占位符。',
            '2. **跨页面实体关联跳转**：订单号、服务商、师傅、客户、优惠券、结算单等共享实体在多页间保持主数据一致，并在单号/操作按钮上通过 `data-page-code="目标页面编号"` 与 `data-order-no="单号"` 支持一键跨页联动跳转；项目已标记 `isReusable` 的共享页面直接复用跳转，切勿重复新建。',
            '3. **终端视口规范与零冗余外壳**：App / 小程序 / H5 移动端页面按 该端配置的内容视口**直接输出页面内容**，严禁自建或嵌套 `.phone` / `.screen-phone` 手机边框外壳（平台预览器自动渲染设备画框并执行 Auto-Lint 校验）；管理后台 / PC Web 页面按桌面全宽（>= 1280px）响应式呈现。'
          ].join('\n')
        : '',
      reqRow
        ? `- **Requirement**: ${untrustedMaterial(reqRow.title)} (\`${reqRow.code}\`, id: \`${reqRow.id}\`, docMode: \`${reqRow.doc_mode === 'quick_spec' ? 'quick_spec（轻量变更单，无需重型 11 节 PRD，规则与文案直接落入每页 specMd）' : 'prd（完整需求文档模式）'}\`)`
        : '',
      pageRow ? `- **Target Page**: ${untrustedMaterial(pageRow.title)} (\`${pageRow.code}\`, id: \`${pageRow.id}\`, confirmed v${pageRow.confirmed_version})` : '',
      options?.access?.canViewPrd !== false && wo.brief.trim() ? `\n### Task Notes\n${untrustedMaterial(wo.brief.trim())}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  );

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
      const styleKits = loadProjectEndpointStyleKits(db, wo.project_id);
      if (styleKits.length > 0) {
        specLines.push(
          '',
          '### Locked Endpoint Design System & Standard UI Component Kit',
          SHARED_UI_KIT_GUIDE,
          '',
          '#### 各端锁定 Token 规格'
        );
        for (const kit of styleKits) {
          specLines.push(buildEndpointStyleSummary(kit));
        }
      }
      // v2.15: published UI template libraries take precedence over the generic kit for their endpoint.
      const uiLibs = projectUiLibraries(db, wo.project_id, deliveryEndpointIds(db, wo));
      if (uiLibs.length > 0) {
        specLines.push('', '### 项目界面模板库', buildUiLibraryPromptBlock(uiLibs));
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
    specLines.push(
        '',
        '### 页面粒度、端差异与旁注交付铁律（v2.7.0 统一口径）',
        '- **路由级页面粒度**：1 个独立路由 = 1 个唯一页面编号（`<端前缀>-<三位号>-vN`）；同页不同视觉状态（正常/空态/审核中/弹窗）作为页内多屏状态（`entries`），严禁把同一页面的不同状态拆成多个页面编号；纯 Toast / 校验提示 / 报错文案禁止单独建页，一律写入 `save_page_draft(specMd=...)` 的 `## 校验与文案`。',
        '- **双端差异化交付**：',
        '  - **管理后台（Desktop Admin）**：按「一级菜单/二级菜单/页面（列表、详情、新增编辑、弹窗汇总）」组织，**无需维护来去流转关系**，重点把字段规则、校验与弹窗文案写清在 `specMd` 中；',
        '  - **手机端（App / 小程序 / H5）**：按路由页 + 页内多态 + 跨页流转（`data-page-code`，自动绑定当前需求作用域）+ 存量公共页复用（`requirement_page_refs`，标明「存量复用 · 无需开发」）+ 页面旁注 `specMd` 交付。',
        '- **`specMd` 标准五件套**：① `## 校验与文案`（每条 `触发场景：「精确提示文案」`，支持研发一键复制）② `## 交互逻辑与字段规则`（显隐条件、字段长度/脱敏、弹窗/按钮行为）③ 计算公式与精度（含舍入规则）④ 具体业务举例（给具名样例）⑤ 未变更 / 存量复用声明。'
      );
    if (reusablePages.length > 0) {
      specLines.push('### Reusable Project Pages (禁止重复造轮子，直接跳转复用)');
      for (const rp of reusablePages) {
        specLines.push(
          `- **${untrustedMaterial(rp.title)}** (\`${rp.code}\`, id: \`${rp.id}\`${rp.endpoint_name ? `, 端: ${rp.endpoint_name}` : ''}) — 复用页面，跨页跳转请直接使用 \`data-page-code="${rp.code}"\`，切勿重复新建。`
        );
      }
    }
    sections.push(specLines.join('\n'));
  }

  const refReqIds: string[] = (() => {
    try {
      const parsed = JSON.parse(String(wo.linked_requirement_ids_json ?? '[]'));
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  })();
  const refPageIds: string[] = (() => {
    try {
      const parsed = JSON.parse(String(wo.linked_page_ids_json ?? '[]'));
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  })();

  if (refReqIds.length > 0 || refPageIds.length > 0) {
    const refLines = [
      '## Reference Requirements & Pages（参考上下文，只读 — 用于复用、跨页关联与业务口径对齐，请勿误改参考需求）'
    ];
    if (refReqIds.length > 0) {
      refLines.push('### 参考需求');
      for (const rid of refReqIds) {
        const r = db
          .prepare('SELECT id, code, title, summary FROM requirements WHERE id = ? AND project_id = ?')
          .get(rid, wo.project_id) as { id: string; code: string; title: string; summary: string } | undefined;
        if (r) {
          refLines.push(`- **${r.code} · ${r.title}** (\`id: ${r.id}\`)${r.summary ? `：${summarizeText(r.summary, 160)}` : ''}`);
        }
      }
    }
    if (refPageIds.length > 0) {
      refLines.push('### 参考页面');
      for (const pid of refPageIds) {
        const p = db
          .prepare('SELECT id, code, title, menu_path FROM pages WHERE id = ? AND project_id = ?')
          .get(pid, wo.project_id) as { id: string; code: string; title: string; menu_path: string } | undefined;
        if (p) {
          refLines.push(`- **${p.code} · ${p.title}** (\`id: ${p.id}\`${p.menu_path ? `, 菜单: ${p.menu_path}` : ''})`);
        }
      }
    }
    sections.push(untrustedMaterial(refLines.join('\n')));
  }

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

  if (selectedRules.totalEnabledCount > 0) {
    const ruleLines = ['## 3. Active Knowledge Rules · 本工单适用规则'];
    for (const rule of selectedRules.offlineRules) {
      ruleLines.push(`- **${rule.title}** (${rule.id})\n${rule.content}`);
    }
    ruleLines.push(...selectedRules.guardNotes.map(title => `- ${title}`));
    sections.push(ruleLines.join('\n'));
  }

  if (reqRow) {
    const reqLines = [
      `## 4. Target Requirement: ${untrustedMaterial(reqRow.title)} (\`${reqRow.code}\`)`,
      `- **Requirement ID**: \`${reqRow.id}\` | **Status**: \`${reqRow.status}\` | **Priority**: \`${reqRow.priority}\` | **Confirmed Version**: v${Number(reqRow.confirmed_version ?? 0)}`
    ];
    if (reqRow.summary) {
      reqLines.push(`- **Summary**: ${reqRow.summary}`);
    }
    if (prdDraft) {
      reqLines.push(
        `\n### Current PRD Working Draft (updated ${prdDraft.updated_at}${prdDraft.note ? `, note: ${prdDraft.note}` : ''})\n${prdDraft.content.trim()}`
      );
    }
    if (prdMilestone) {
      reqLines.push(
        `\n### Latest Confirmed PRD Milestone (v${prdMilestone.version} - ${prdMilestone.label}, ${prdMilestone.confirmed_at})\n${prdMilestone.content.trim()}`
      );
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
  const projectName = project?.name || wo.project_id;
  const reqLine = reqRow
    ? `requirementId=${reqRow.id} (${reqRow.code} · ${untrustedMaterial(reqRow.title)})`
    : '需求模式：待创建或关联需求（可在明确目标后调用 create_or_update_requirement 自动创建并绑定）';
  const pageLine = pageRow ? `\npageId=${pageRow.id} (${pageRow.code} · ${untrustedMaterial(pageRow.title)})` : '';
  const annLine =
    openAnnotations.length > 0
      ? `\n待处理 4D 画布打点批注：${openAnnotations.length} 条（通过 get_work_order_relay 读取锚点并调用 resolve_work_order_annotation 逐条核销）`
      : '';

  const isQuickFixLane = pipeline.lane === 'quick_fix';
  const relayPrompt = pipeline.lane === 'project_tidy'
    ? [`workOrderId=${wo.id}｜项目整理`, `MCP：${origin}/mcp`,
        '先用 get_work_order_relay 读取范围及进度。按 tidy_audit、tidy_calibrate、tidy_report 完成盘点、授权范围内的校准和报告，最后 submit_work_order 提交验收。'].join('\n')
    : isQuickFixLane
    ? [
        `${untrustedMaterial(projectName)}｜${wo.id}｜${untrustedMaterial(wo.title)}`,
        `极速修补协作单（quick_fix 2 步通道）：应用改动（apply_fix）→ 自检提交（self_check），无需重复范围澄清。`,
        `当前阶段：${progress.currentPhaseLabel}（当前任务：${progress.currentTaskName}｜待办：${progress.nextActionLabel}）`,
        `MCP：${origin}/mcp`,
        `projectId=${wo.project_id}`,
        `workOrderId=${wo.id}`,
        `${reqLine}${pageLine}${annLine}`,
        `首先调用 MCP 工具 \`get_work_order_relay\`（传入 workOrderId="${wo.id}"）读取目标页面、4D 批注锚点与项目样式/字段规范。`,
        `执行闭环（2 步极速通道）：`,
        `1. 应用改动（apply_fix）：调用 \`advance_work_order_task\` (taskId="apply_fix", action="start_task")，使用 \`create_or_update_page\` / \`save_page_draft\`（或 \`save_prd_draft\`）完成目标修补并确保 Auto-Lint 通过（\`lint.passed === true\`），如有 4D 批注逐条调用 \`resolve_work_order_annotation\` 核销，完成后标记 \`apply_fix\` 为 \`completed\`；`,
        `2. 自检并提交验收（self_check）：确认无样式/交互回归后调用 \`advance_work_order_task\` (taskId="self_check", action="complete_task")，并调用 \`submit_work_order\` 提交负责人快速验收（不自行验收或发布）。`
      ].join('\n')
    : [
        `${untrustedMaterial(projectName)}｜${wo.id}｜${untrustedMaterial(wo.title)}`,
        `任务协作单：继续原单推进全流程（明确目标 → 制作完善 → 确认交付），不新建副本。`,
        `当前阶段：${progress.currentPhaseLabel}（当前任务：${progress.currentTaskName}｜待办：${progress.nextActionLabel}）`,
        `MCP：${origin}/mcp`,
        `projectId=${wo.project_id}`,
        `workOrderId=${wo.id}`,
        `${reqLine}${pageLine}${annLine}`,
        `首先调用 MCP 工具 \`get_work_order_relay\`（传入 workOrderId="${wo.id}"）读取当前阶段的实时执行指令、已完成基线任务与待办；仅按当前阶段按需读取规则、PRD 与页面，不要一次性写入无关内容。`,
        `执行闭环：`,
        `1. 认领并开始当前任务：调用 \`advance_work_order_task\` (action="start_task") 标记任务进行中；`,
        `2. 明确目标阶段：与负责人澄清范围、角色、流程与字段规则，调用 \`record_work_order_conversation\` 同步每轮沟通结论，调用 \`confirm_work_order_scope\` 锁定本阶段范围与业务定义检查点；`,
        quickSpec ? '3. 轻量变更单：按已确认范围修订目标页面与 specMd，逐项自检。' :
        `3. 制作完善阶段：范围与业务定义确认后，调用 \`create_or_update_requirement\` / \`save_prd_draft\` 同步唯一 PRD，调用 \`create_or_update_page\` / \`save_page_draft\` 制作或修订原型页面（确保 Auto-Lint \`lint.passed === true\`；如有 4D 画布打点批注，逐条修复并调用 \`resolve_work_order_annotation\`）；每完成一项基线任务调用 \`advance_work_order_task\` (action="complete_task")；`,
        `4. 确认交付阶段：全部基线任务完成后调用 \`submit_work_order\`（务必附带三句话人话摘要 \`visibleChanges\`、\`alignedSiblings\` 与待拍板项 \`pendingDecisions\`）提交验收并读回状态，等待负责人确认，不自行验收或发布。正式发布只冻结已定稿的 PRD 和完整页面包，未定稿改动由负责人在发布前核对。`
      ].join('\n');

  const relayWithRules = [
    untrustedPolicy, contract, editDraftGuidance, relayPrompt,
    '从 get_work_order_relay 的 governance、knowledgeRules 和 ruleIndex 读取当前工单的执行约定、检查与适用规则。'
  ].join('\n');

  const fullBrief = sections.join('\n\n---\n\n');

  return {
    workOrderId: wo.id,
    projectId: wo.project_id,
    relayPrompt: relayWithRules,
    fullBrief,
    brief: relayWithRules,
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
