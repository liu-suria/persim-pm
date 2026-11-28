import type { TaskRuleScene } from '@persim/shared';
import { workbenchVersion } from '../../version.js';
import type { FastifyInstance } from 'fastify';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { decryptSecretValue, isEncryptedSecret, safeDecryptSecretValue } from '../../utils/secret-box.js';

export type KnowledgeCategory = 'skill' | 'rule' | 'template';
export type KnowledgeScope = 'global' | 'project';

export const VALID_CATEGORIES: KnowledgeCategory[] = ['skill', 'rule', 'template'];
export const VALID_SCOPES: KnowledgeScope[] = ['global', 'project'];

export interface KnowledgeRuleRow {
  id: string;
  project_id: string | null;
  scope: KnowledgeScope;
  category: KnowledgeCategory;
  title: string;
  content: string;
  enabled: number;
  task_stage?: TaskRuleScene | null;
  enforced_by_guard_id?: string | null;
  enforced_guard_code?: string | null;
  updated_at: string;
}

export interface RuleVersionRow {
  id: string;
  rule_id: string;
  version: number;
  title: string;
  content: string;
  category: string;
  reason: string;
  change_note?: string;
  changed_by: string;
  created_at: string;
}

export type LessonStatus = 'candidate' | 'adopted' | 'dismissed';
export const VALID_LESSON_STATUSES: LessonStatus[] = ['candidate', 'adopted', 'dismissed'];

export interface WorkOrderLessonRow {
  id: string;
  project_id: string;
  work_order_id: string | null;
  title: string;
  summary: string;
  category: string;
  status: LessonStatus;
  adopted_rule_id: string | null;
  created_by: string;
  created_at: string;
}

export interface IntegrationRow {
  id: string;
  project_id: string | null;
  provider: string;
  name: string;
  config_json: string;
  enabled: number;
  updated_at: string;
}

export interface AuditLogRow {
  id: string;
  project_id: string | null;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  payload_json: string;
  created_at: string;
}

export const SECRET_KEY_PATTERN = /(apikey|api_key|secret|token|password|privatekey|private_key|device_?key|webhook_?url|^url$|^endpoint$)/i;

export function maskSecretString(value: string): string {
  if (!value) return '';
  if (value.length >= 10) {
    return `${value.slice(0, 3)}***${value.slice(-2)}`;
  }
  return '***';
}

function maskedField(key: string, value: string) {
  if (!value) return '';
  if (/url$|^endpoint$/i.test(key)) {
    try { return new URL(value).origin + '/***'; } catch { return '***'; }
  }
  return maskSecretString(value);
}

export function maskSecretsDeep(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(item => maskSecretsDeep(item));
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k) && typeof v === 'string') {
        out[k] = maskedField(k, v);
      } else {
        out[k] = maskSecretsDeep(v);
      }
    }
    return out;
  }
  return input;
}

export function preserveMaskedSecrets(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [key,value] of Object.entries(existing)) {
    if (SECRET_KEY_PATTERN.test(key) && !Object.hasOwn(incoming,key)) merged[key] = value;
  }
  for (const [k, v] of Object.entries(incoming)) {
    if (
      SECRET_KEY_PATTERN.test(k) &&
      typeof v === 'string' &&
      typeof existing[k] === 'string' &&
      (v === maskedField(k, existing[k]) || v === '***' || /^.{3}\*\*\*.{2}$/.test(v) || /^https?:\/\/[^/]+\/\*\*\*$/.test(v))
    ) {
      merged[k] = existing[k];
    } else if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      existing[k] &&
      typeof existing[k] === 'object' &&
      !Array.isArray(existing[k])
    ) {
      merged[k] = preserveMaskedSecrets(
        v as Record<string, unknown>,
        existing[k] as Record<string, unknown>
      );
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

export function tryParseEncryptedObject(
  raw: string
): { ok: true; value: Record<string, unknown> } | { ok: false; decryptFailed: boolean } {
  let decrypted = raw;
  if (isEncryptedSecret(raw)) {
    try {
      decrypted = decryptSecretValue(raw);
    } catch {
      return { ok: false, decryptFailed: true };
    }
  }
  try {
    const parsed = JSON.parse(decrypted);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as Record<string, unknown> };
    }
    return { ok: true, value: {} };
  } catch {
    return { ok: false, decryptFailed: false };
  }
}

