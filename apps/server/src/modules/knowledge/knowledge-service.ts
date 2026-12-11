import { parseJsonObject } from '../../utils/json.js';
import { isBuiltinKnowledgeRule } from './product-methods.js';
import type { TaskRuleScene } from '@persim/shared';
import { workbenchVersion } from '../../version.js';
import type { FastifyInstance } from 'fastify';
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
  change_note: string;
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

const SECRET_KEY_PATTERN = /(apikey|api_key|secret|token|password|privatekey|private_key|device_?key|webhook_?url|^url$|^endpoint$)/i;

function maskSecretString(value: string): string {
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
  return parseJsonObject(safeDecryptSecretValue(raw));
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
  return {
    id: row.id,
    ruleId: row.rule_id,
    version: row.version,
    title: row.title,
    content: row.content,
    category: row.category,
    changeNote: row.change_note,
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
    `INSERT INTO rule_versions (id, rule_id, version, title, content, category, change_note, changed_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('rv'),
    rule.id,
    nextVersion,
    rule.title,
    rule.content,
    rule.category,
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

export function buildWorkbenchSkillMarkdown(origin: string): string {
  const mcpUrl = `${origin}/mcp`;
  return `---
name: persim-pm
description: Persim（persim-pm v${workbenchVersion}）Product MCP 协同技能：遵循 Pure-v2 单文件原子页交付（create_or_update_page 管元数据与 specMd，save_page_draft 提交单文件 HTML；移动端单视图页 + requirement_flows 串联，管理后台 list/detail/dialogs 子视图；prd / quick_spec 双轨文档模式）。
---

# Persim（persim-pm）· Product MCP 协同技能（格式版本 2，软件 v${workbenchVersion}）

> 已自动绑定工作台实例：\`${origin}\`  
> Product MCP Endpoint：\`${mcpUrl}\`

## 1. MCP 连接配置（设备短码配对 · 本地连接器）

### 方式一：设备短码配对（推荐 · 零明文令牌）
- **下载本地连接器**（macOS / Node.js 20+）：
  \`\`\`sh
  curl -fsSL ${origin}/api/workbench/mcp-connector.mjs -o persim-mcp.mjs
  \`\`\`
- **发起 5 分钟短码配对**：
  \`\`\`sh
  node ./persim-mcp.mjs pair --origin ${origin} --name "我的开发机"
  \`\`\`
- 在已登录的工作台打开 \`${origin}/?connect=device\`（或点击顶栏「连接 Agent」），输入终端展示的 8 位短码核对账号与项目范围后点击「允许连接」，设备凭据将自动保存到 macOS 钥匙串。
- **在客户端注册本地 stdio MCP**：
  \`\`\`sh
  codex mcp add persim-pm -- node "$PWD/persim-mcp.mjs" serve --origin ${origin}
  \`\`\`
  或在 Cursor / Claude Code / Antigravity 的 \`mcp.json\` 中配置：
  \`\`\`json
  {
    "mcpServers": {
      "persim-pm": {
        "command": "node",
        "args": ["/绝对路径/persim-mcp.mjs", "serve", "--origin", "${origin}"]
      }
    }
  }
  \`\`\`

### 方式二：单项目 Dev Token 直连（兼容仅限单项目的脚本或客户端）

\`\`\`json
{
  "mcpServers": {
    "persim-pm": {
      "url": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer <PROJECT_PRODUCT_OR_FULLSTACK_TOKEN>"
      }
    }
  }
}
\`\`\`

## 2. 核心交付铁律（Pure-v2 原子页 · 双端规范 · 双轨文档）

1. **工具职责严格分离（Pure-v2 单文件原子页）**
   - \`create_or_update_page\` **只管理页面元数据与 \`specMd\`**（标题、编号、\`menuPath\`、\`canonicalKey\`、\`sourcePageId\` 等），不接收 HTML。
   - \`save_page_draft(pageId, content, assets?, specMd?)\` **专门提交单文件 \`index.html\` 原型**，并附带可选静态资源与 \`specMd\`；严禁使用已废弃的多文件 \`entries\`、\`?entry=\` 或 \`*.html\` 链接。
   - 跨页导航统一使用 \`data-nav="page:<key>"\`，页内子视图切换使用 \`data-nav="view:<key>"\`，返回使用 \`data-nav="back"\`。
   - 纯 Toast 轻提示、表单校验报错、二次确认文案**严禁单独建页**，统一写入页面旁注 \`specMd\` 的 \`## 校验提示与文案\`（格式：\`- **触发场景**：精确提示文案\`）。
2. **双端差异化组织规范**
   - **移动端（App / 小程序 / H5）**：坚持「每屏独立原子单视图页」，主流程与跨页流转通过 \`list_requirement_flows\` / \`save_requirement_flow\` 串联为画板（单条控制在 1~12 屏黄金宽度，重履约按阶段拆分），完整继承存量节点并标注 \`new / modified / reused\` 角色；严禁手写假手机外壳（\`.preview-stage/.device/.device-status/.phone/.screen-phone/.recruit-phone\`），设备外框、灵动岛状态栏与底部指示条由平台渲染层统一注入。
   - **管理后台（Desktop Admin）**：按 \`menuPath\`（\`一级菜单 / 二级菜单\`）组织业务模块，单文件内采用 \`list\` / \`detail\` / \`dialogs\` 子视图配合 \`persim:shared/desktop/admin-*\` 共享组件套件交付，无需维护繁琐跨页连线，聚焦将字段口径、筛选规则、权限边界与弹窗文案写清在 \`specMd\`。
3. **双轨需求文档模式（\`prd\` vs \`quick_spec\`）**
   - **\`prd\`（完整需求文档模式）**：适用于新模块或复杂流程，同步维护结构化需求级唯一 PRD Markdown 与页面 \`specMd\`。
   - **\`quick_spec\`（轻量变更单模式）**：适用于局部字段、筛选、弹窗或文案迭代，免写冗长 PRD，直接将变更规则、校验文案与未变更声明完整沉淀到对应页面的 \`specMd\`。

## 3. Product MCP 接力工作流（按工单泳道执行）

此下载物是实例接入指南。团队当前启用的规范在每次领取工单时动态读取。

每次承接工单时，**必须先调用 \`get_work_order_relay\`** 读取实时泳道（\`lane\`）、需求 \`docMode\`（\`prd\` / \`quick_spec\`）、激活规则（含 \`ruleIndex\`）、项目专项规范（\`projectSpecs.specs\` 中 kind 为 special_spec）、未关闭批注（Annotations）及下一步指引：

### 3.1 标准 3 阶段泳道（\`product\` / \`iteration\` / \`research\` / \`refine\`）
基线任务：\`clarify\` → \`requirements\` → \`business\` → \`prototype\` → \`prd\` → \`verify\`

1. **① 明确目标（拉取上下文与范围确认）**
   - 调用 \`list_work_orders\` / \`get_work_order_relay\` 定位目标工单并读取 \`strategicContext\`（战略上下文）与 \`architectureContext\`（架构约束摘要）、阶段上下文、工作台通用规范（\`projectSpecs.workbenchStandards\`，全项目默认遵守，项目 \`specs\` 为其补充特例）、端级锁定配色（\`projectSpecs.endpointStyleKits\`）、18 类标准原子控件契约（10 通用/移动端 + 8 PC 后台，\`atomicControls\`）与 **Field Registry**；如本端已发布自定义界面库，再按需调用 \`get_ui_library\` 获取场景与组件；制作新界面或需对齐端完整视觉契约时，按需调用 \`get_endpoint_design_md(endpointId)\` 读取本端 \`DESIGN.md\`，或调用 \`search_design_references(query)\` → \`get_design_reference(id)\` 查阅排版节奏与微交互参考。
   - **战略与架构闭环（必做）**：
     1. 调用 \`get_project_context_pack\` 拉取项目 BRD / MRD 战略章程、核心 KPI、竞品基线与最近 5 条客户洞察（\`recentInsights\`）。
     2. 在设计实体编号前缀、核心字段、状态机流转、角色权限边界或技术/架构决策前，先调用 \`get_project_architecture\`（支持 \`summary\` / \`entities\` / \`adrs\` / \`capabilities\` / \`delivery\`）核对已注册规范与已生效 ADR。
     3. 修改共享领域实体、状态流转、ADR 或端能力前，调用 \`check_architecture_impact\` 评估跨需求、页面、契约与规则的影响面及合规风险。
     4. 若需提出新的架构决策，可调用 \`propose_architecture_adr\` 提交 \`status="proposed"\` 草稿提案，等待项目负责人在工作台人工审核采纳（永不自动生效）。
     5. 每次接手或迭代需求前，调用 \`list_dev_issues\` 查阅研发侧提出的待澄清问题（工单简报也会自动提示当前需求的 \`open\` 问题）；澄清确认后调用 \`reply_dev_issue(issueId, reply, status?)\` 回复并流转状态（\`open | resolved | wontfix\`）。
     6. 提交前务必消除所有 \`architecture_noncompliant\` 阻塞项（废弃前缀规范用法、非法状态流转、违背已生效 ADR 或角色越权），再调用 \`submit_work_order\` 或触发定稿确认。
   - 制作或改版原型时严格遵循「端级配色固化 + 端级原子控件库（\`data-ctrl\` + \`data-slot\`）」：严禁写死与端主色冲突的历史色值或覆盖 \`:root\` 端 Token，严禁写 \`!important\` 或旧壳层类名；顶栏统一单行居中 \`16px/600\`、Tab 统一透明底下划线式、主按钮统一圆角留白、开关保留 \`::after\` 白色滑块，且改版存量页严禁丢失原有业务字段、状态徽章与子视图。
   - 若 \`relay.stepExecutions\` 处于激活状态，先调用 \`execute_work_order_step(action="claim")\` 认领当前步骤并获取 \`attemptId\`（后续所有写工具须携带该 \`attemptId\`），并配合 \`advance_work_order_task(action="start_task")\` 推进任务；每轮业务澄清调用 \`record_work_order_conversation\` 留痕；负责人明确同意制作后，用 \`ownerConfirmation\` 转录答复并调用 \`confirm_work_order_scope\` 锁定交付清单并进入制作完善阶段。

2. **② 制作完善（原型、页面旁注 \`specMd\` 与按需 PRD 交付）**
   - 修改存量草稿前先用 \`get_working_draft\` 读取当前稿，带回 \`revision\` 作为 \`expectedRevision\` 并绑定 \`workOrderId\`（409 冲突时重读合并）。使用 \`create_or_update_requirement\`（按体量设置 \`docMode: "prd" | "quick_spec"\`，并按需绑定时间预算 \`appetiteDays\` 与主目标 \`primaryKpiId\`）与 \`save_prd_draft\` 维护需求说明。
   - **结构化验收标准与数据埋点闭环**：调用 \`upsert_acceptance_criteria(requirementId, items)\` 沉淀结构化 Given/When/Then 验收条目；涉及核心指标或转化漏斗时，调用 \`list_tracking_events\` / \`upsert_tracking_event\` 维护埋点事件（关联 \`requirementId\` / \`endpointId\` / \`kpiId\`），研发侧可通过 Dev MCP \`get_requirement_spec\` 读取并在实现后调用 \`update_tracking_event_status\` 回写状态。
   - 使用 \`create_or_update_page\` 维护页面元数据与 \`specMd\`，使用 \`save_page_draft(pageId, content, ...)\` 提交单文件可交互 HTML 原型。\`specMd\` 统一按标准四节编写（无内容可省略）：
     - \`## 字段约束与输入规则\`（\`- **字段名** | 必填/选填/规则 | 长度/格式/边界\`）
     - \`## 业务与交互规则\`（计算公式、状态联动与流转）
     - \`## 校验提示与文案\`（\`- **触发场景**：精确提示文案\`，供评审站一键复制）
     - \`## 状态与异常边界\`（空态/超区/防连点/降级态）
     严禁在默认原型 HTML 写死静态报错 Toast 浮层或「测试专用」脏文案，改版说明统一写于 \`changeNote\` 不与 \`specMd\` 重复。
   - **业务菜单路径（\`menuPath\`）**：每个页面设置 \`menuPath\`，优先复用 \`pageGraphContext.menuPathsByEndpoint\` 中产品端预设标准目录（PC 端按 \`一级菜单 / 二级菜单\`，移动端按 \`底部 Tab / 业务模块\` 两级归属）。
   - **存量复用优先与写时复制（Copy-on-Update）**：迭代已有业务能力时，优先复用或基于存量页面改版，严禁覆盖旧需求页面；改版时在当前需求下传入 \`sourcePageId\` 与共享 \`canonicalKey\` 继承谱系并升级版本；移动端主流程通过 \`save_requirement_flow\` 绑定 \`projectFlowId\` / \`projectFlowCode\` 串联。
   - **Auto-Lint 实时检查**：每次保存均须确保 \`lint.passed === true\`；修复 4D 画布批注后逐条调用 \`resolve_work_order_annotation\` 核销。

3. **③ 确认交付（推进清单与页面防丢保护）**
   - 逐项调用 \`execute_work_order_step(action="deliver")\` / \`advance_work_order_task(action="complete_task")\` 完成基线任务，全部通过后调用 \`submit_work_order\` 提交 PM 验收（提交后可能返回 \`pageDropWarning\`，另行核对本需求历史页面清单。重开或改变范围须由负责人确认）。

### 3.2 极速修补泳道（\`quick_fix\`，2 步直达交付）
基线任务：\`apply_fix\` → \`self_check\`（跳过发现/范围确认阶段，直接进入制作完善）

1. 调用 \`get_work_order_relay\` 读取目标工单、批注锚点与待改页面；如启用步骤执行则先调用 \`execute_work_order_step(taskId="apply_fix", action="claim")\` 获取 \`attemptId\`，并调用 \`advance_work_order_task(taskId="apply_fix", action="start_task")\`。
2. 直接调用 \`create_or_update_page\`（元数据/\`specMd\`）、\`save_page_draft\`（HTML 原型）或 \`save_prd_draft\` 完成修补，确保 \`lint.passed === true\` 并核销关联批注（\`resolve_work_order_annotation\`），完成后交付/标记 \`apply_fix\` 为 \`completed\`。
3. 执行回归自检并完成 \`self_check\`，最后调用 \`submit_work_order\` 提交快速验收。

### 3.3 项目整理泳道（\`project_tidy\`）
依次完成 \`tidy_audit\`、\`tidy_calibrate\`、\`tidy_report\`。先核对现状，在确认范围内整理，最后提交报告。已发布界面库优先于通用控件，使用 \`get_ui_library\` 获取场景与组件。当前凭据可调用的完整工具和参数以 \`tools/list\` 为准。

正式发布只冻结已定稿的 PRD 和同一次定稿的页面入口、分屏、依赖。请在发布预检中核对未定稿清单；负责人确认排除后，草稿继续保留在工作台。

## 4. Auto-Lint 保存回执与交付自检

### 页面 HTML 原型（\`save_page_draft\`）
- **禁止 AI / 预览元文案**：Error 级报告 \`待核验\`、\`当前预览尚未接入\`；Warning 级避免 \`演示状态\`、\`Agent 备注\`、\`AI 生成占位\`、\`TODO:\`、\`Lorem ipsum\`。
- **禁止嵌套手机壳容器（\`NESTED_PHONE_SHELL\`）**：严禁自建或嵌套手机壳边框/状态栏容器。
- **禁止纯文字图片占位框（\`EMPTY_IMAGE_PLACEHOLDER\`）**：禁止仅写「占位图 / 图片占位」而无真实 \`<img>\` 或内联 \`<svg>\`。
- **端类型视口匹配（\`VIEWPORT_MISMATCH\`）**：\`desktop\` 桌面端严禁硬编码 \`max-width: 390px\`，须采用全宽响应式桌面布局（\`>= 1280px\`）。

### 需求 PRD Markdown（\`docMode = "prd"\` 时）
- **禁止 AI / Agent 元痕迹**：严禁出现 \`待核验\`（Error），避免 \`Agent 转录\`、\`由 AI 生成\`、\`TODO:\`。
- **代码块闭合（\`UNCLOSED_CODE_BLOCK\`）**：所有 \`\`\` 代码围栏必须成对闭合。
- **核心章节完整**：包含「背景 / 目标」「交互 / 业务规则 / 流程」「验收标准（AC）」结构化章节。

## 5. \`.ui-*\` 固化设计系统、端 \`DESIGN.md\` 与设计参考口径

- **标准容器与控件**：移动端与通用页优先复用平台自动注入的 \`:root\` \`--ui-*\` 变量与 \`.ui-page\`、\`.ui-card\`、\`.ui-topbar\`、\`.ui-btn-*\`、\`.ui-input\`、\`.ui-select\`、\`.ui-filter-bar\` / \`.ui-filter-more\`、\`.ui-tabs\`、\`.ui-table\`、\`.ui-num\`、\`.ui-badge-*\`、\`.ui-kpi-grid\`、\`.ui-pagination\`；PC 后台列表页统一用 \`persim-protable-filter\`，严禁混用 \`.ui-filter-bar\` / \`.ui-tabs\`。
- **端视觉宪法与设计参考（按需调用）**：调用 \`get_endpoint_design_md(endpointId)\` 读取本端完整 \`DESIGN.md\`（含解析后的 \`--ui-*\` Token 与项目置顶参考）；制作 C 端/H5 新页面或微交互时，可调用 \`search_design_references(query)\` → \`get_design_reference(id)\` 参考排版层次、动效节奏与避坑指南（严禁照搬外部裸色或外部壳结构）。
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
