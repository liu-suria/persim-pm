import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../../utils/ids.js';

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
- **手机号**：11 位中国大陆手机号（首位 \`1\`，第二位 \`3-9\`）；展示脱敏为 \`188****7989\`。
- **金额精度**：后端统一按「分」存储，前端展示统一保留两位小数（如 \`¥30.00\`）；除法计算默认只舍不入，特殊业务在单页说明。
- **日期与时间**：列表展示 \`YYYY-MM-DD HH:mm\`，当年内消息可简写为 \`MM-DD HH:mm\`；跨天倒计时统一以服务端时间为准。
- **编号规则**：页面编号遵循 \`端前缀-三位序号-版本号\`（如 \`C-001-v2\`），需求编号遵循项目前缀（如 \`GM-023\`）。

## 通用空态与占位
- 数值为空或暂无数据时，非金额字段展示 \`-\`，金额字段明确展示 \`¥0.00\` 或 \`暂无报价\`。`,
  },
  {
    dimension: 'interaction_rules',
    title: '交互与通用规则',
    summary: '所有端共用的 Toast 提示、防连点、二次确认弹窗、异常兜底与通知规范。',
    markdown: `## 反馈提示与防抖
- **轻提示（Toast）**：默认展示 **3 秒**自动消失，文案简明直接（不超过 18 字），不阻断用户操作。
- **防重复提交**：所有提交/支付/保存按钮点击后立即进入 \`loading\` 置灰态，接口返回前禁止重复触发。
- **下单防回退重复提交**：提交订单进入收银台/支付确认页时统一采用路由栈替换（\`redirectTo\`），返回跳过确认页。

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

## 版本改版与 AI 生成要求
- **改版必写变更要点**：迭代版本（如 \`v2\`）必须在页面说明顶部写清 \`## 本次改动\`（标注新增/文案/逻辑变更），避免研发对照旧版找不同。
- **条件分支结构化**：复杂按钮交互统一按「触发动作 → 场景条件 → 执行结果/具体文案」表达，不写空泛的“操作成功/校验失败”模板废话。`,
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
