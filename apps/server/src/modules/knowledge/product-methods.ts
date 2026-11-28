import type { TaskRuleScene } from '@persim/shared';

export const BUILTIN_KNOWLEDGE_RULES: Array<{
  id: string;
  category: 'rule';
  scene: TaskRuleScene;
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
  {
    id: 'task_discovery_problem', category: 'rule', scene: 'discovery',
    title: '用事实定义用户问题',
    content: '立项或调研时，写出具体用户、最近一次遇到问题的情境、当前替代办法及影响。关联访谈原话、工单或行为数据；缺少证据的判断标为假设。'
  },
  {
    id: 'task_discovery_choice', category: 'rule', scene: 'discovery',
    title: '比较投入与最小验证',
    content: '决定优先级时，把候选方案与维持现状放在一起比较收益、成本和依赖。给出最小验证、继续或停止的阈值，以及本期暂缓项。'
  },
  {
    id: 'task_discovery_metric', category: 'rule', scene: 'discovery',
    title: '定义成功与代价',
    content: '围绕用户实际获得价值的行为指定一个结果指标，写明公式、基线、观察窗口和质量护栏。基线缺失时说明如何采集。'
  },
  {
    id: 'task_prd_access', category: 'rule', scene: 'prd',
    title: '定义角色和数据范围',
    content: '涉及受限操作时，列出角色、可见数据和允许动作。给出一个允许和一个拒绝样例，并说明用户看到的结果。'
  },
  {
    id: 'task_prototype_focus', category: 'rule', scene: 'prototype',
    title: '让关键任务可辨认',
    content: '用业务样例走查首屏。主操作难找时提高其层级；多个按钮争夺注意时降低次要操作的强调程度。核对数字对齐、键盘焦点及普通正文至少 4.5∶1 的对比度。'
  },
  {
    id: 'task_engineering_contract', category: 'rule', scene: 'engineering',
    title: '核对接口和存量兼容',
    content: '接口变更时核对调用方、字段类型、必填项、默认值和枚举。列出参数错误、权限拒绝与写入冲突的返回及用户反馈；用一条旧记录和一条新记录验证兼容。'
  },
  {
    id: 'task_engineering_plan', category: 'rule', scene: 'engineering',
    title: '拆分可验证的交接单元',
    content: '跨模块改动列出依赖顺序、责任边界和逐步验证办法。重要取舍记录备选项、选择依据及会触发重评的条件。'
  },
  {
    id: 'task_review_trace', category: 'rule', scene: 'review',
    title: '把验收结论连回需求',
    content: '对每个目标写明前置条件、操作和可观察结果，覆盖主路径以及适用的权限、异常或并发边界。区分当次实测、未测和失败，附上对应记录。'
  },
  {
    id: 'task_review_triage', category: 'rule', scene: 'review',
    title: '按影响处理缺陷',
    content: '发现偏差时记录环境、触发步骤、预期与实际、影响范围和回归办法。标明阻断交付的问题及负责人，关闭前复验。'
  },
  {
    id: 'task_release_readiness', category: 'rule', scene: 'release',
    title: '核对放量和停止条件',
    content: '发版前核对版本、依赖、负责人和支持渠道；需灰度时明确首批用户、观察指标、停止阈值、回退与数据补偿步骤。'
  },
  {
    id: 'task_learn_outcomes', category: 'rule', scene: 'learn',
    title: '核对上线后的实际结果',
    content: '对照原假设和基线，使用同一指标口径按时段或用户批次比较结果与护栏。写明样本局限和其他可能原因，再决定继续、调整或停止。'
  },
  {
    id: 'task_learn_action', category: 'rule', scene: 'learn',
    title: '把复盘落到下一次验证',
    content: '用事件时间线和证据说明预期与实际的差距。每项整改给出负责人、期限和验证信号；验证有效的做法再提议加入项目规则。'
  },
  {
    id: 'task_prd_state', category: 'rule', scene: 'prd',
    title: '明确状态流转',
    content: '涉及状态变化时，写明谁能执行、前置状态、目标状态以及失败后的可见结果。'
  },
  {
    id: 'task_prd_scope', category: 'rule', scene: 'prd',
    title: '划定本期范围',
    content: '标明本期交付与延期项。每个交付目标给出可观察、可验证的完成条件。'
  },
  {
    id: 'task_prd_data', category: 'rule', scene: 'prd',
    title: '统一关键字段口径',
    content: '涉及金额、时间或统计数据时，列出单位、数据来源、空值和边界样例。'
  },
  {
    id: 'task_prototype_states', category: 'rule', scene: 'prototype',
    title: '补全异常与恢复路径',
    content: '对异步操作呈现加载、空数据和失败状态。给出重试或返回路径，并保留用户已输入的内容。'
  },
  {
    id: 'task_prototype_interaction', category: 'rule', scene: 'prototype',
    title: '验证主流程可操作',
    content: '从页面入口走到任务完成，检查关键操作有反馈。键盘操作和窄屏布局都应能完成主流程。'
  },
  {
    id: 'task_prototype_system', category: 'rule', scene: 'prototype',
    title: '复用端内设计约定',
    content: '制作页面前核对当前端的壳层、组件和设计令牌。为新增样式说明现有组件不能满足的具体场景。'
  },
  {
    id: 'task_release_audience', category: 'rule', scene: 'release',
    title: '写清用户收益与入口',
    content: '针对受影响的用户角色，说明发生了什么变化、带来什么收益，以及从哪里开始使用。'
  },
  {
    id: 'task_release_evidence', category: 'rule', scene: 'release',
    title: '核对发布范围',
    content: '按实际交付版本核对已验收需求，区分已发布、灰度中和计划中的能力。'
  },
  {
    id: 'task_release_recovery', category: 'rule', scene: 'release',
    title: '交代迁移与恢复',
    content: '涉及数据或操作流程迁移时，写清生效时间、用户要做的事以及遇到问题时的恢复或求助路径。'
  },
];

export function isBuiltinKnowledgeRule(id: string): boolean {
  return BUILTIN_KNOWLEDGE_RULES.some(rule => rule.id === id);
}
