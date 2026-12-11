import type { DatabaseSync } from 'node:sqlite';
import { nowIso, sha256 } from '../../utils/ids.js';
import { desktopAdminAssetList, PROTABLE_CONTRACT_VERSION } from '@persim/shared';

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
    summary: '全项目通用的数据卫生、金额精度、脱敏口径与字段字典引用规范。',
    markdown: `## 通用数据卫生与字段格式
- **字段字典唯一口径**：业务单号、编码前缀、敏感字段脱敏格式与输入校验规则严格以项目 Field Registry（\`field_constraint\`）为准，严禁臆造或混用已淘汰的历史旧格式。
- **敏感信息与隐私脱敏**：手机号、证件号、银行卡等敏感字段按项目字段字典配置脱敏展示与对应输入键盘类型；验证码类输入须明确位数、防连点倒计时与频控上限。
- **文本与上传边界**：所有输入框与文本域须明确字数上下限（超长自动截断并提示字数）；文件/图片上传须明确允许格式、单文件大小上限、单次数量上限及失败原地重试机制。
- **金额精度与展示**：后端统一按最小货币单位（如「分」）存储，前端展示统一保留两位小数（如 \`¥30.00\`）；除法与分摊默认只舍不入，特殊舍入口径在单页 \`specMd\` 说明。
- **日期与时间**：列表统一展示 \`YYYY-MM-DD HH:mm\`（当年内消息可简写 \`MM-DD HH:mm\`）；跨天倒计时与过期判断统一以服务端时间为准。
- **编号与空态占位**：页面编号遵循 \`端前缀-三位序号-版本号\`（如 \`C-001-v2\`），主流程遵循 \`F-端前缀-两位序号-版本号\`；空值或暂无数据时，非金额字段展示 \`-\`，金额字段明确展示 \`¥0.00\` 或业务占位（如 \`暂无报价\`）。
- **通用字段命名与样例数据**：主键/单号（\`id\` / \`*No\` / \`*Code\`）、状态枚举（\`status\` / \`*Status\`）、金额（\`amountFen\` / \`amount\`）与时间（\`createdAt\` / \`updatedAt\`）保持一致命名；原型静态样例数据必须贴合业务且覆盖全部筛选状态枚举。`,
  },
  {
    dimension: 'interaction_rules',
    title: '交互与通用规则',
    summary: '所有端共用的 Toast 提示、防连点、二次确认弹窗、异常兜底与通知规范。',
    markdown: `## 反馈提示与防抖
- **轻提示（Toast）**：默认展示 **3 秒**自动消失，文案简明直接（不超过 18 字），不阻断用户操作。**严禁在原型默认画面中硬编码遮挡表单的静态 Toast/报错浮层**，所有提示文案统一沉淀至页面规格的 \`## 校验提示与文案\`。
- **防重复提交**：所有提交/支付/保存按钮点击后立即进入 \`loading\` 置灰态，接口返回前禁止重复触发。
- **下单防回退重复提交**：提交订单进入收银台/支付确认页时统一采用路由栈替换（\`redirectTo\`），返回跳过确认页。

## 4 节标准页面规格（\`specMd\`）
- 每个页面需在 \`specMd\` 中按需提供以下 4 节结构化规则（无对应项可省略，严禁套话）：\`## 字段约束与输入规则\`（\`字段名 | 必填/选填/规则 | 长度格式边界\`）、\`## 业务与交互规则\`（计算公式、联动与流转）、\`## 校验提示与文案\`（\`触发场景：精确文案\`）、\`## 状态与异常边界\`（空态、超区、过期、防连点、降级态）。

## 弹窗与异常兜底
- **高危操作二次确认**：删除、取消订单、退出登录必须弹出确认弹窗，主操作与取消按钮语义明确。
- **网络异常兜底**：接口超时或断网时留在本页，提示「网络开小差了，请稍后重试」并保留已填表单内容。
- **关联通知规范**：重要业务节点（下单成功、支付完成、状态变更）触发站内消息/模板消息时，必须明确**触发时机、渠道、正文模板与点击跳转目标页**。
- **UI 文案与内部规则严格隔离**：内部业务规则、覆盖绑定策略、历史快照保护、风控条件等**只写进 PRD 与页面 \`specMd\`**，严禁作为说明横幅或提示条塞进移动端/C 端界面；凡尚未敲定的周期/阈值（如结算周期），界面一律用中性表述，参数收口至 PRD「系统可配置参数表」。`,
  },
  {
    dimension: 'visual_components',
    title: '视觉与样式组件规范',
    summary: '移动端与管理端通用的布局、安全区、状态色语义与组件复用规范。',
    markdown: `## 色彩与状态语义
- **端级主品牌色固化**：由各端主题配置（\`endpoint_theme\`）唯一注入，用于主按钮、Tab 激活态、开关开启态与重点金额强调；同端同版本严禁新旧品牌色混用。
- **语义状态色**：成功/可购买/已确认用绿色、待处理/警告用琥珀橙、失败/不支持/驳回/删除用玫红、已关闭/置灰用中性灰。

## 移动端顶栏、控件与布局规范（同端同形）
- **真机外壳契约**：移动端（APP / 小程序 / H5）直接输出页面主体，**严禁**手写假手机框（\`.preview-stage\` / \`.device\` / \`.phone\` / \`.screen-phone\`）、文本状态栏或旧壳层包装；状态栏、底部指示条由平台 \`DeviceShell\` 注入，微信胶囊**仅在小程序端自动注入**。
- **顶栏单行居中对齐**：导航栏固定高度 \`44~48px\`，标题严格居中且 \`16px / font-weight: 600\`（最多 8 字）；搜索栏独立置于导航栏下方，严禁与胶囊碰撞。
- **Tab、按钮与开关**：同端可切换 Tab 统一「白底通栏 + 底部 \`2.5px\` 品牌色下划线 + 选中态 600 字重」；主按钮统一圆角 \`10~12px\` 与左右 \`14~16px\` 留白；开关（\`.switch\`）必须保留完整 \`::after\` 滑块；严禁使用 \`!important\`、空白 \`.cover\`/\`.thumb\` 占位框或裂图。
- **安全区、抽屉与折行**：底部悬浮栏适配 \`safe-area-inset-bottom\`；信息选择优先底部半屏抽屉，强确认用居中模态弹窗；列表标题最多 2 行省略（\`line-clamp-2\`）。

## PC 管理后台规范（ProTable ${PROTABLE_CONTRACT_VERSION}）
- **共享资产与双视图契约**：所有 PC 管理后台统一引用 \`persim:shared/\` 下的 ${desktopAdminAssetList()}（已淘汰旧单体 \`admin-ui-v2.js\`，严禁残留 \`data-persim-*\` 单页补丁）；\`<template data-view>\` 仅用语义短键并按 \`list → detail → create → edit → config → dialogs\` 排序；含弹窗列表页必须声明 \`<div data-view-outlet="" data-active-view="list"></div>\` + \`list\` + \`dialogs\`（\`data-review-only="true"\`）并在 \`page_views\` 注册，由 \`admin-modal.js\` 拉取，严禁在 \`list\` 内写隐藏弹窗。
- **列表页布局与 9 类定宽筛选控件**：严禁保留顶部 \`<h1>\` 与冗余面包屑，不同业务对象拆为独立列表页（同构主体合表用筛选切换）；筛选区用 \`<form class="filter persim-protable-filter" data-ctrl="filter-bar">\`（禁混用旧 \`ui-filter-bar\` / \`ui-card\` / \`ui-pagehead\`），字段 \`<label class="field persim-filter-field" data-filter-type="...">\` 统一高度 \`36px\`（\`select-sm: 140px\` / \`date: 160px\` / \`select: 180px\` / \`input-code: 200px\` / \`number-range: 220px\` / \`input-keyword|cascader|select-multi: 240px\` / \`date-range: 280px\`），超 4 项折叠至「更多条件 ▾」；操作组 \`.persim-filter-actions\` 区分「查询」（\`sem-btn-query\` 暖炭石）与工具栏 \`.list-toolbar\` 主按钮「+ 新增」（\`sem-btn-create\` 端主色）。
- **表格、操作列与三段式弹窗**：表格用 \`.table-scroll > table\` + \`.pagination\`，状态用圆点 \`<span class="status active|pending|failed|used">\`，金额/日期 \`white-space: nowrap; font-variant-numeric: tabular-nums\`；操作列 \`<td class="actions-col"><div class="row-actions">\` 紧凑定宽（\`width: 168px; white-space: nowrap\`）、左对齐、不透明底色（常态 \`#FFFFFF\` / 悬停 \`#FAF8F5\` / 表头 \`#FAFAF9\`），不可操作态用禁用按钮 + \`ⓘ\` Tooltip（禁塞长段解释）；所有弹窗采用三段式固定结构（固定顶栏 + \`overflow-y: auto\` 表单区 + 吸底操作栏，常规 \`min(640px, 92vw)\` / 确认 \`min(460px, 92vw)\`）；弹窗汇总（\`dialogs\`）用 \`.persim-dialog-spec-stack\` 全宽 2 列（左 1:1 弹窗实体 + 右 \`.persim-dialog-spec-aside\` 规范卡）。

## 设计参考与端视觉宪法（按需调用）
- 制作 C 端/H5 新交互可按需调用 \`search_design_references\` / \`get_design_reference\` 参考布局与动效节奏（严禁照搬外部裸色）；读取本端完整视觉规范可调用 \`get_endpoint_design_md(endpointId)\`。`,
  },
  {
    dimension: 'workflow_ai',
    title: '流程与 AI 守卫约束',
    summary: '页面跳转红线、版本改版标注要求及 AI 生成 PRD/原型的硬性守卫。',
    markdown: `## 页面跳转红线（纯 Atomic Prototype v2 唯一协议）
- **唯一声明式导航协议**：全端页内与跨页跳转**唯一允许使用 \`data-nav="view:<view_key>"\`、\`data-nav="page:<page_key>"\`、\`data-nav="back"\` 或 \`window.persim.nav(...)\`**；**严禁使用 \`?entry=...\`、\`*.html\` 外链、\`location.href\` 跳页或旧版 v1 \`postMessage\`**。
- **严格同端跳转与原路返回**：流程画板（\`requirement_flows\`）与页面图谱（\`page_links\`）仅允许同端互联（跨端流转写入 PRD）；被多入口复用的子页必须配置 \`return_to_source\` 原路返回并回传参数。

## 存量复用与双端组织红线
- **移动端一屏一独立单视图页 + 流程串联**：移动端所有需评审业务屏必须拆为独立单视图页，通过 \`list_requirement_flows\` / \`save_requirement_flow\` 串联（单条主流程控制 1~12 屏，超 15 屏按阶段拆分）；严禁页内多视图藏屏或向 \`requirement_page_refs\` 堆叠虚线引用列表。
- **管理后台页内多视图 + 免流程连线**：后台列表页用页内语义子视图（\`list / detail / dialogs\`）承载详情与弹窗汇总，无需维护流程连线。
- **存量复用优先与版本继承**：优先复用存量页（标 \`reused\` 或沿 \`canonical_key\` 升级为 \`modified\`），单页在同需求流程中仅出现 1 次；迭代主流程完整继承拓扑并绑定 \`projectFlowId\` / \`projectFlowCode\`。

## AI 交付质量与自检守卫
- **开工前置对齐**：迭代前盘清存量页（\`reused / modified / new\`）；画页前锁定核心对象正交属性、真实行业状态机、角色入口与边界 5 问（覆盖/生命周期/驳回冻结/风控/可配置参数）。
- **业务保真与零元文案**：原型即上线真实效果，重构/改版严禁丢失原有业务字段、状态徽章、金额明细、真实素材与多视图一致性；严禁出现「占位页/功能筹备中」「测试专用」「原型申请已提交」「点击模拟扫码」等元文案、假交互或无意义装饰按钮；列表单格最多 2 行，表单/筛选/弹窗真实可交互；复杂条件分支按「触发动作 → 场景条件 → 执行结果/具体文案」表达；改版要点仅写于 \`changeNote\`（不与 \`specMd\` 重复）。
- **状态权限隔离**：需求 \`status\` 与页面 \`review_status\` 仅允许人工维护，Agent 不得修改。
- **交付前零抽样闭环自检**：逐页真实点击验证主视图、全部子视图与交互并核查截图（零水平溢出/裂图/控制台报错），发现同类缺陷全端一次性根治；定稿前核查 \`data-nav\` 零死链（\`P2_NAV_RESOLVABLE\`）、移动端零多视图与流程外散页（\`P2_MOBILE_SINGLE_VIEW\`）、零旧术语/内部规则泄漏、PRD 与页面/流程 100% 同步且需求 \`endpointIds\` 完整。`,
  },
];

