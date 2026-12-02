import type { DatabaseSync } from 'node:sqlite';
import { nowIso, sha256 } from '../../utils/ids.js';

export type WorkbenchStandardDimension =
  | 'language_fields'
  | 'interaction_rules'
  | 'visual_components'
  | 'workflow_ai';

export interface WorkbenchStandardRow {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: number;
  updated_by: string;
  updated_at: string;
}

export interface WorkbenchStandardItem {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export const DEFAULT_WORKBENCH_STANDARDS: Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
}> = [
  {
    dimension: 'language_fields',
    title: '业务语言与字段规范',
    summary: '全项目通用的字段格式、脱敏规则、金额精度与通用枚举口径。',
    markdown: `## 通用字段格式与脱敏
- **手机号**：11 位中国大陆手机号（首位 \`1\`，第二位 \`3-9\`）；展示脱敏为 \`188****7989\`；调起纯数字键盘。
- **短信验证码**：6 位纯数字，点击获取后 60 秒倒计时防连点，单手机号 1 分钟限发 1 次、24 小时限发 10 次。
- **常见文本字数约束**：联系人/昵称 \`2~20\` 字、详细地址 \`5~100\` 字、订单/完工备注 \`0~200\` 字、故障/售后/评价描述 \`0~300\` 字（必填类最低 \`10\` 字）、搜索关键词 \`1~30\` 字；超出自动截断并提示字数。
- **图片上传约束**：默认支持 JPG/PNG，单张 \`≤ 5MB\`，单次最多 \`6\` 张（反馈类 \`4\` 张），单张失败支持原地重试。
- **金额精度**：后端统一按「分」存储，前端展示统一保留两位小数（如 \`¥30.00\`）；除法计算默认只舍不入，特殊业务在单页说明。
- **日期与时间**：列表展示 \`YYYY-MM-DD HH:mm\`，当年内消息可简写为 \`MM-DD HH:mm\`；跨天倒计时统一以服务端时间为准。
- **编号规则**：页面编号遵循 \`端前缀-三位序号-版本号\`（如 \`C-001-v2\`），主流程编号遵循 \`F-端前缀-两位序号-版本号\`（如 \`F-C-01-v2\`），需求编号遵循项目前缀（如 \`GM-023\`）。

## 通用空态与占位
- 数值为空或暂无数据时，非金额字段展示 \`-\`，金额字段明确展示 \`¥0.00\` 或 \`暂无报价\`。`,
  },
  {
    dimension: 'interaction_rules',
    title: '交互与通用规则',
    summary: '所有端共用的 Toast 提示、防连点、二次确认弹窗、异常兜底与通知规范。',
    markdown: `## 反馈提示与防抖
- **轻提示（Toast）**：默认展示 **3 秒**自动消失，文案简明直接（不超过 18 字），不阻断用户操作。**严禁在原型默认画面中硬编码遮挡表单的静态 Toast/报错浮层**，所有提示文案统一沉淀至页面规格的 \`## 校验提示与文案\`。
- **防重复提交**：所有提交/支付/保存按钮点击后立即进入 \`loading\` 置灰态，接口返回前禁止重复触发。
- **下单防回退重复提交**：提交订单进入收银台/支付确认页时统一采用路由栈替换（\`redirectTo\`），返回跳过确认页。

## 单屏 5 维规格交付标准
- 每个页面需在 \`specMd\` 中按需提供四节结构化规则（无对应项可省略，严禁套话）：\`## 字段约束与输入规则\`（\`字段名 | 必填/选填/规则 | 长度格式边界\`）、\`## 业务与交互规则\`（计算公式、联动与流转）、\`## 校验提示与文案\`（\`触发场景：精确文案\`）、\`## 状态与异常边界\`（空态、超区、过期、防连点、降级态）。

## 弹窗与异常兜底
- **高危操作二次确认**：删除、取消订单、退出登录必须弹出确认弹窗，主操作与取消按钮语义明确。
- **网络异常兜底**：接口超时或断网时留在本页，提示「网络开小差了，请稍后重试」并保留已填表单内容。
- **关联通知规范**：重要业务节点（下单成功、支付完成、状态变更）触发站内消息/模板消息时，必须明确**触发时机、渠道、正文模板与点击跳转目标页**。`,
  },
  {
    dimension: 'visual_components',
    title: '视觉与样式组件规范',
    summary: '移动端与管理端通用的布局、安全区、状态色语义与组件复用规范。',
    markdown: `## 色彩与状态语义
- **主品牌色**：由各项目品牌配置注入，用于主按钮、当前选中态与重点金额强调。
- **语义状态色**：成功/已确认用绿色、待处理/警告用琥珀橙、失败/驳回/删除用玫红、已关闭/置灰用中性灰。

## 移动端与弹窗布局
- **真机外壳契约**：移动端（APP / 小程序）原型页面**禁止**手写外层假手机框、\`● ● ●\` 文本状态栏或二次改写顶栏的壳层脚本；仅保留语义化的 \`.status\`、\`.nav\`（标题置于 \`<strong>\`）与 \`.screen-body\`，顶部 iOS 灵动岛、信号/Wi-Fi/电量、小程序微信胶囊（\`•●• | ◉\`）及底部 Home 指示条由平台渲染层按端类型统一注入。
- **PC 管理后台多子视图编号与顺序规范**：多子视图页面在 \`entries.json\` 中**仅填写短后缀**（如 \`LIST\`、\`DETAIL\`、\`CREATE\`、\`EDIT\`、\`CONFIG\`、\`DIALOGS\`，禁止重复拼接页面编号或旧模块前缀），并严格按 **列表（\`LIST\`）→ 详情（\`DETAIL\`）→ 新增（\`CREATE\`）→ 编辑（\`EDIT\`）→ 配置/其他（\`CONFIG\`）→ 弹窗汇总（\`DIALOGS\`）** 排序，默认首开列表页。
- **安全区适配**：底部悬浮操作栏必须适配 iOS 底部安全区（\`safe-area-inset-bottom\`）。
- **弹窗与抽屉**：信息选择类（地区、时间、优惠券、SKU）优先使用底部半屏抽屉；强确认类使用居中模态弹窗。
- **字数与折行**：导航标题最多 8 字，列表标题最多 2 行超出省略（\`line-clamp-2\`）。`,
  },
  {
    dimension: 'workflow_ai',
    title: '流程与 AI 守卫约束',
    summary: '页面跳转红线、版本改版标注要求及 AI 生成 PRD/原型的硬性守卫。',
    markdown: `## 页面跳转红线
- **严格同端跳转**：跳转关系（\`page_flow_rules\`）与页面图谱（\`page_links\`）**仅允许同端页面之间互联**，禁止跨端直接跳页（跨端数据流转请在接口契约或 PRD 说明）。
- **复用页原路返回**：地址管理、选择城市、选择时间等被多入口复用的子页，选完后必须配置 \`return_to_source\` 原路返回并回传参数。

## 固定主流程与版本继承
- **1~12 屏黄金宽度**：移动端主流程按业务生命周期排序，单条流程控制在 1~12 屏内；超过 15 屏的重履约链路必须按自然阶段拆分为独立流程（并与 C/M 双端镜像对齐）。
- **全流程版本继承**：迭代已有主流程（\`v2 / v3\`）时完整继承上一版本的页面拓扑，未改动屏标 \`reused\`、改版屏标 \`modified\`、新增屏标 \`new\`，保证「按页面」视角始终呈现完整最新产品基线。

## 版本改版与 AI 生成要求
- **改版要点去重与真实性**：迭代版本（如 \`v2\`）在 \`changeNote\` 写清 1 句话核心改动（不要与 \`specMd\` 重复）；已上线迭代页严禁沿用旧版「占位页/功能筹备中」过期描述，原型 HTML 严禁残留「测试专用」等测试脏文案。
- **条件分支结构化**：复杂按钮交互统一按「触发动作 → 场景条件 → 执行结果/具体文案」表达，不写空泛的“操作成功/校验失败/上下游跳转见左右流转卡片”模板废话。`,
  },
];

