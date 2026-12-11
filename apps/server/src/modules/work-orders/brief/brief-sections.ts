/** Pure markdown section formatters for work-order brief assembly. */
import { PROTABLE_CONTRACT_VERSION, TASK_RULE_SCENES, type TaskRuleScene } from '@persim/shared';
import type { ProjectSpecRow } from '../../project-config/config-shared.js';
import { untrustedMaterial } from '../../../utils/untrusted-material.js';
import type { getWorkOrderPageGraphContext } from '../../page-graph/graph-queries.js';
import type { listProjectFlowBlueprints, listProjectFlows } from '../../flows/service.js';
import type { loadWorkOrderRelatedAnnotations } from '../../annotations/service.js';
import type { searchDesignReferences } from '../../design-references/service.js';
import type { loadProjectEndpointStyleKits } from '../../templates/endpoint-style-kits.js';
import { buildEndpointStyleSummary, SHARED_UI_KIT_GUIDE } from '../../templates/design-system.js';
import { buildUiLibraryPromptBlock, type projectUiLibraries } from '../../ui-library/agent-guide.js';
import type { PromptTemplateRow } from '../../prompts/prompt-model.js';
import type { WorkOrderPipeline, WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import type {
  BriefDelegationRow,
  BriefDevIssueRow,
  BriefEndpointRow,
  BriefPageRow,
  BriefPrdDraftRow,
  BriefPrdMilestoneRow,
  BriefProjectRow,
  BriefRequirementRow,
  BriefReusablePageRow,
  BriefStageSkillRow
} from './brief-context-loaders.js';

export function summarizeText(raw: string, maxLen = 220): string {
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

export function formatContractSection(params: {
  wo: WorkOrderRow;
  pipeline: WorkOrderPipeline;
  currentTaskName: string;
  currentTaskDeliverable?: string;
  nextActionLabel: string;
  stage: TaskRuleScene;
  coordinationText: string;
  ownerDecisionsText: string | false;
  sources: Array<{ id: string; source: string; quote: string }>;
  delegates: BriefDelegationRow[];
  architectureContext: string | null | undefined;
}): string {
  const { wo, pipeline, stage, delegates } = params;
  const scope = pipeline.scope;
  return [
    '# 工单执行简报',
    params.coordinationText,
    params.ownerDecisionsText,
    ...params.sources.map(row => '来源原话 ' + row.id + ' · ' + untrustedMaterial(row.source) + ' · ' + untrustedMaterial(row.quote)),
    delegates.length > 0 && '步骤委派 · ' + delegates.map(d => (pipeline.tasks.find(t => t.id === d.task_id)?.name || '整单默认') + ' · ' + untrustedMaterial(String(d.agent))).join('；'),
    '执行时读取 get_work_order_relay.executionInstruction.nextAction；并行执行指定步骤时读取 stepExecutions 中对应步骤的 instruction。离线执行使用交接时附带的当前指令。',
    `当前产品阶段 · ${TASK_RULE_SCENES[stage]}`,
    `工单目标 · ${untrustedMaterial(wo.goal || wo.title)}`,
    scope.goal && scope.goal !== wo.goal && `已确认目标 · ${untrustedMaterial(scope.goal)}`,
    scope.understanding && `业务理解 · ${untrustedMaterial(scope.understanding)}`,
    `当前任务 · ${params.currentTaskName}`,
    `预期交付 · ${untrustedMaterial(scope.deliverables?.length ? scope.deliverables.join('；') : params.currentTaskDeliverable || params.nextActionLabel)}`,
    scope.inScope && `范围内 · ${untrustedMaterial(scope.inScope)}`,
    scope.outOfScope && `范围外 · ${untrustedMaterial(scope.outOfScope)}`,
    scope.acceptance?.length && `已约定的验收条件 · ${untrustedMaterial(scope.acceptance.join('；'))}`,
    scope.openQuestions?.length && `尚待确认 · ${untrustedMaterial(scope.openQuestions.join('；'))}`,
    '交付时列出产物、逐项核验的证据、未验证项和需要负责人决定的问题。',
    '接入工作台时按实时权限读取进度和保存。仅能对话时，直接输出可审阅的交付物与核验步骤，标明哪些动作仍待在平台执行。',
    params.architectureContext,
  ].filter(Boolean).join('\n');
}

export function formatWorkOrderHeaderSection(params: {
  wo: WorkOrderRow;
  project: BriefProjectRow | undefined;
  lane: string;
  reqRow: BriefRequirementRow | undefined;
  pageRow: BriefPageRow | undefined;
  canViewPrd: boolean;
}): string {
  const { wo, project, lane, reqRow, pageRow, canViewPrd } = params;
  return [
    `# Work Order Brief: ${untrustedMaterial(wo.title)}`,
    `- **Work Order ID**: \`${wo.id}\``,
    `- **Project**: ${project ? `${project.name} (\`${project.slug}\`)` : wo.project_id}`,
    `- **Workflow**: \`${wo.workflow_type}\` (lane: \`${lane}\`) | **Status**: \`${wo.status}\` | **Priority**: \`${wo.priority}\``,
    '- **协作工单标准 MCP 调用链**：`get_work_order_relay` → 按需 `confirm_work_order_scope`（`quick_fix` 跳过）→ `execute_work_order_step`（获取 `attemptId`）→ `create_or_update_page`（仅元数据与 `specMd`）+ `save_page_draft(content=...)` / `save_prd_draft` → `submit_work_order`',
    '- **设计参考与视觉宪法**：做 C 端/H5 新交互可按需调用 `search_design_references(query)` -> `get_design_reference(id)`；读取当前端完整视觉规范可调用 `get_endpoint_design_md(endpointId)`。',
    reqRow
      ? `- **Requirement**: ${untrustedMaterial(reqRow.title)} (\`${reqRow.code}\`, id: \`${reqRow.id}\`, docMode: \`${reqRow.doc_mode === 'quick_spec' ? 'quick_spec（轻量变更单，无需重型 11 节 PRD，规则与文案直接落入每页 specMd）' : 'prd（完整需求文档模式）'}\`)`
      : '',
    pageRow ? `- **Target Page**: ${untrustedMaterial(pageRow.title)} (\`${pageRow.code}\`, id: \`${pageRow.id}\`, confirmed v${pageRow.confirmed_version})` : '',
    canViewPrd && wo.brief.trim() ? `\n### Task Notes\n${untrustedMaterial(wo.brief.trim())}` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatPromptsSection(prompts: PromptTemplateRow[]): string | null {
  if (prompts.length === 0) return null;
  const promptLines = ['## 1. Execution Prompts'];
  for (const p of prompts) {
    promptLines.push(`### [${p.role}] ${p.title} (\`${p.slug}\` v${p.version})`);
    if (p.description) {
      promptLines.push(`> ${p.description}`);
    }
    promptLines.push(p.content.trim());
  }
  return promptLines.join('\n\n');
}

export function formatProjectSpecsAndEndpointsSection(params: {
  standards: Array<{ title: string; markdown: string }>;
  customDisplayMap: Map<string, string>;
  endpoints: BriefEndpointRow[];
  styleKits: ReturnType<typeof loadProjectEndpointStyleKits>;
  uiLibs: ReturnType<typeof projectUiLibraries>;
  usageLines: string[];
  pinnedDesignRefs: ReturnType<typeof searchDesignReferences>['items'];
  specs: ProjectSpecRow[];
  showDeliveryIronRules: boolean;
  reusablePages: BriefReusablePageRow[];
}): string {
  const {
    standards,
    customDisplayMap,
    endpoints,
    styleKits,
    uiLibs,
    usageLines,
    pinnedDesignRefs,
    specs,
    showDeliveryIronRules,
    reusablePages
  } = params;
  const specLines = ['## 2. Project Specs & Endpoints'];
  for (const item of standards) specLines.push('### ' + item.title, item.markdown);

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
    if (uiLibs.length > 0) {
      specLines.push('', '### 项目端控件库', buildUiLibraryPromptBlock(uiLibs));
      if (usageLines.length) specLines.push('', '#### 各页用到的控件与库版本', ...usageLines);
    }
  }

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
    const fieldSpecs = specs.filter(sp => sp.kind === 'field_constraint' || sp.kind === 'constraint');
    const specialSpecs = specs.filter(sp => sp.kind === 'special_spec');
    const otherSpecs = specs.filter(
      sp => sp.kind !== 'field_constraint' && sp.kind !== 'constraint' && sp.kind !== 'special_spec'
    );
    if (fieldSpecs.length > 0) {
      specLines.push(
        '### Field Registry / 字段规则库（所有原型列表/详情与研发接口必须严格按此格式、前缀、脱敏与展示样式渲染）'
      );
      for (const sp of fieldSpecs) {
        specLines.push(`- **${sp.label}** (\`${sp.key}\`): ${formatSpecValue(sp.value_json, customDisplayMap)}`);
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

  return specLines.join('\n');
}

export function formatPageGraphSection(
  pageGraphContext: ReturnType<typeof getWorkOrderPageGraphContext> | null
): string | null {
  if (!pageGraphContext) return null;
  const menuEntries = Object.entries(pageGraphContext.menuPathsByEndpoint).filter(
    ([, paths]) => paths.length > 0
  );
  if (
    menuEntries.length === 0 &&
    pageGraphContext.upstream.length === 0 &&
    pageGraphContext.downstream.length === 0
  ) {
    return null;
  }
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
  return untrustedMaterial(graphLines.join('\n'));
}

export function formatFlowsSection(
  blueprints: ReturnType<typeof listProjectFlowBlueprints>,
  reqFlows: ReturnType<typeof listProjectFlows>,
  reqCode?: string
): string | null {
  if (blueprints.length === 0 && reqFlows.length === 0) return null;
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
    flowLines.push(`### 当前需求已绑定流程画板（\`${reqCode ?? ''}\`）`);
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
  return untrustedMaterial(flowLines.join('\n'));
}

export function formatStageSkillsSection(stageSkills: BriefStageSkillRow[]): string | null {
  if (stageSkills.length === 0) return null;
  return [
    '### 按需专家技能（Master Skills）',
    '遇到复杂难题可按需调用 `search_project_knowledge(kind="skill")` -> `get_workbench_skill(id)` 获取完整方法论：',
    ...stageSkills.map(s => `- \`${s.id}\` **${s.title}**${extractSkillDescription(s.content) ? `：${extractSkillDescription(s.content)}` : ''}`)
  ].join('\n');
}

export function formatRequirementSection(
  reqRow: BriefRequirementRow,
  prdDraft: BriefPrdDraftRow | undefined,
  prdMilestone: BriefPrdMilestoneRow | undefined
): string {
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
  return untrustedMaterial(reqLines.join('\n'));
}

export function formatAnnotationsSection(
  openAnnotations: ReturnType<typeof loadWorkOrderRelatedAnnotations>
): string | null {
  if (openAnnotations.length === 0) return null;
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
  return untrustedMaterial(annLines.join('\n'));
}

export function formatOpenDevIssuesSection(issues: BriefDevIssueRow[]): string | null {
  if (issues.length === 0) return null;
  const lines = issues.map((item, idx) => {
    const desc = item.description.trim() ? `：${summarizeText(item.description, 100)}` : '';
    return `${idx + 1}. \`${item.id}\` [${item.from_track}/${item.category}] ${summarizeText(item.title, 80)}${desc}`;
  });
  return [
    `## 研发待澄清问题 (${issues.length})`,
    '以下为研发侧针对本需求提出的待澄清问题，可使用 `reply_dev_issue` 回复并更新状态：',
    untrustedMaterial(lines.join('\n'))
  ].join('\n');
}

export function formatRelayPrompt(params: {
  origin: string;
  wo: WorkOrderRow;
  reqRow?: BriefRequirementRow;
  pageRow?: BriefPageRow;
  standalone: boolean;
}): string {
  const { origin, wo, reqRow, pageRow, standalone } = params;
  if (standalone) {
    return [
      `请通过 Persim MCP（${origin}/mcp）接手以下工单：`,
      `- projectId: ${wo.project_id}`,
      `- workOrderId: ${wo.id}`,
      '',
      `请先调用 get_work_order_relay(workOrderId="${wo.id}") 读取当前步骤的实时指令、上下文资料、适用规则与验收要求，然后按返回要求推进并回写。`
    ].join('\n');
  }
  return [
    `请通过 Persim MCP（${origin}/mcp）接手以下工单：`,
    `- projectId: ${wo.project_id}`,
    `- workOrderId: ${wo.id}`,
    reqRow ? `- requirementId: ${reqRow.id}${reqRow.code ? ` (${reqRow.code})` : ''}` : null,
    pageRow ? `- pageId: ${pageRow.id}${pageRow.code ? ` (${pageRow.code})` : ''}` : null,
    '',
    `请先调用 get_work_order_relay(workOrderId="${wo.id}") 读取当前步骤的实时指令、上下文资料、适用规则与关联批注，然后按返回要求推进并回写。`
  ].filter(line => line !== null).join('\n');
}