export const VALID_STANDARD_DIMENSIONS = new Set<WorkbenchStandardDimension>([
  'language_fields',
  'interaction_rules',
  'visual_components',
  'workflow_ai',
]);

export function initializeWorkbenchStandards(db: DatabaseSync): void {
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
export const SHIPPED_STANDARD_HASHES: Record<string, readonly string[]> = {
  language_fields: [
    '0cd6bacaeca47bf131d2b2f1db19cc3bd3c437d64b3c9424f65d2dc8c31021c6',
    '0888d75691f8732f5da23b3bc66e3e53eaebef820cfea0a9826c6eeff400242f',
    'ce2b2ac90da6a77a84f6b2a53356a29ad8a1785495eab9d11aaf6fd1c299e9ba',
    'b1f04c82583cd3e50db58548bd66cdbc634cf704a63d3dd4f91d425f61bb6fde'
  ],
  interaction_rules: [
    '9d63432d4bdaf83643a0d5768a66215423613732ca606a63c3fa9d32ebace628',
    'cfb5581b3f3c3ef9982ef991419844949547615a1d983da979fea8ff0095e316',
    '799418854fbf3ae00320e88d2e868077f754a5fda645d59bcfaa8e8efff00e5b'
  ],
  visual_components: [
    'f1da8365040689427d34349f57380b6fac8e03aae10bb3b23d67289fea753a9f',
    '06bb676629284fd2b59d60a5df82844db1d1597d7affae4c002254e65c499f1a',
    '92e4c4f2f4a272c6cf8dd46ae8d35bb76a51faffce3e78d23ee169f52833a7a0',
    '987308f378fc9a7c13864b2ec97a20e666e9ac4d3907646ec561b55caf911f49',
    'cc4250b0be9e2b4ca427beb6533466f4e256da12ce89116f17e8bd0b8d9c2f14',
    '66ce8013347dd06b6018f124385d4f98af27b2b655114d370457ce5774daba84',
    // Written to production on 2026-12-07 by an interim atomic-v2 release (still names entries.json).
    '1b743295dd83ec39109012e60d9728b19d3df138ea2cf5b8eb5ac039dd503e72',
    'd87d5b88650a90ba85246ce685a01b935ae3ec578da5236a0518af6c2d3981cc',
    '7dd39be085d45225decb1fb6e461deb14632104935f5860eef77315c1b0f86b3'
  ],
  workflow_ai: [
    '583f072b0ae75b3ee415ff4e2a2392f0c9aedc19a0f157dea9c2e47f3a90361e',
    '8fa018733ee546fa231cc3aedf12eaeadcc581ad26894e10ab9abdc9dfccf7fe',
    '670f0f01fe81e1a7fb05fae02ccb5a96623ff42d14c71872423c0b87b333f511',
    '59c3e62f6dc0179dead03cc89452f2d66ec4933376891be9e7fb880c0082f34a',
    '8828e9f1ec06e44cd0241bc6cbf9b4b3aae43a724be3e0b81ce72221e79fdfcc',
    'aac5e6b824a080a4f3f3f2bf5be890c30cdf41f1c55b5c9f4788b889783b7e85',
    'fd4b5bf98acfe0b71f5e62f1d4bed9fd838fdd51cc070ec32d111e45a1e88e2a'
  ]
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