export function safeParseObject(raw: string): Record<string, unknown> {
  try {
    const decrypted = safeDecryptSecretValue(raw);
    const parsed = JSON.parse(decrypted);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function pickConfigString(cfg: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = cfg[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

export function mapRuleRow(row: KnowledgeRuleRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    scope: row.scope,
    category: row.category,
    title: row.title,
    content: row.content,
    enabled: Boolean(row.enabled),
    scene: row.task_stage ?? null,
    builtin: isBuiltinKnowledgeRule(row.id),
    enforcedByGuardId: row.enforced_by_guard_id ?? null,
    enforcedGuardCode: row.enforced_guard_code ?? null,
    updatedAt: row.updated_at
  };
}

export function mapRuleVersionRow(row: RuleVersionRow) {
  const note = row.change_note || row.reason || '';
  return {
    id: row.id,
    ruleId: row.rule_id,
    version: row.version,
    title: row.title,
    content: row.content,
    category: row.category,
    reason: note,
    changeNote: note,
    changedBy: row.changed_by,
    createdAt: row.created_at
  };
}

export function mapLessonRow(row: WorkOrderLessonRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    workOrderId: row.work_order_id,
    title: row.title,
    summary: row.summary,
    category: row.category,
    status: row.status,
    adoptedRuleId: row.adopted_rule_id,
    createdBy: row.created_by,
    createdAt: row.created_at
  };
}

export function snapshotRuleVersion(
  db: FastifyInstance['db'],
  rule: Pick<KnowledgeRuleRow, 'id' | 'title' | 'content' | 'category'>,
  changeNote = '',
  changedBy = 'pm'
): number {
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS max_version FROM rule_versions WHERE rule_id = ?')
    .get(rule.id) as { max_version: number } | undefined;
  const nextVersion = Number(maxRow?.max_version ?? 0) + 1;
  const normalizedNote = String(changeNote ?? '').trim();
  db.prepare(
    `INSERT INTO rule_versions (id, rule_id, version, title, content, category, reason, change_note, changed_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('rv'),
    rule.id,
    nextVersion,
    rule.title,
    rule.content,
    rule.category,
    normalizedNote,
    normalizedNote,
    changedBy,
    nowIso()
  );
  return nextVersion;
}

export function ensureBaselineRuleVersion(
  db: FastifyInstance['db'],
  existing: KnowledgeRuleRow,
  changedBy = 'pm'
): void {
  const countRow = db
    .prepare('SELECT COUNT(*) AS c FROM rule_versions WHERE rule_id = ?')
    .get(existing.id) as { c: number } | undefined;
  if (Number(countRow?.c ?? 0) === 0) {
    snapshotRuleVersion(db, existing, '初始基线快照', changedBy);
  }
}

export const BUILTIN_KNOWLEDGE_RULES: Array<{
  id: string;
  category: KnowledgeCategory;
  scene?: TaskRuleScene;
  title: string;
  content: string;
}> = [
  {
    id: 'knw_builtin_v271_page_granularity',
    category: 'rule',
    scene: 'prototype',
    title: '路由级页面粒度、移动端页内多态与纯文案禁建页规范（v2.7.1）',
    content: [
      '1. **1 路由 = 1 唯一页面编号**：每个独立业务路由对应唯一页面编号（`<端前缀>-<三位号>-vN`），严禁将同一路由页的不同状态拆分成多个页面编号。',
      '2. **移动端页内多态（`entries`）**：正常态、空态、加载/审核中、底部弹层、确认弹窗等同路由视觉状态统一收敛在当前页面的 `entries` 多屏状态清单中切换。',
      '3. **纯 Toast / 校验提示禁建页**：轻提示（Toast）、表单校验报错、按钮禁用原因等纯文案交互严禁单独新建原型页面，统一沉淀在当前页面 `specMd` 的 `## 校验与文案` 章节（每条格式：`触发场景：「精确提示文案」`）。'
    ].join('\n')
  },
  {
    id: 'knw_builtin_v271_endpoint_delivery',
    category: 'rule',
    scene: 'prototype',
    title: '双端差异化交付规范：管理后台字段弹窗优先 vs 移动端流转闭环（v2.7.1）',
    content: [
      '1. **管理后台（Desktop Admin）**：按 `menuPath`（`一级菜单/二级菜单`）树状归档列表页、详情页、新增/编辑页与弹窗汇总，**免维护跨页来去跳转流转连线**，聚焦把筛选分层、字段字典规则、操作权限与弹窗/校验文案写透在 `specMd` 中。',
      '2. **移动端（App / 小程序 / H5）**：按端配置的内容视口制作路由页 + 页内多态 `entries` + 需求作用域内的 `data-page-code` 跨页流转连线交付；涉及登录、收银台、个人中心等存量公共页时通过 `link_requirement_context_pages` 挂载「存量复用 · 无需开发」，严禁重复造页。'
    ].join('\n')
  },
  {
    id: 'knw_builtin_v271_dual_doc_modes',
    category: 'rule',
    scene: 'prd',
    title: '双轨需求文档模式（prd 完整规格 vs quick_spec 轻量变更单）规范（v2.7.1）',
    content: [
      '1. **`prd` 模式（完整需求规格）**：适用于 0→1 新模块或复杂跨端流程改造，交付结构化需求级唯一 PRD Markdown + 路由原型 + 页面旁注 `specMd`。',
      '2. **`quick_spec` 模式（轻量变更单）**：适用于加筛选项、改文案、加弹窗或局部字段调整，免写重型长篇 PRD，直接将全部变更点、校验文案、计算精度与未变更声明精确落入目标页面的 `specMd` 五件套中。'
    ].join('\n')
  },
  {
    id: 'ADMIN_TABLE_AND_FILTER',
    category: 'rule',
    scene: 'prototype',
    title: '后台列表顶部筛选区：默认展示 vs 更多条件原地展开规范',
    content: [
      '1. **默认展示 vs 更多条件分层**：管理后台列表页首行固定展示 3～4 个高频筛选项（关键词/单号、核心状态、主分类、核心时间）；低频筛选项默认收纳在「更多条件」中。',
      '2. **原地展开禁弹窗**：点击「更多条件 ▾」必须在筛选栏容器内部原地向下展开（切换为「收起条件 ▴」），严禁使用 Modal、Drawer 或悬浮 Popover 承载筛选条件。'
    ].join('\n')
  },
  { id: 'task_discovery_problem', category: 'rule', scene: 'discovery', title: '用事实定义用户问题', content: '立项或调研时，写出具体用户、最近一次遇到问题的情境、当前替代办法及影响。关联访谈原话、工单或行为数据；缺少证据的判断标为假设。' },
  { id: 'task_discovery_choice', category: 'rule', scene: 'discovery', title: '比较投入与最小验证', content: '决定优先级时，把候选方案与维持现状放在一起比较收益、成本和依赖。给出最小验证、继续或停止的阈值，以及本期暂缓项。' },
  { id: 'task_discovery_metric', category: 'rule', scene: 'discovery', title: '定义成功与代价', content: '围绕用户实际获得价值的行为指定一个结果指标，写明公式、基线、观察窗口和质量护栏。基线缺失时说明如何采集。' },
  { id: 'task_prd_access', category: 'rule', scene: 'prd', title: '定义角色和数据范围', content: '涉及受限操作时，列出角色、可见数据和允许动作。给出一个允许和一个拒绝样例，并说明用户看到的结果。' },
  { id: 'task_prototype_focus', category: 'rule', scene: 'prototype', title: '让关键任务可辨认', content: '用业务样例走查首屏。主操作难找时提高其层级；多个按钮争夺注意时降低次要操作的强调程度。核对数字对齐、键盘焦点及普通正文至少 4.5∶1 的对比度。' },
  { id: 'task_engineering_contract', category: 'rule', scene: 'engineering', title: '核对接口和存量兼容', content: '接口变更时核对调用方、字段类型、必填项、默认值和枚举。列出参数错误、权限拒绝与写入冲突的返回及用户反馈；用一条旧记录和一条新记录验证兼容。' },
  { id: 'task_engineering_plan', category: 'rule', scene: 'engineering', title: '拆分可验证的交接单元', content: '跨模块改动列出依赖顺序、责任边界和逐步验证办法。重要取舍记录备选项、选择依据及会触发重评的条件。' },
  { id: 'task_review_trace', category: 'rule', scene: 'review', title: '把验收结论连回需求', content: '对每个目标写明前置条件、操作和可观察结果，覆盖主路径以及适用的权限、异常或并发边界。区分当次实测、未测和失败，附上对应记录。' },
  { id: 'task_review_triage', category: 'rule', scene: 'review', title: '按影响处理缺陷', content: '发现偏差时记录环境、触发步骤、预期与实际、影响范围和回归办法。标明阻断交付的问题及负责人，关闭前复验。' },
  { id: 'task_release_readiness', category: 'rule', scene: 'release', title: '核对放量和停止条件', content: '发版前核对版本、依赖、负责人和支持渠道；需灰度时明确首批用户、观察指标、停止阈值、回退与数据补偿步骤。' },
  { id: 'task_learn_outcomes', category: 'rule', scene: 'learn', title: '核对上线后的实际结果', content: '对照原假设和基线，使用同一指标口径按时段或用户批次比较结果与护栏。写明样本局限和其他可能原因，再决定继续、调整或停止。' },
  { id: 'task_learn_action', category: 'rule', scene: 'learn', title: '把复盘落到下一次验证', content: '用事件时间线和证据说明预期与实际的差距。每项整改给出负责人、期限和验证信号；验证有效的做法再提议加入项目规则。' },
  { id: 'task_prd_state', category: 'rule', scene: 'prd', title: '明确状态流转', content: '涉及状态变化时，写明谁能执行、前置状态、目标状态以及失败后的可见结果。' },
  { id: 'task_prd_scope', category: 'rule', scene: 'prd', title: '划定本期范围', content: '标明本期交付与延期项。每个交付目标给出可观察、可验证的完成条件。' },
  { id: 'task_prd_data', category: 'rule', scene: 'prd', title: '统一关键字段口径', content: '涉及金额、时间或统计数据时，列出单位、数据来源、空值和边界样例。' },
  { id: 'task_prototype_states', category: 'rule', scene: 'prototype', title: '补全异常与恢复路径', content: '对异步操作呈现加载、空数据和失败状态。给出重试或返回路径，并保留用户已输入的内容。' },
  { id: 'task_prototype_interaction', category: 'rule', scene: 'prototype', title: '验证主流程可操作', content: '从页面入口走到任务完成，检查关键操作有反馈。键盘操作和窄屏布局都应能完成主流程。' },
  { id: 'task_prototype_system', category: 'rule', scene: 'prototype', title: '复用端内设计约定', content: '制作页面前核对当前端的壳层、组件和设计令牌。为新增样式说明现有组件不能满足的具体场景。' },
  { id: 'task_release_audience', category: 'rule', scene: 'release', title: '写清用户收益与入口', content: '针对受影响的用户角色，说明发生了什么变化、带来什么收益，以及从哪里开始使用。' },
  { id: 'task_release_evidence', category: 'rule', scene: 'release', title: '核对发布范围', content: '按实际交付版本核对已验收需求，区分已发布、灰度中和计划中的能力。' },
  { id: 'task_release_recovery', category: 'rule', scene: 'release', title: '交代迁移与恢复', content: '涉及数据或操作流程迁移时，写清生效时间、用户要做的事以及遇到问题时的恢复或求助路径。' },
];

export function isBuiltinKnowledgeRule(id: string): boolean {
  return BUILTIN_KNOWLEDGE_RULES.some(rule => rule.id === id);
}

export function buildWorkbenchSkillMarkdown(origin: string): string {
  const mcpUrl = `${origin}/mcp`;
  return `---
name: shishi-workbench
description: 柿柿 AI 产品工作台（Suria PM v${workbenchVersion}）Product MCP 协同技能：遵循「1 路由 = 1 唯一编号、移动端页内多态 entries、纯 Toast/文案落入 specMd、管理后台重字段弹窗免流转连线、prd / quick_spec 双轨文档模式」完成高信噪比需求与可交互 HTML 原型交付。
---

# 柿柿 AI 产品工作台 · Product MCP 协同技能（格式版本 2，软件 v${workbenchVersion}）

> 已自动绑定工作台实例：\`${origin}\`  
> Product MCP Endpoint：\`${mcpUrl}\`

## 1. MCP 连接配置（设备短码配对 · 本地连接器）

### 方式一：设备短码配对（推荐 · 零明文令牌）
- **下载本地连接器**（macOS / Node.js 20+）：
  \`\`\`sh
  curl -fsSL ${origin}/api/workbench/mcp-connector.mjs -o shishi-mcp.mjs
  \`\`\`
- **发起 5 分钟短码配对**：
  \`\`\`sh
  node ./shishi-mcp.mjs pair --origin ${origin} --name "我的开发机"
  \`\`\`
- 在已登录的工作台打开 \`${origin}/?connect=device\`（或点击顶栏「连接 Agent」），输入终端展示的 8 位短码核对账号与项目范围后点击「允许连接」，设备凭据将自动保存到 macOS 钥匙串。
- **在客户端注册本地 stdio MCP**：
  \`\`\`sh
  codex mcp add shishi-workbench -- node "$PWD/shishi-mcp.mjs" serve --origin ${origin}
  \`\`\`
  或在 Cursor / Claude Code / Antigravity 的 \`mcp.json\` 中配置：
  \`\`\`json
  {
    "mcpServers": {
      "shishi-workbench": {
        "command": "node",
        "args": ["/绝对路径/shishi-mcp.mjs", "serve", "--origin", "${origin}"]
      }
    }
  }
  \`\`\`

### 方式二：单项目 Dev Token 直连（兼容仅限单项目的脚本或客户端）

\`\`\`json
{
  "mcpServers": {
    "shishi-workbench": {
      "url": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer <PROJECT_PRODUCT_OR_FULLSTACK_TOKEN>"
      }
    }
  }
}
\`\`\`

## 2. 核心交付铁律（页面粒度 · 双端差异 · 双轨文档）

1. **路由级页面粒度（1 路由 = 1 唯一编号）**
   - 每个独立路由固定分配 1 个唯一页面编号（\`<端前缀>-<三位号>-vN\`）。
   - 同一路由页的正常态、空态、审核中、弹窗/抽屉等视觉状态一律收敛进该页的 \`entries\` 页内多态清单，**严禁把同页不同状态拆成多个页面编号**。
   - 纯 Toast 轻提示、表单校验报错、二次确认文案**严禁单独建页**，统一写入页面旁注 \`create_or_update_page(pageId, specMd)\` 的 \`## 校验与文案\`（格式：\`触发场景：「精确提示文案」\`）。
2. **双端差异化组织规范**
   - **管理后台（Desktop Admin）**：按 \`menuPath\`（\`一级菜单/二级菜单\`）组织列表、详情、新增/编辑与弹窗汇总，**无需维护繁琐跨页跳转连线**，聚焦把字段口径、筛选规则、权限边界与弹窗文案写清在 \`specMd\`。
   - **移动端（App / 小程序 / H5）**：按端配置的内容视口制作路由页 + 页内多态 \`entries\` + 当前需求作用域内的 \`data-page-code\` 跨页流转 + 存量公共页引用（\`link_requirement_context_pages\` 标注「存量复用 · 无需开发」）闭环交付。
3. **双轨需求文档模式（\`prd\` vs \`quick_spec\`）**
   - **\`prd\`（完整需求文档模式）**：适用于新模块或复杂流程，同步维护结构化需求级唯一 PRD Markdown 与页面 \`specMd\`。
   - **\`quick_spec\`（轻量变更单模式）**：适用于局部字段、筛选、弹窗或文案迭代，免写冗长 PRD，直接将变更规则、校验文案与未变更声明完整沉淀到对应页面的 \`specMd\`。

## 3. Product MCP 接力工作流（按工单泳道执行）

此下载物是实例接入指南。团队当前启用的规范在每次领取工单时动态读取。

每次承接工单时，**必须先调用 \`get_work_order_relay\`** 读取实时泳道（\`lane\`）、需求 \`docMode\`（\`prd\` / \`quick_spec\`）、激活规则（含 \`ruleIndex\`）、项目专项规范（\`projectSpecs.specs\` 中 kind 为 special_spec）、未关闭批注（Annotations）及下一步指引：

### 3.1 标准 3 阶段泳道（\`product\` / \`iteration\` / \`research\` / \`refine\`）
基线任务：\`clarify\` → \`requirements\` → \`business\` → \`prototype\` → \`prd\` → \`verify\`

1. **① 明确目标（拉取上下文与范围确认）**
   - 调用 \`list_work_orders\` / \`get_work_order_relay\` 定位目标工单并读取阶段上下文、工作台通用规范（\`projectSpecs.workbenchStandards\`，全项目默认遵守，项目 \`specs\` 为其补充特例）、项目级 **Design System Tokens** 与 **Field Registry**（必要时调用 \`get_project_specs\` / \`get_prototype_template\` 补充端模板骨架）。
   - 调用 \`advance_work_order_task(action="start_task")\` 认领当前任务；每轮业务澄清调用 \`record_work_order_conversation\` 留痕；负责人明确同意制作后，用 ownerConfirmation 转录答复并调用 \`confirm_work_order_scope\` 锁定交付清单并进入制作完善阶段。

2. **② 制作完善（原型、页面旁注 \`specMd\` 与按需 PRD 交付）**
   - 先用 \`get_working_draft\` 读取当前稿，带回 revision 作为 expectedRevision 并绑定 workOrderId；409 时重读合并。使用 \`create_or_update_requirement\`（按体量设置 \`docMode: "prd" | "quick_spec"\`）与 \`save_prd_draft\` 维护需求说明。
   - 使用 \`create_or_update_page\` / \`save_page_draft\` 交付可交互 HTML 原型、页内多态 \`entries\` 与结构化 \`specMd\` 旁注。
   - **业务菜单路径（\`menuPath\`）**：每个页面设置 \`menuPath\`，优先复用 \`pageGraphContext.menuPathsByEndpoint\` 中已有目录（如 \`服务商品/品牌管理\`）。
   - **跨需求迭代写时复制（Copy-on-Update）**：迭代已有页面时严禁覆盖旧需求页面，在当前需求下新建页面并传入 \`sourcePageId\` 与共享 \`canonicalKey\` 记录来源与页面族。需要继承资源包及自动分配改版编号时，在工作台使用「基于已有页面改版（复制）」。
   - **可复用共享页面（\`isReusable\` / \`link_requirement_context_pages\`）**：公共页直接复用跳转或挂载为上下文引用，严禁重复新建。
   - **Auto-Lint 实时检查**：每次保存均须确保 \`lint.passed === true\`；修复 4D 画布批注后逐条调用 \`resolve_work_order_annotation\` 核销。

3. **③ 确认交付（推进清单与页面防丢保护）**
   - 逐项调用 \`advance_work_order_task(action="complete_task")\` 推进基线任务，全部通过后调用 \`submit_work_order\` 提交 PM 验收（提交后可能返回 pageDropWarning，另行核对本需求历史页面清单。重开或改变范围须由负责人确认）。

### 3.2 极速修补泳道（\`quick_fix\`，2 步直达交付）
基线任务：\`apply_fix\` → \`self_check\`（跳过发现/范围确认阶段，直接进入制作完善）

1. 调用 \`get_work_order_relay\` 读取目标工单、批注锚点与待改页面，调用 \`advance_work_order_task(taskId="apply_fix", action="start_task")\`。
2. 直接调用 \`create_or_update_page\` / \`save_page_draft\`（同步更新 \`specMd\` 或 \`save_prd_draft\`）完成修补，确保 \`lint.passed === true\` 并核销关联批注（\`resolve_work_order_annotation\`），完成后标记 \`apply_fix\` 为 \`completed\`。
3. 执行回归自检并完成 \`self_check\`，最后调用 \`submit_work_order\` 提交快速验收。

### 3.3 项目整理泳道（project_tidy）
依次完成 tidy_audit、tidy_calibrate、tidy_report。先核对现状，在确认范围内整理，最后提交报告。
使用 list_page_flow_rules 查看同端规则，upsert_page_flow_rules 默认追加。已发布界面库优先于通用控件，使用 get_ui_library 获取场景与组件。当前凭据可调用的完整工具和参数以 tools/list 为准。

正式发布只冻结已定稿的 PRD 和同一次定稿的页面入口、分屏、依赖。请在发布预检中核对未定稿清单；负责人确认排除后，草稿继续保留在工作台。

## 4. Auto-Lint 保存回执与交付自检

### 页面 HTML 原型（\`save_page_draft\` / \`create_or_update_page\`）
- **禁止 AI / 预览元文案**：Error 级报告 \`待核验\`、\`当前预览尚未接入\`；Warning 级避免 \`演示状态\`、\`Agent 备注\`、\`AI 生成占位\`、\`TODO:\`、\`Lorem ipsum\`。
- **禁止嵌套手机壳容器（\`NESTED_PHONE_SHELL\`）**：平台预览外壳按端配置提供设备外框与内容视口，严禁自建或嵌套 \`.phone\`、\`.screen-phone\`、\`.recruit-phone\` 边框容器。
- **禁止纯文字图片占位框（\`EMPTY_IMAGE_PLACEHOLDER\`）**：禁止仅写「占位图 / 图片占位」而无真实 \`<img>\` 或内联 \`<svg>\`。
- **端类型视口匹配（\`VIEWPORT_MISMATCH\`）**：\`desktop\` 桌面端严禁硬编码 \`max-width: 390px\`，须采用全宽响应式桌面布局（\`>= 1280px\`）。

### 需求 PRD Markdown（\`docMode = "prd"\` 时）
- **禁止 AI / Agent 元痕迹**：严禁出现 \`待核验\`（Error），避免 \`Agent 转录\`、\`由 AI 生成\`、\`TODO:\`。
- **代码块闭合（\`UNCLOSED_CODE_BLOCK\`）**：所有 \`\`\` 代码围栏必须成对闭合。
- **核心章节完整**：包含「背景 / 目标」「交互 / 业务规则 / 流程」「验收标准（AC）」结构化章节。

## 5. \`.ui-*\` 固化设计系统与 Field Registry 口径

- **标准容器与控件**：优先复用平台自动注入的 \`:root\` \`--ui-*\` 变量与 \`.ui-page\`、\`.ui-card\`、\`.ui-topbar\`、\`.ui-btn-*\`、\`.ui-input\`、\`.ui-select\`、\`.ui-filter-bar\` / \`.ui-filter-more\`、\`.ui-tabs\`、\`.ui-table\`、\`.ui-num\`、\`.ui-badge-*\`、\`.ui-kpi-grid\`、\`.ui-pagination\`。
- **Field Registry 6 种展示样式（\`displayStyle\`）**：\`link_primary\`（主色等宽可点击单号）、\`monospace\`（等宽编码）、\`right_tabular\`（右对齐等宽金额/数量）、\`badge\`（状态枚举胶囊）、\`masked\`（隐私脱敏展示，如 \`138****4521\`）、\`plain\`（标准正文）。
`;
}

export function mapIntegrationRow(row: IntegrationRow) {
  const parsedConfig = safeParseObject(row.config_json);
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.provider,
    provider: row.provider,
    name: row.name,
    config: maskSecretsDeep(parsedConfig) as Record<string, unknown>,
    enabled: Boolean(row.enabled),
    updatedAt: row.updated_at
  };
}

export function mapAuditRow(row: AuditLogRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    actor: row.actor,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    payload: safeParseObject(row.payload_json),
    createdAt: row.created_at
  };
}