export const VALID_STANDARD_DIMENSIONS = new Set<WorkbenchStandardDimension>([
  'language_fields',
  'interaction_rules',
  'visual_components',
  'workflow_ai',
]);

export function ensureWorkbenchStandardsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workbench_standards (
      dimension TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      markdown TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`INSERT OR IGNORE INTO runtime_revisions(key, rev) VALUES ('workbench_standards', 0)`);
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_rev_workbench_standards_${event} AFTER ${event} ON workbench_standards
      BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'workbench_standards'; END`);
  }

  const existingCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM workbench_standards').get() as { cnt: number }
  ).cnt;
  if (existingCount === 0) {
    const ts = nowIso();
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO workbench_standards (dimension, title, summary, markdown, enabled, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 1, 'system', ?)
    `);
    for (const item of DEFAULT_WORKBENCH_STANDARDS) {
      stmt.run(item.dimension, item.title, item.summary, item.markdown, ts);
    }
  }
  upgradeShippedStandards(db);
}

/**
 * sha256 of every markdown text a release shipped for each dimension. A row still holding one of
 * them was never edited, so it follows the current default; an edited row is left alone. Add the
 * outgoing hash here whenever a default's markdown changes.
 */
const SHIPPED_STANDARD_HASHES: Record<string, readonly string[]> = {
  language_fields: ['0cd6bacaeca47bf131d2b2f1db19cc3bd3c437d64b3c9424f65d2dc8c31021c6'],
  interaction_rules: ['9d63432d4bdaf83643a0d5768a66215423613732ca606a63c3fa9d32ebace628'],
  visual_components: [
    'f1da8365040689427d34349f57380b6fac8e03aae10bb3b23d67289fea753a9f',
    '06bb676629284fd2b59d60a5df82844db1d1597d7affae4c002254e65c499f1a',
    '92e4c4f2f4a272c6cf8dd46ae8d35bb76a51faffce3e78d23ee169f52833a7a0'
  ],
  workflow_ai: ['583f072b0ae75b3ee415ff4e2a2392f0c9aedc19a0f157dea9c2e47f3a90361e']
};

