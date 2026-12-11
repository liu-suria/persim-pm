import type { TaskRuleScene } from '@persim/shared';

export const BUILTIN_KNOWLEDGE_RULES: Array<{
  id: string;
  category: 'rule';
  scene: TaskRuleScene;
  title: string;
  content: string;
}> = [
  {
    id: 'task_prototype_page_granularity',
    category: 'rule',
    scene: 'prototype',
    title: '纯 v2 双端页面粒度与纯文案禁建页规范',
    content: [
      '1. **移动端一屏一独立单视图页**：每个需评审的业务屏、表单页、独立状态页对应唯一页面编号（`<端前缀>-<三位号>-vN`），严禁把独立业务屏藏在页内多 `<template data-view>` 或已废弃的 `entries` 中。',
      '2. **管理后台子视图收敛**：后台列表页采用单一 `index.html` 内的 `list / detail / dialogs` 子视图收敛同页弹窗与详情，严禁把弹窗拆成独立页面编号。',
      '3. **纯 Toast / 校验提示禁建页**：轻提示（Toast）、表单校验报错、按钮禁用原因等纯文案交互严禁单独新建原型页面，统一沉淀在当前页面 `specMd` 的 `## 校验提示与文案` 章节（每条格式：`- **触发场景**：精确提示文案`）。'
    ].join('\n')
  },
  {
    id: 'task_prototype_endpoint_delivery',
    category: 'rule',
    scene: 'prototype',
    title: '双端差异化交付规范：管理后台字段弹窗优先 vs 移动端流转闭环',
    content: [
      '1. **管理后台（Desktop Admin）**：按 `menuPath`（`一级菜单/二级菜单`）树状归档列表页、详情页与弹窗汇总（`persim:shared/desktop/admin-*`），0 页内业务 Tab，**免维护跨页流转连线**，聚焦筛选分层、字段字典、操作权限与 4 节标准 `specMd`。',
      '2. **移动端（App / 小程序 / H5）**：按端配置内容视口交付单视图页，通过 `data-nav="page:<page_key>"` / `back` 与 `list_requirement_flows` / `save_requirement_flow` 串联主流程闭环（不往 `requirement_page_refs` 塞虚线引用），存量公共页直接原样复用，严禁重复造页。'
    ].join('\n')
  },
  {
    id: 'task_prd_document_mode',
    category: 'rule',
    scene: 'prd',
    title: '双轨需求文档模式（prd 完整规格 vs quick_spec 轻量变更单）规范',
    content: [
      '1. **`prd` 模式（完整需求规格）**：适用于 0→1 新模块或复杂跨端流程改造，交付结构化需求级唯一 PRD Markdown（显式含本期范围与不做项、边界排雷与验收标准）+ 原型 + 页面旁注 `specMd`。',
      '2. **`quick_spec` 模式（轻量变更单）**：适用于加筛选项、改文案、加弹窗或局部字段调整，免写重型长篇 PRD，直接将全部变更点、校验文案、计算精度与未变更声明精确落入目标页面的 4 节标准 `specMd` 中。'
    ].join('\n')
  },
  {
    id: 'task_prototype_table_filters',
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
    content: '从目标用户最近一次遇到问题的经历入手，记录情境、替代办法和影响，附访谈原话、工单或行为记录。多位用户意见不同时保留反例和样本范围。把用户提出的功能与其要完成的事分开，待证判断标为假设。'
  },
  {
    id: 'task_discovery_choice', category: 'rule', scene: 'discovery',
    title: '比较投入与最小验证',
    content: '把候选方案和维持现状放在一起比较收益、成本及依赖。找出一旦错误就会改变选择的假设，优先用最低成本验证它。事先写下继续或停止的阈值，以及本期暂缓项。'
  },
  {
    id: 'task_discovery_metric', category: 'rule', scene: 'discovery',
    title: '定义成功与代价',
    content: '选一个代表用户实际获得价值的行为，写清计量单位、公式、基线、观察窗口和质量护栏。使用比率时明确分母和去重方式。基线缺失时说明如何采集。'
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
    content: '变更接口时核对调用方、字段类型、必填项、默认值和枚举。用新旧记录验证兼容，同时核对参数错误、拒绝访问和冲突时的响应及界面反馈。涉及写入时验证重复提交的实际结果。'
  },
  {
    id: 'task_engineering_plan', category: 'rule', scene: 'engineering',
    title: '拆分可验证的交接单元',
    content: '跨模块改动按可单独验证的业务结果拆分，写明依赖顺序、责任边界和每步验收。关键取舍记录备选项、依据及重评条件。可行性未知时，限定试验时间并说明什么证据足以做决定。'
  },
  {
    id: 'task_review_trace', category: 'rule', scene: 'review',
    title: '把验收结论连回需求',
    content: '每个目标关联前置条件、操作、预期结果和实测记录。按风险选择主路径及权限、边界值、并发等用例。区分通过、失败、未测；关键行为缺少证据时说明发布决定受何影响。'
  },
  {
    id: 'task_review_triage', category: 'rule', scene: 'review',
    title: '按影响处理缺陷',
    content: '发现偏差时记录环境、触发步骤、预期与实际、影响范围和回归办法。标明阻断交付的问题及负责人，关闭前复验。'
  },
  {
    id: 'task_release_readiness', category: 'rule', scene: 'release',
    title: '核对放量和停止条件',
    content: '发版前核对版本、依赖、负责人和支持渠道。分批放量时，写明首批用户、观察时长、扩大或停止的阈值和决定人。回退前核对已写入数据，列出补偿办法及恢复后的验证动作。'
  },
  {
    id: 'task_learn_outcomes', category: 'rule', scene: 'learn',
    title: '核对上线后的实际结果',
    content: '按原假设的口径比较上线前后结果与护栏；比较不同批次时使用相同的观察时长。随机实验先检查分组比例和样本量，再解释效果大小及不确定性。记录其他可能原因，决定继续、调整或停止。'
  },
  {
    id: 'task_learn_action', category: 'rule', scene: 'learn',
    title: '把复盘落到下一次验证',
    content: '用事件时间线和证据说明预期与实际的差距。每项整改给出负责人、期限和验证信号；验证有效的做法再提议加入项目规则。'
  },
  {
    id: 'task_prd_state', category: 'rule', scene: 'prd',
    title: '明确状态流转',
    content: '涉及状态变化时，写明触发人、前置条件、目标状态及失败时的反馈，用允许和被拒的操作各验证一次。多个条件共同决定结果时，逐项检查遗漏和冲突。'
  },
  {
    id: 'task_prd_scope', category: 'rule', scene: 'prd',
    title: '划定本期范围',
    content: '标明本期交付与延期项。每个交付目标给出可观察、可验证的完成条件。'
  },
  {
    id: 'task_prd_data', category: 'rule', scene: 'prd',
    title: '统一关键字段口径',
    content: '为关键字段指定权威来源、单位、精度、允许值和边界样例。区分零值、缺失与不适用；跨端展示或导出时，用同一条记录核对口径。'
  },
  {
    id: 'task_prototype_states', category: 'rule', scene: 'prototype',
    title: '补全异常与恢复路径',
    content: '异步操作要能区分加载、无数据和失败。失败时保留已输入内容并提供重试或返回路径；提交超时且结果未知时，先让用户核对提交结果，再决定是否重试。'
  },
  {
    id: 'task_prototype_interaction', category: 'rule', scene: 'prototype',
    title: '验证主流程可操作',
    content: '从入口走到任务完成，检查关键操作有反馈。用键盘和窄屏走同一条主路径，触屏上的必需操作要能直接点击。验证记录注明使用了真机、模拟视口还是键盘。'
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
    content: '迁移时按受影响角色写明生效时间、旧新入口、用户操作和求助路径。涉及存量数据时用一条旧记录验证。停用功能时说明停用日期和替代方案；用户需要取回数据时另列最后导出日期。'
  },
];

export function isBuiltinKnowledgeRule(id: string): boolean {
  return BUILTIN_KNOWLEDGE_RULES.some(rule => rule.id === id);
}