export function upgradeShippedStandards(db: DatabaseSync, shippedHashes: Record<string, readonly string[]> = SHIPPED_STANDARD_HASHES): void {
  const ts = nowIso();
  for (const item of DEFAULT_WORKBENCH_STANDARDS) {
    const row = db.prepare('SELECT markdown, updated_by FROM workbench_standards WHERE dimension = ?').get(item.dimension) as { markdown: string; updated_by: string } | undefined;
    // Any save through the settings page records its author, so a row last written by someone
    // else (even a title-only edit) keeps its wording.
    if (!row || row.updated_by !== 'system' || row.markdown === item.markdown) continue;
    if (!(shippedHashes[item.dimension] ?? []).includes(sha256(row.markdown))) continue;
    // Conditional on the text read above, so a concurrent edit is never overwritten.
    db.prepare(`UPDATE workbench_standards SET title = ?, summary = ?, markdown = ?, updated_by = 'system', updated_at = ?
      WHERE dimension = ? AND markdown = ? AND updated_by = 'system'`).run(item.title, item.summary, item.markdown, ts, item.dimension, row.markdown);
  }
}

export function listWorkbenchStandards(db: DatabaseSync): WorkbenchStandardItem[] {
  const order: Record<string, number> = {
    language_fields: 0,
    interaction_rules: 1,
    visual_components: 2,
    workflow_ai: 3,
  };
  const rows = db
    .prepare('SELECT * FROM workbench_standards')
    .all() as unknown as WorkbenchStandardRow[];
  rows.sort((a, b) => (order[a.dimension] ?? 99) - (order[b.dimension] ?? 99));
  return rows.map(r => ({
    dimension: r.dimension,
    title: r.title,
    summary: r.summary,
    markdown: r.markdown,
    enabled: Boolean(r.enabled),
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  }));
}

/**
 * v2.13.4: the workbench-wide standards an AI agent must follow, in the shape handed to agents
 * (work-order relay, get_project_specs, dev handoff). Disabled dimensions are left out; project-level
 * specs (glossary, dictionaries, special specs…) stay in `specs` and refine these defaults.
 */
export function workbenchStandardsForAgents(db: DatabaseSync, opts: { externalDev?: boolean } = {}): Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  markdown: string;
  updatedAt: string;
}> {
  try {
    return listWorkbenchStandards(db)
      .filter(s => s.enabled && s.markdown.trim())
      // External dev agents (dev handoff tokens) don't get the internal AI work-order process standard.
      .filter(s => !(opts.externalDev && s.dimension === 'workflow_ai'))
      .map(s => ({ dimension: s.dimension, title: s.title, markdown: s.markdown, updatedAt: s.updatedAt }));
  } catch {
    return [];
  }
}
