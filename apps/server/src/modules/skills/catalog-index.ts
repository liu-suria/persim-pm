export interface CuratedSkillEntry {
  slug: string;
  name: string;
  title: string;
  stage: 'discovery' | 'prd' | 'prototype' | 'review' | 'delivery' | 'engineering';
  summary: string;
  license: string;
  sourceRepo: string;
  sourceUrl: string;
  tags: string[];
  bundledBody: boolean;
  /** Present only for MIT-licensed bundled L1 skills that ship with Persim PM. */
  body?: string;
}

export const CURATED_SKILLS_CATALOG: CuratedSkillEntry[] = [
  {
    "slug": "impeccable-polish",
    "name": "impeccable polish",
    "title": "去 AI 味终极打磨（impeccable polish）",
    "stage": "prototype",
    "summary": "消除通用紫蓝渐变、模板卡片感等“AI slop”，提升真实产品质感",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "polish"
    ],
    "bundledBody": true,
    "body": "---\nname: impeccable-polish\ndescription: 消除通用 AI 模板感与廉价渐变，提升高保真原型的真实产品质感\nstage: prototype\nlicense: MIT\n---\n\n# Impeccable 去 AI 味终极打磨（Polish）\n\n## 打磨原则\n1. **移除 AI Slop**：禁止无意义的紫蓝霓虹渐变、过厚阴影、装饰性大圆角套娃与堆砌图标。\n2. **克制色板**：90% 表面保持中性暖白/浅灰，主品牌色仅用于主操作按钮、激活态与关键指标锚点。\n3. **精准间距与对齐**：严格遵循 4pt/8pt 网格，表格与列表字段对齐，状态徽章高度一致。\n4. **真实业务数据**：用贴近真实业务的中文样本数据替换 \"Lorem ipsum\" 或 \"测试数据123\"。"
  },
  {
    "slug": "impeccable-audit",
    "name": "impeccable audit",
    "title": "界面技术与体验审计（impeccable audit）",
    "stage": "prototype",
    "summary": "按 P0-P3 分级巡检无障碍、响应性、主题色与布局溢出",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/tests/oracle/workspaces/ctx-pin/.claude/skills/audit/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "audit"
    ],
    "bundledBody": true,
    "body": "---\nname: impeccable-audit\ndescription: 按 P0-P3 分级审计原型页面的视觉层级、端壳一致性、对比度与无障碍\nstage: prototype\nlicense: MIT\n---\n\n# Impeccable 界面与体验质量审计\n\n## 审查清单\n1. **端壳与结构一致**：页面是否遵循当前产品端的 AppShell 契约（固定侧栏/顶栏/底栏与主内容槽位）？\n2. **信息密度与留白**：一屏内是否存在超过 3 个同等强度的主按钮？卡片嵌套是否超过 2 层？\n3. **可读性与对比度**：正文与背景对比度 >= 4.5:1，数字列使用 `tabular-nums`，禁用无意义的模糊百分比。\n4. **高频操作与破坏性防呆**：常用动作一键直达；删除/覆盖/归档等破坏性操作必须有二次确认与明确后果说明。\n5. **交互态完备**：是否包含默认态、空态、加载态、错误态与表单校验提示？"
  },
  {
    "slug": "impeccable-bolder",
    "name": "impeccable bolder",
    "title": "视觉表现力增强（impeccable bolder）",
    "stage": "prototype",
    "summary": "为偏平淡的营销/首页/大屏注入更强视觉层级与品牌张力",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "bolder"
    ],
    "bundledBody": true,
    "body": "---\nname: impeccable-bolder\ndescription: 为 C 端首页、营销着陆页与演示首屏注入清晰视觉锚点与品牌张力\nstage: prototype\nlicense: MIT\n---\n\n# Impeccable 视觉表现力增强（Bolder）\n\n## 增强策略\n1. 建立明确的首屏视觉焦点（Hero 标题字重对比、核心指标大字号 + 清晰行动入口）。\n2. 强化品牌主色与辅助暖色的层级对比，同时保持 WCAG AA 对比度达标。\n3. 用 Bento 栅格或非对称布局打破千篇一律的三列等宽卡片。"
  },
  {
    "slug": "impeccable-quieter",
    "name": "impeccable quieter",
    "title": "视觉降噪与克制（impeccable quieter）",
    "stage": "prototype",
    "summary": "收敛过度花哨的阴影/渐变/动效，转向苹果式克制专业风",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "quieter"
    ],
    "bundledBody": true,
    "body": "---\nname: impeccable-quieter\ndescription: 收敛 B 端后台与工作台的视觉噪音，回归克制高效的专业风格\nstage: prototype\nlicense: MIT\n---\n\n# Impeccable 视觉降噪与克制（Quieter）\n\n## 降噪动作\n1. 将多余的实心按钮降级为描边次按钮或文字链接，一屏只留 1 个主 CTA。\n2. 减少卡片边框与背景色块层级，用留白和 1px 细分割线建立分区。\n3. 收敛持续晃动/呼吸动效，仅在用户操作后的状态切换给出 160ms~240ms 柔和反馈。"
  },
  {
    "slug": "impeccable-simplify",
    "name": "impeccable simplify",
    "title": "界面结构减法（impeccable simplify）",
    "stage": "prototype",
    "summary": "剥离冗余嵌套容器与干扰元素，聚焦核心用户任务",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "simplify"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-clarify",
    "name": "impeccable clarify",
    "title": "信息层级与微文案清晰化（impeccable clarify）",
    "stage": "prototype",
    "summary": "优化按钮标签、空态引导、错误提示，做到“界面自己说明自己”",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "clarify"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-colorize",
    "name": "impeccable colorize",
    "title": "语义色彩与对比度校准（impeccable colorize）",
    "stage": "prototype",
    "summary": "按 WCAG 校准主色/辅色/语义色对比度，避免发灰发脏",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "colorize"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-animate",
    "name": "impeccable animate",
    "title": "克制微交互动效（impeccable animate）",
    "stage": "prototype",
    "summary": "为状态切换、弹窗、列表增删注入高性能 GPU 过渡动画",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "animate"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-distill",
    "name": "impeccable distill",
    "title": "核心信息提纯（impeccable distill）",
    "stage": "prototype",
    "summary": "提炼高密度数据页的视觉锚点与扫描路径",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "distill"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-delight",
    "name": "impeccable delight",
    "title": "恰到好处的愉悦反馈（impeccable delight）",
    "stage": "prototype",
    "summary": "在完成态、空态、里程碑节点设计克制的正向微反馈",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "delight"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-normalize",
    "name": "impeccable normalize",
    "title": "跨页视觉一致性归一化（impeccable normalize）",
    "stage": "prototype",
    "summary": "统一同端多页的间距、圆角、字号与按钮高度",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "normalize"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-onboard",
    "name": "impeccable onboard",
    "title": "首次使用引导设计（impeccable onboard）",
    "stage": "prototype",
    "summary": "设计空项目/新功能的分步引导与空态转化路径",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "onboard"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-typeset",
    "name": "impeccable typeset",
    "title": "字体排印与阅读节奏（impeccable typeset）",
    "stage": "prototype",
    "summary": "规范中英文混排、行高、tabular-nums 等宽数字与标题层级",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "typeset"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-arrange",
    "name": "impeccable arrange",
    "title": "栅格与空间布局编排（impeccable arrange）",
    "stage": "prototype",
    "summary": "优化卡片密度、8pt 栅格对齐与非对称驾驶舱布局",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "arrange"
    ],
    "bundledBody": false
  },
  {
    "slug": "web-design-guidelines",
    "name": "web-design-guidelines",
    "title": "Vercel Web 界面规范（web-design-guidelines）",
    "stage": "prototype",
    "summary": "按 Vercel 官方 Web Interface Guidelines 逐条核查交互与无障碍",
    "license": "See source repo",
    "sourceRepo": "vercel-labs/agent-skills",
    "sourceUrl": "https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md",
    "tags": [
      "prototype",
      "web",
      "design",
      "guidelines"
    ],
    "bundledBody": false
  },
  {
    "slug": "theme-factory",
    "name": "theme-factory",
    "title": "品牌主题工坊（theme-factory）",
    "stage": "prototype",
    "summary": "根据行业与品牌色自动生成成套表面色、边框、字色与状态色阶",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/blob/main/skills/theme-factory/SKILL.md",
    "tags": [
      "prototype",
      "theme",
      "factory"
    ],
    "bundledBody": false
  },
  {
    "slug": "tailwind-v4-design-tokens",
    "name": "tailwind-v4-design-tokens",
    "title": "Tailwind v4 语义变量规范（tailwind-v4-design-tokens）",
    "stage": "prototype",
    "summary": "约束 AI 仅使用 @theme 语义变量与 OKLCH 色阶，禁用裸 hex",
    "license": "BSD-3-Clause",
    "sourceRepo": "Lombiq/Tailwind-Agent-Skills",
    "sourceUrl": "https://github.com/Lombiq/Tailwind-Agent-Skills",
    "tags": [
      "prototype",
      "tailwind",
      "v4",
      "design",
      "tokens"
    ],
    "bundledBody": false
  },
  {
    "slug": "design-system-master-md",
    "name": "design-system-master-md",
    "title": "持久化设计系统真源（design-system-master-md）",
    "stage": "prototype",
    "summary": "生成 design-system/MASTER.md 及页面级覆盖规则，防跨页漂移",
    "license": "MIT",
    "sourceRepo": "nextlevelbuilder/ui-ux-pro-max-skill",
    "sourceUrl": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    "tags": [
      "prototype",
      "design",
      "system",
      "master",
      "md"
    ],
    "bundledBody": false
  },
  {
    "slug": "bento-grid-dashboard",
    "name": "bento-grid-dashboard",
    "title": "Bento 卡片看板布局（bento-grid-dashboard）",
    "stage": "prototype",
    "summary": "将复杂运营数据组织为高可读的 Bento 栅格模块",
    "license": "MIT",
    "sourceRepo": "nextlevelbuilder/ui-ux-pro-max-skill",
    "sourceUrl": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    "tags": [
      "prototype",
      "bento",
      "grid",
      "dashboard"
    ],
    "bundledBody": false
  },
  {
    "slug": "mobile-touch-ergonomics",
    "name": "mobile-touch-ergonomics",
    "title": "移动端触控人机规范（mobile-touch-ergonomics）",
    "stage": "prototype",
    "summary": "强制 44×44px 点击热区、拇指热区底栏、安全区 safe-area 留白",
    "license": "See source repo",
    "sourceRepo": "finfin/awesome-frontend-skills",
    "sourceUrl": "https://github.com/finfin/awesome-frontend-skills",
    "tags": [
      "prototype",
      "mobile",
      "touch",
      "ergonomics"
    ],
    "bundledBody": false
  },
  {
    "slug": "high-density-b2b-table",
    "name": "high-density-b2b-table",
    "title": "B 端高密度表格与筛选规范（high-density-b2b-table）",
    "stage": "prototype",
    "summary": "规范冻结列、批量操作栏、高级筛选折叠与状态徽章",
    "license": "See source repo",
    "sourceRepo": "finfin/awesome-frontend-skills",
    "sourceUrl": "https://github.com/finfin/awesome-frontend-skills",
    "tags": [
      "prototype",
      "high",
      "density",
      "b2b",
      "table"
    ],
    "bundledBody": false
  },
  {
    "slug": "empty-loading-error-states",
    "name": "empty-loading-error-states",
    "title": "全状态界面补全（empty-loading-error-states）",
    "stage": "prototype",
    "summary": "强制每页补齐加载骨架屏、空态、报错重试与无权限态",
    "license": "See source repo",
    "sourceRepo": "finfin/awesome-frontend-skills",
    "sourceUrl": "https://github.com/finfin/awesome-frontend-skills",
    "tags": [
      "prototype",
      "empty",
      "loading",
      "error",
      "states"
    ],
    "bundledBody": false
  },
  {
    "slug": "dark-mode-contrast-audit",
    "name": "dark-mode-contrast-audit",
    "title": "深浅双色一致性校验（dark-mode-contrast-audit）",
    "stage": "prototype",
    "summary": "校验深色模式下的表面层级、遮罩、焦点环与字色对比度",
    "license": "See source repo",
    "sourceRepo": "finfin/awesome-frontend-skills",
    "sourceUrl": "https://github.com/finfin/awesome-frontend-skills",
    "tags": [
      "prototype",
      "dark",
      "mode",
      "contrast",
      "audit"
    ],
    "bundledBody": false
  },
  {
    "slug": "micro-copy-ux-writing",
    "name": "micro-copy-ux-writing",
    "title": "UX 界面微文案打磨（micro-copy-ux-writing）",
    "stage": "prototype",
    "summary": "将技术术语改写为自然、可操作、低焦虑的界面提示文案",
    "license": "MIT",
    "sourceRepo": "VoltAgent/awesome-agent-skills",
    "sourceUrl": "https://github.com/VoltAgent/awesome-agent-skills",
    "tags": [
      "prototype",
      "micro",
      "copy",
      "ux",
      "writing"
    ],
    "bundledBody": false
  },
  {
    "slug": "responsive-breakpoint-matrix",
    "name": "responsive-breakpoint-matrix",
    "title": "多端响应式断点适配（responsive-breakpoint-matrix）",
    "stage": "prototype",
    "summary": "定义手机、窄窗、平板、宽屏四档断点下的栅格折行规则",
    "license": "MIT",
    "sourceRepo": "VoltAgent/awesome-agent-skills",
    "sourceUrl": "https://github.com/VoltAgent/awesome-agent-skills",
    "tags": [
      "prototype",
      "responsive",
      "breakpoint",
      "matrix"
    ],
    "bundledBody": false
  },
  {
    "slug": "form-validation-ux",
    "name": "form-validation-ux",
    "title": "复杂表单校验交互规范（form-validation-ux）",
    "stage": "prototype",
    "summary": "规范即时校验时机、错误锚点滚动、防重复提交与草稿自动保存",
    "license": "MIT",
    "sourceRepo": "VoltAgent/awesome-agent-skills",
    "sourceUrl": "https://github.com/VoltAgent/awesome-agent-skills",
    "tags": [
      "prototype",
      "form",
      "validation",
      "ux"
    ],
    "bundledBody": false
  },
  {
    "slug": "chart-data-viz-selector",
    "name": "chart-data-viz-selector",
    "title": "数据可视化图表选型（chart-data-viz-selector）",
    "stage": "prototype",
    "summary": "根据数据维度自动选择最合适图表类型与色盲友好配色",
    "license": "MIT",
    "sourceRepo": "nextlevelbuilder/ui-ux-pro-max-skill",
    "sourceUrl": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    "tags": [
      "prototype",
      "chart",
      "data",
      "viz",
      "selector"
    ],
    "bundledBody": false
  },
  {
    "slug": "design-rationale",
    "name": "design-rationale",
    "title": "设计决策说明文档（design-rationale）",
    "stage": "prototype",
    "summary": "阐述布局、信息层级与备选方案的取舍理由",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/develop-design-rationale/SKILL.md",
    "tags": [
      "prototype",
      "design",
      "rationale"
    ],
    "bundledBody": false
  },
  {
    "slug": "lean-canvas",
    "name": "lean-canvas",
    "title": "精益画布（lean-canvas）",
    "stage": "discovery",
    "summary": "1 页纸梳理问题、方案、独特卖点、渠道、成本与收入结构",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/phuryn/pm-skills/blob/main/pm-product-strategy/skills/lean-canvas/SKILL.md",
    "tags": [
      "discovery",
      "lean",
      "canvas"
    ],
    "bundledBody": true,
    "body": "---\nname: lean-canvas\ndescription: 一页纸梳理项目立项的问题、方案、独特价值、渠道、成本与关键指标\nstage: discovery\nlicense: MIT\n---\n\n# 精益画布立项梳理（Lean Canvas）\n\n## 九宫格输出框架\n1. **核心问题（Top 3）**：用户当前最痛的 3 个具体问题及现有替代方案。\n2. **目标客户群**：最先买单/最高频使用的细分角色。\n3. **独特价值主张**：一句话说清“为什么非用不可”。\n4. **核心解法**：对应 3 个问题的最小可行能力（MVP）。\n5. **关键指标（North Star）**：衡量是否成功的 1~3 个量化指标。\n6. **本期非目标（Non-Goals）**：明确本期坚决不做的范围边界。"
  },
  {
    "slug": "north-star-metric",
    "name": "north-star-metric",
    "title": "北极星指标定义（north-star-metric）",
    "stage": "discovery",
    "summary": "定义唯一核心增长指标及其可拆解的输入指标树",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills",
    "tags": [
      "discovery",
      "north",
      "star",
      "metric"
    ],
    "bundledBody": true,
    "body": "---\nname: north-star-metric\ndescription: 定义唯一北极星指标与可拆解的输入指标树，直接映射至项目 KPI\nstage: discovery\nlicense: MIT\n---\n\n# 北极星指标定义（North Star Metric）\n\n## 定义步骤\n1. **确认核心价值交换**：用户每次真正获得价值时发生的关键动作是什么？\n2. **唯一北极星指标**：写出指标名称、计算公式、统计周期与当前基线。\n3. **拆解 3~4 个输入指标**：宽度（覆盖）、深度（频次）、效率（耗时/成功率）、留存。\n4. **反向护栏指标**：明确不能以牺牲哪些质量/客诉指标为代价。"
  },
  {
    "slug": "product-vision-board",
    "name": "product-vision-board",
    "title": "产品愿景板（product-vision-board）",
    "stage": "discovery",
    "summary": "明确愿景、目标群、核心需求、产品特征与商业目标",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills",
    "tags": [
      "discovery",
      "product",
      "vision",
      "board"
    ],
    "bundledBody": false
  },
  {
    "slug": "working-backwards-prfaq",
    "name": "working-backwards-prfaq",
    "title": "亚马逊 PR/FAQ 逆向工作法（working-backwards-prfaq）",
    "stage": "discovery",
    "summary": "先写“上线当天的新闻稿 + 客户/内部 FAQ”倒推立项价值",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "working",
      "backwards",
      "prfaq"
    ],
    "bundledBody": false
  },
  {
    "slug": "ansoff-matrix",
    "name": "ansoff-matrix",
    "title": "安索夫增长矩阵（ansoff-matrix）",
    "stage": "discovery",
    "summary": "评估市场渗透、产品开发、市场开发与多元化战略路径",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/blob/main/pm-product-strategy/skills/ansoff-matrix/SKILL.md",
    "tags": [
      "discovery",
      "ansoff",
      "matrix"
    ],
    "bundledBody": false
  },
  {
    "slug": "swot-pestle-analysis",
    "name": "swot-pestle-analysis",
    "title": "SWOT 与宏观环境分析（swot-pestle-analysis）",
    "stage": "discovery",
    "summary": "系统梳理项目优势、劣势、机会、威胁及合规政策环境",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "swot",
      "pestle",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "build-buy-partner",
    "name": "build-buy-partner",
    "title": "自研/采购/合作决策（build-buy-partner）",
    "stage": "discovery",
    "summary": "评估功能自研、接第三方 SaaS 或生态合作的 ROI 与风险",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills",
    "tags": [
      "discovery",
      "build",
      "buy",
      "partner"
    ],
    "bundledBody": false
  },
  {
    "slug": "one-pager-pitch",
    "name": "one-pager-pitch",
    "title": "一页纸立项提案（one-pager-pitch）",
    "stage": "discovery",
    "summary": "提炼 5 分钟能向管理层讲清的立项核心诉求与资源需求",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "one",
      "pager",
      "pitch"
    ],
    "bundledBody": false
  },
  {
    "slug": "prioritization-advisor",
    "name": "prioritization-advisor",
    "title": "优先级框架自适应顾问（prioritization-advisor）",
    "stage": "discovery",
    "summary": "按团队阶段自动推荐 RICE/ICE/Kano/MoSCoW，避免乱套框架",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/blob/main/plugins/pm-develop/skills/prioritization-advisor/SKILL.md",
    "tags": [
      "discovery",
      "prioritization",
      "advisor"
    ],
    "bundledBody": false
  },
  {
    "slug": "kano-model-classifier",
    "name": "kano-model-classifier",
    "title": "Kano 模型需求分类（kano-model-classifier）",
    "stage": "discovery",
    "summary": "区分基本型、期望型、兴奋型与无差异需求",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "kano",
      "model",
      "classifier"
    ],
    "bundledBody": false
  },
  {
    "slug": "value-effort-matrix",
    "name": "value-effort-matrix",
    "title": "价值-成本四象限（value-effort-matrix）",
    "stage": "discovery",
    "summary": "快速识别速赢项（Quick Wins）与无底洞项",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "value",
      "effort",
      "matrix"
    ],
    "bundledBody": false
  },
  {
    "slug": "cost-of-delay-wsjf",
    "name": "cost-of-delay-wsjf",
    "title": "延迟成本 WSJF 排序（cost-of-delay-wsjf）",
    "stage": "discovery",
    "summary": "按延迟成本除以研发周期排定高紧迫度版本顺序",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "cost",
      "of",
      "delay",
      "wsjf"
    ],
    "bundledBody": false
  },
  {
    "slug": "non-goals-definer",
    "name": "non-goals-definer",
    "title": "明确“本期不做”边界（non-goals-definer）",
    "stage": "discovery",
    "summary": "主动识别范围蔓延风险并写清非目标清单",
    "license": "See source repo",
    "sourceRepo": "jasonmeans/pm-skills",
    "sourceUrl": "https://github.com/jasonmeans/pm-skills",
    "tags": [
      "discovery",
      "non",
      "goals",
      "definer"
    ],
    "bundledBody": false
  },
  {
    "slug": "business-case-roi",
    "name": "business-case-roi",
    "title": "商业 ROI 测算模型（business-case-roi）",
    "stage": "discovery",
    "summary": "量化人力成本、上线周期与预期降本增效回报",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "business",
      "case",
      "roi"
    ],
    "bundledBody": false
  },
  {
    "slug": "platform-ecosystem-map",
    "name": "platform-ecosystem-map",
    "title": "多端生态边界映射（platform-ecosystem-map）",
    "stage": "discovery",
    "summary": "划分小程序、App、PC 后台各自承载的业务场景与深度",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "platform",
      "ecosystem",
      "map"
    ],
    "bundledBody": false
  },
  {
    "slug": "foundation-sprint",
    "name": "foundation-sprint",
    "title": "极速立项冲刺工作流（foundation-sprint）",
    "stage": "discovery",
    "summary": "串联目标、差异化、假设与首期验证方案的 1 天冲刺法",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/_workflows/foundation-sprint.md",
    "tags": [
      "discovery",
      "foundation",
      "sprint"
    ],
    "bundledBody": false
  },
  {
    "slug": "discover-competitive-analysis",
    "name": "discover-competitive-analysis",
    "title": "竞品格局与机会点分析（discover-competitive-analysis）",
    "stage": "discovery",
    "summary": "结构化输出竞品功能矩阵、定价与差异化切入点",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/discover-competitive-analysis/SKILL.md",
    "tags": [
      "discovery",
      "discover",
      "competitive",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "discover-interview-synthesis",
    "name": "discover-interview-synthesis",
    "title": "访谈原始记录提纯（discover-interview-synthesis）",
    "stage": "discovery",
    "summary": "从零散客户/客服录音文字中提取高频痛点与原话证据",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/discover-interview-synthesis/SKILL.md",
    "tags": [
      "discovery",
      "discover",
      "interview",
      "synthesis"
    ],
    "bundledBody": false
  },
  {
    "slug": "discover-stakeholder-summary",
    "name": "discover-stakeholder-summary",
    "title": "干系人诉求汇总（discover-stakeholder-summary）",
    "stage": "discovery",
    "summary": "梳理老板、运营、销售、客服的真实诉求与冲突点",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/discover-stakeholder-summary/SKILL.md",
    "tags": [
      "discovery",
      "discover",
      "stakeholder",
      "summary"
    ],
    "bundledBody": false
  },
  {
    "slug": "define-jtbd-canvas",
    "name": "define-jtbd-canvas",
    "title": "JTBD 触发与切换分析（define-jtbd-canvas）",
    "stage": "discovery",
    "summary": "梳理触发事件、推力/拉力、焦虑与习惯阻力",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/define-jtbd-canvas/SKILL.md",
    "tags": [
      "discovery",
      "define",
      "jtbd",
      "canvas"
    ],
    "bundledBody": false
  },
  {
    "slug": "define-hypothesis",
    "name": "define-hypothesis",
    "title": "可证伪假设建模（define-hypothesis）",
    "stage": "discovery",
    "summary": "把模糊需求转成“如果我们做 X，Y 群体会提升 Z 指标”",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/define-hypothesis/SKILL.md",
    "tags": [
      "discovery",
      "define",
      "hypothesis"
    ],
    "bundledBody": false
  },
  {
    "slug": "win-loss-review",
    "name": "win-loss-review",
    "title": "赢单与丢单复盘（win-loss-review）",
    "stage": "discovery",
    "summary": "从销售赢单/丢单记录反推产品短板与必补能力",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "win",
      "loss",
      "review"
    ],
    "bundledBody": false
  },
  {
    "slug": "support-ticket-miner",
    "name": "support-ticket-miner",
    "title": "客服工单痛点挖掘（support-ticket-miner）",
    "stage": "discovery",
    "summary": "聚类高频客诉与咨询，识别体验硬伤与文档缺口",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "support",
      "ticket",
      "miner"
    ],
    "bundledBody": false
  },
  {
    "slug": "empathy-map",
    "name": "empathy-map",
    "title": "用户同理心地图（empathy-map）",
    "stage": "discovery",
    "summary": "从用户所见、所闻、所思、所行挖掘隐性情绪痛点",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills",
    "tags": [
      "discovery",
      "empathy",
      "map"
    ],
    "bundledBody": false
  },
  {
    "slug": "service-blueprint",
    "name": "service-blueprint",
    "title": "前后台服务蓝图（service-blueprint）",
    "stage": "discovery",
    "summary": "串联前台用户触点、后台员工动作与底层系统支撑",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "service",
      "blueprint"
    ],
    "bundledBody": false
  },
  {
    "slug": "assumption-mapping",
    "name": "assumption-mapping",
    "title": "四类核心风险假设图谱（assumption-mapping）",
    "stage": "discovery",
    "summary": "按价值、可用性、可行性、商业可持续性识别最高危假设",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/blob/main/plugins/pm-discover/skills/assumption-mapping/SKILL.md",
    "tags": [
      "discovery",
      "assumption",
      "mapping"
    ],
    "bundledBody": false
  },
  {
    "slug": "experiment-design-card",
    "name": "experiment-design-card",
    "title": "最小验证实验卡（experiment-design-card）",
    "stage": "discovery",
    "summary": "设计低成本验证方案（假门测试/原型走查）验证假设",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills",
    "tags": [
      "discovery",
      "experiment",
      "design",
      "card"
    ],
    "bundledBody": false
  },
  {
    "slug": "proto-persona-builder",
    "name": "proto-persona-builder",
    "title": "极速原型画像构建（proto-persona-builder）",
    "stage": "discovery",
    "summary": "在缺乏大样本调研时快速构建可迭代验证的假设画像",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills",
    "tags": [
      "discovery",
      "proto",
      "persona",
      "builder"
    ],
    "bundledBody": false
  },
  {
    "slug": "switching-cost-audit",
    "name": "switching-cost-audit",
    "title": "用户迁移成本评估（switching-cost-audit）",
    "stage": "discovery",
    "summary": "评估老用户从旧流程切到新版本时的学习与数据迁移阻力",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "discovery",
      "switching",
      "cost",
      "audit"
    ],
    "bundledBody": false
  },
  {
    "slug": "design-sprint-facilitator",
    "name": "design-sprint-facilitator",
    "title": "5 天设计冲刺剧本（design-sprint-facilitator）",
    "stage": "discovery",
    "summary": "串联理解、发散、收敛、高保真原型与 5 人测试全流程",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "discovery",
      "design",
      "sprint",
      "facilitator"
    ],
    "bundledBody": false
  },
  {
    "slug": "pm-critic",
    "name": "pm-critic",
    "title": "对抗式 PRD 挑刺评审（pm-critic）",
    "stage": "prd",
    "summary": "以挑剔的资深架构师/QA 视角红队审视 PRD，抓逻辑漏洞与歧义",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/agents/pm-critic.md",
    "tags": [
      "prd",
      "pm",
      "critic"
    ],
    "bundledBody": true,
    "body": "---\nname: pm-critic\ndescription: 批判性评审 PRD 质量、异常路径、权限矩阵与可验收标准\nstage: prd\nlicense: MIT\n---\n\n# PRD 批判性评审官（PM Critic）\n\n## 目标\n在进入原型绘制和研发排期前，系统性暴露 PRD 中的逻辑漏洞、隐含假设、边界缺失与不可测描述。\n\n## 审查维度（逐项打分并给出修改建议）\n1. **业务目标与非目标**：是否明确解决了谁的什么问题？是否写清本期不做什么（Out of Scope）？\n2. **角色与权限矩阵**：是否列出每个角色的可见范围与可操作动作？受限角色访问越界如何兜底？\n3. **状态机与流转**：核心实体的每个状态是否定义了合法迁移路径、前置条件与终态？\n4. **异常流与空态**：网络失败、并发冲突、空列表、超长文本、重复提交、权限变更如何处理？\n5. **可验收标准（AC）**：每条核心需求是否至少具备 2 条可验证的 Given-When-Then 验收用例？\n\n## 输出格式\n- **P0 阻塞项**（必须补齐才可定稿）\n- **P1 建议补齐**（影响研发理解或边界体验）\n- **可直接粘贴回 PRD 的补丁段落**"
  },
  {
    "slug": "deliver-prd",
    "name": "deliver-prd",
    "title": "完整功能规格 PRD（deliver-prd）",
    "stage": "prd",
    "summary": "产出带行为契约、范围边界、数据口径与指标的工程级 PRD",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-prd/SKILL.md",
    "tags": [
      "prd",
      "deliver"
    ],
    "bundledBody": true,
    "body": "---\nname: deliver-prd\ndescription: 产出带行为契约、权限边界、状态机、数据口径与验收标准的工程级 PRD\nstage: prd\nlicense: MIT\n---\n\n# 结构化工程级 PRD 模板\n\n## 必备章节\n1. **背景与业务目标**（含定量指标与明确 Non-Goals）\n2. **角色与权限矩阵**（角色 × 页面/动作 × 数据范围）\n3. **核心业务流程与状态机**（状态流转表 + 合法前置条件）\n4. **功能与页面详细说明**（关联页面编号、字段校验、交互反馈）\n5. **异常流与边界处理**（空态、并发、断网、撤回、历史数据兼容）\n6. **可验证验收标准（AC）**（Given-When-Then 列表）"
  },
  {
    "slug": "deliver-edge-cases",
    "name": "deliver-edge-cases",
    "title": "异常与边界条件穷举（deliver-edge-cases）",
    "stage": "prd",
    "summary": "系统枚举网络中断、并发冲突、越权、空值、超长、撤回等场景",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-edge-cases/SKILL.md",
    "tags": [
      "prd",
      "deliver",
      "edge",
      "cases"
    ],
    "bundledBody": true,
    "body": "---\nname: deliver-edge-cases\ndescription: 系统穷举网络失败、并发冲突、越权、空值、超长文本与历史兼容边界\nstage: prd\nlicense: MIT\n---\n\n# 异常与边界条件穷举清单\n\n## 必查 6 类边界\n1. **空态与极值**：0 条数据、1000+ 条分页、超长中英文标题、特殊字符与表情。\n2. **并发与幂等**：双击提交、两人同时编辑同一记录、列表操作期间对象已被删除。\n3. **权限与作用域**：账号被降权/移出项目、访客链接过期、受限成员直敲 URL。\n4. **网络与超时**：接口 500、弱网超时、中途断网后草稿是否保留。\n5. **状态回退**：已通过项被改写、已发布版本回滚、回收站恢复后的关联重建。\n6. **历史数据兼容**：老数据缺少新字段时的默认展示与迁移策略。"
  },
  {
    "slug": "deliver-user-stories",
    "name": "deliver-user-stories",
    "title": "垂直可估算用户故事拆分（deliver-user-stories）",
    "stage": "prd",
    "summary": "将大需求拆分为可独立交付验收的垂直用户故事切片",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-user-stories/SKILL.md",
    "tags": [
      "prd",
      "deliver",
      "user",
      "stories"
    ],
    "bundledBody": false
  },
  {
    "slug": "speckit-constitution",
    "name": "speckit-constitution",
    "title": "项目不可违背宪章（speckit-constitution）",
    "stage": "prd",
    "summary": "沉淀全局架构、安全、体验底线，所有新需求不得违背",
    "license": "MIT",
    "sourceRepo": "github/spec-kit",
    "sourceUrl": "https://github.com/github/spec-kit/blob/main/presets/constitution-sync/commands/speckit.constitution.md",
    "tags": [
      "prd",
      "speckit",
      "constitution"
    ],
    "bundledBody": false
  },
  {
    "slug": "speckit-clarify",
    "name": "speckit-clarify",
    "title": "需求歧义结构化追问（speckit-clarify）",
    "stage": "prd",
    "summary": "扫描草案中所有模糊词（“尽快/合理/支持”），生成选择题追问",
    "license": "MIT",
    "sourceRepo": "github/spec-kit",
    "sourceUrl": "https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md",
    "tags": [
      "prd",
      "speckit",
      "clarify"
    ],
    "bundledBody": false
  },
  {
    "slug": "speckit-analyze",
    "name": "speckit-analyze",
    "title": "跨产物漂移一致性检查（speckit-analyze）",
    "stage": "prd",
    "summary": "交叉核对立项目标、PRD、原型与任务清单是否出现需求漂移",
    "license": "MIT",
    "sourceRepo": "github/spec-kit",
    "sourceUrl": "https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md",
    "tags": [
      "prd",
      "speckit",
      "analyze"
    ],
    "bundledBody": false
  },
  {
    "slug": "rbac-permission-matrix",
    "name": "rbac-permission-matrix",
    "title": "角色权限矩阵生成（rbac-permission-matrix）",
    "stage": "prd",
    "summary": "自动输出“角色 × 页面/按钮 × 数据范围（本人/本门店/全量）”矩阵",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills",
    "tags": [
      "prd",
      "rbac",
      "permission",
      "matrix"
    ],
    "bundledBody": true,
    "body": "---\nname: rbac-permission-matrix\ndescription: 自动输出角色 × 页面/按钮 × 数据范围（本人/本门店/全量）权限矩阵\nstage: prd\nlicense: MIT\n---\n\n# RBAC 角色权限矩阵生成\n\n## 输出规范\n以 Markdown 表格明确列出：\n- **角色列表**（管理员 / 项目经理 / 设计师 / 研发 / 测试 / 外部评审 / 访客）\n- **数据范围**（全量 / 仅授权项目 / 仅授权版本 / 仅本人创建）\n- **页面与动作权限**（查看 / 新建 / 编辑 / 定稿 / 发布 / 删除 / 导出）\n- **越权兜底策略**（前端隐藏入口 + 后端 403/404 双重拦截）"
  },
  {
    "slug": "business-rule-catalog",
    "name": "business-rule-catalog",
    "title": "业务计算与校验规则库（business-rule-catalog）",
    "stage": "prd",
    "summary": "独立抽取计价、折扣、退款、时效等核心公式与边界口径",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills",
    "tags": [
      "prd",
      "business",
      "rule",
      "catalog"
    ],
    "bundledBody": false
  },
  {
    "slug": "notification-trigger-matrix",
    "name": "notification-trigger-matrix",
    "title": "消息通知触达矩阵（notification-trigger-matrix）",
    "stage": "prd",
    "summary": "定义什么事件触发、给谁发、走什么渠道（站内/短信/模板消息）与文案",
    "license": "See source repo",
    "sourceRepo": "jasonmeans/pm-skills",
    "sourceUrl": "https://github.com/jasonmeans/pm-skills",
    "tags": [
      "prd",
      "notification",
      "trigger",
      "matrix"
    ],
    "bundledBody": false
  },
  {
    "slug": "audit-log-spec",
    "name": "audit-log-spec",
    "title": "操作审计与留痕规范（audit-log-spec）",
    "stage": "prd",
    "summary": "明确哪些敏感操作必须记录操作人、前后值、时间与原因",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills",
    "tags": [
      "prd",
      "audit",
      "log",
      "spec"
    ],
    "bundledBody": false
  },
  {
    "slug": "data-migration-spec",
    "name": "data-migration-spec",
    "title": "存量历史数据迁移规格（data-migration-spec）",
    "stage": "prd",
    "summary": "改版涉及字段/状态变更时，强制写清老数据兼容与清洗规则",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD",
    "tags": [
      "prd",
      "data",
      "migration",
      "spec"
    ],
    "bundledBody": false
  },
  {
    "slug": "develop-solution-brief",
    "name": "develop-solution-brief",
    "title": "一页纸方案简报（develop-solution-brief）",
    "stage": "prd",
    "summary": "在写长 PRD 前先用 1 页纸对齐技术与业务的总体解法",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/develop-solution-brief/SKILL.md",
    "tags": [
      "prd",
      "develop",
      "solution",
      "brief"
    ],
    "bundledBody": false
  },
  {
    "slug": "brainstorming-divergent",
    "name": "brainstorming-divergent",
    "title": "结构化方案发散（brainstorming-divergent）",
    "stage": "prd",
    "summary": "强制对同一痛点提出 3 种不同成本/体验的备选方案再收敛",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md",
    "tags": [
      "prd",
      "brainstorming",
      "divergent"
    ],
    "bundledBody": false
  },
  {
    "slug": "develop-adr",
    "name": "develop-adr",
    "title": "架构决策记录（ADR）（develop-adr）",
    "stage": "engineering",
    "summary": "记录关键技术选型的背景、备选方案与长期权衡",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/develop-adr/SKILL.md",
    "tags": [
      "engineering",
      "develop",
      "adr"
    ],
    "bundledBody": false
  },
  {
    "slug": "develop-spike-summary",
    "name": "develop-spike-summary",
    "title": "技术预研 Spike 结论（develop-spike-summary）",
    "stage": "engineering",
    "summary": "规范限时技术探针的验证结论、风险与工时估算",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/develop-spike-summary/SKILL.md",
    "tags": [
      "engineering",
      "develop",
      "spike",
      "summary"
    ],
    "bundledBody": false
  },
  {
    "slug": "speckit-plan",
    "name": "speckit-plan",
    "title": "规格到技术实现计划（speckit-plan）",
    "stage": "engineering",
    "summary": "从定稿 PRD 自动推导模块改动点、表结构与接口依赖",
    "license": "MIT",
    "sourceRepo": "github/spec-kit",
    "sourceUrl": "https://github.com/github/spec-kit/blob/main/presets/lean/commands/speckit.plan.md",
    "tags": [
      "engineering",
      "speckit",
      "plan"
    ],
    "bundledBody": false
  },
  {
    "slug": "writing-plans",
    "name": "writing-plans",
    "title": "2~5 分钟原子任务拆解（writing-plans）",
    "stage": "engineering",
    "summary": "把大方案拆成极小、可独立验证的原子执行步骤",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md",
    "tags": [
      "engineering",
      "writing",
      "plans"
    ],
    "bundledBody": false
  },
  {
    "slug": "using-git-worktrees",
    "name": "using-git-worktrees",
    "title": "并行分支隔离开发规范（using-git-worktrees）",
    "stage": "engineering",
    "summary": "规范多任务/多版本并行时的独立工作区隔离策略",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/blob/main/skills/using-git-worktrees/SKILL.md",
    "tags": [
      "engineering",
      "using",
      "git",
      "worktrees"
    ],
    "bundledBody": false
  },
  {
    "slug": "receiving-code-review",
    "name": "receiving-code-review",
    "title": "高质量评审反馈处理（receiving-code-review）",
    "stage": "engineering",
    "summary": "客观评估评审意见、验证假设再修复，避免盲目迎合",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/blob/main/skills/receiving-code-review/SKILL.md",
    "tags": [
      "engineering",
      "receiving",
      "code",
      "review"
    ],
    "bundledBody": false
  },
  {
    "slug": "api-error-code-contract",
    "name": "api-error-code-contract",
    "title": "接口错误码与前端提示映射（api-error-code-contract）",
    "stage": "engineering",
    "summary": "统一后端错误码、HTTP 状态与前端用户可读提示文案",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents",
    "tags": [
      "engineering",
      "api",
      "error",
      "code",
      "contract"
    ],
    "bundledBody": false
  },
  {
    "slug": "feature-flag-rollout",
    "name": "feature-flag-rollout",
    "title": "灰度开关与多端解耦设计（feature-flag-rollout）",
    "stage": "engineering",
    "summary": "设计后台先行、接口向下兼容、C 端按灰度开关放量方案",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD",
    "tags": [
      "engineering",
      "feature",
      "flag",
      "rollout"
    ],
    "bundledBody": false
  },
  {
    "slug": "backward-compat-check",
    "name": "backward-compat-check",
    "title": "接口与数据向后兼容检查（backward-compat-check）",
    "stage": "engineering",
    "summary": "识别破坏性字段删除/类型变更，给出双写过渡方案",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents",
    "tags": [
      "engineering",
      "backward",
      "compat",
      "check"
    ],
    "bundledBody": false
  },
  {
    "slug": "cross-endpoint-sync-check",
    "name": "cross-endpoint-sync-check",
    "title": "多端状态机一致性核对（cross-endpoint-sync-check）",
    "stage": "engineering",
    "summary": "检查同一业务对象在小程序、App、后台的状态文案与动作是否一致",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills",
    "tags": [
      "engineering",
      "cross",
      "endpoint",
      "sync",
      "check"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-agent-architect",
    "name": "bmad-agent-architect",
    "title": "架构师协同视角（bmad-agent-architect）",
    "stage": "engineering",
    "summary": "从性能、扩展性、安全隔离与单点故障视角审视 PRD",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/skills/method/bmad-agent-architect/SKILL.md",
    "tags": [
      "engineering",
      "bmad",
      "agent",
      "architect"
    ],
    "bundledBody": false
  },
  {
    "slug": "finishing-a-development-branch",
    "name": "finishing-a-development-branch",
    "title": "分支收口与合并核对（finishing-a-development-branch）",
    "stage": "engineering",
    "summary": "合并前核对测试、构建、文档、清理临时文件与回滚预案",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/blob/main/skills/finishing-a-development-branch/SKILL.md",
    "tags": [
      "engineering",
      "finishing",
      "development",
      "branch"
    ],
    "bundledBody": false
  },
  {
    "slug": "deliver-acceptance-criteria",
    "name": "deliver-acceptance-criteria",
    "title": "Given-When-Then 验收标准（deliver-acceptance-criteria）",
    "stage": "review",
    "summary": "从 PRD 自动生成可客观验证的正常流、异常流与非功能 AC",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-acceptance-criteria/SKILL.md",
    "tags": [
      "review",
      "deliver",
      "acceptance",
      "criteria"
    ],
    "bundledBody": true,
    "body": "---\nname: deliver-acceptance-criteria\ndescription: 基于定稿 PRD 自动拆解可客观验证的 Given-When-Then 验收用例\nstage: review\nlicense: MIT\n---\n\n# Given-When-Then 验收标准生成\n\n## 拆解规则\n每条核心需求至少生成：\n- **2 条主路径 AC**（正常流完整闭环 + 数据持久化核验）\n- **2 条异常/边界 AC**（非法输入拦截、并发冲突或空态）\n- **1 条权限隔离 AC**（无权限角色或跨项目访问必须被拒绝）\n\n格式：\n- **Given**（前置条件与角色）\n- **When**（具体操作动作）\n- **Then**（可观测的界面反馈、状态码或数据结果）"
  },
  {
    "slug": "project-delivery-perspective",
    "name": "project-delivery-perspective",
    "title": "项目交付视角质量评审（project-delivery-perspective）",
    "stage": "review",
    "summary": "在测试策略与报告中同步记录排期、依赖、风险与责任人",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills/blob/main/skills/en/testing-workflows/project-delivery-perspective/SKILL.md",
    "tags": [
      "review",
      "project",
      "delivery",
      "perspective"
    ],
    "bundledBody": false
  },
  {
    "slug": "sprint-testing-workflow",
    "name": "sprint-testing-workflow",
    "title": "迭代全周期测试工作流（sprint-testing-workflow）",
    "stage": "review",
    "summary": "串联提测准入、用例执行、缺陷回归与测试总结",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills/blob/main/skills/en/testing-workflows/sprint-testing-workflow/SKILL.md",
    "tags": [
      "review",
      "sprint",
      "testing",
      "workflow"
    ],
    "bundledBody": false
  },
  {
    "slug": "release-testing-workflow",
    "name": "release-testing-workflow",
    "title": "发布质量门禁工作流（release-testing-workflow）",
    "stage": "review",
    "summary": "定义灰度验证、核心主链路冒烟与回滚触发条件",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills/blob/main/skills/en/testing-workflows/release-testing-workflow/SKILL.md",
    "tags": [
      "review",
      "release",
      "testing",
      "workflow"
    ],
    "bundledBody": false
  },
  {
    "slug": "daily-testing-workflow",
    "name": "daily-testing-workflow",
    "title": "每日测试与缺陷收口（daily-testing-workflow）",
    "stage": "review",
    "summary": "梳理每日阻塞 Bug、待回归项与风险同步",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills/blob/main/skills/en/testing-workflows/daily-testing-workflow/SKILL.md",
    "tags": [
      "review",
      "daily",
      "testing",
      "workflow"
    ],
    "bundledBody": false
  },
  {
    "slug": "test-strategy-review",
    "name": "test-strategy-review",
    "title": "测试策略评审（test-strategy-review）",
    "stage": "review",
    "summary": "检查测试范围是否覆盖高风险业务、权限越权与多端兼容",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills/blob/main/skills/en/testing-types/test-strategy-review/SKILL.md",
    "tags": [
      "review",
      "test",
      "strategy"
    ],
    "bundledBody": false
  },
  {
    "slug": "smoke-test-checklist",
    "name": "smoke-test-checklist",
    "title": "上线后 5 分钟冒烟清单（smoke-test-checklist）",
    "stage": "review",
    "summary": "提炼核心主流程最小验证路径，发版后第一时间人工核对",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills",
    "tags": [
      "review",
      "smoke",
      "test",
      "checklist"
    ],
    "bundledBody": false
  },
  {
    "slug": "security-privacy-audit",
    "name": "security-privacy-audit",
    "title": "隐私脱敏与越权自检（security-privacy-audit）",
    "stage": "review",
    "summary": "检查手机号/身份证脱敏、水平越权、客户外链隔离",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents",
    "tags": [
      "review",
      "security",
      "privacy",
      "audit"
    ],
    "bundledBody": false
  },
  {
    "slug": "exploratory-testing-charter",
    "name": "exploratory-testing-charter",
    "title": "探索性测试章程（exploratory-testing-charter）",
    "stage": "review",
    "summary": "围绕弱网、狂点提交、浏览器回退、中途断网设计破坏性测试",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills",
    "tags": [
      "review",
      "exploratory",
      "testing",
      "charter"
    ],
    "bundledBody": false
  },
  {
    "slug": "visual-regression-review",
    "name": "visual-regression-review",
    "title": "视觉回归差异判读（visual-regression-review）",
    "stage": "review",
    "summary": "区分有意改版与意外样式漂移，输出修复优先级",
    "license": "See source repo",
    "sourceRepo": "vercel-labs/agent-skills",
    "sourceUrl": "https://github.com/vercel-labs/agent-skills",
    "tags": [
      "review",
      "visual",
      "regression"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-qa-generate-e2e-tests",
    "name": "bmad-qa-generate-e2e-tests",
    "title": "从需求生成 E2E 剧本（bmad-qa-generate-e2e-tests）",
    "stage": "review",
    "summary": "直接根据 PRD 主流程生成 Playwright 端到端测试草案",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/skills/method/bmad-qa-generate-e2e-tests/SKILL.md",
    "tags": [
      "review",
      "bmad",
      "qa",
      "generate",
      "e2e"
    ],
    "bundledBody": false
  },
  {
    "slug": "defect-triage-rubric",
    "name": "defect-triage-rubric",
    "title": "缺陷分级与阻塞判定标准（defect-triage-rubric）",
    "stage": "review",
    "summary": "统一 P0 阻断发布、P1 限期修、P2 转下期需求池的判定口径",
    "license": "See source repo",
    "sourceRepo": "naodeng/awesome-qa-skills",
    "sourceUrl": "https://github.com/naodeng/awesome-qa-skills",
    "tags": [
      "review",
      "defect",
      "triage",
      "rubric"
    ],
    "bundledBody": false
  },
  {
    "slug": "deliver-release-notes",
    "name": "deliver-release-notes",
    "title": "面向业务价值的更新公告（deliver-release-notes）",
    "stage": "delivery",
    "summary": "将技术变更翻译成用户收益、入口路径与影响角色",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-release-notes/SKILL.md",
    "tags": [
      "delivery",
      "deliver",
      "release",
      "notes"
    ],
    "bundledBody": true,
    "body": "---\nname: deliver-release-notes\ndescription: 生成面向客户与业务方的版本更新公告与分步图文操作手册\nstage: delivery\nlicense: MIT\n---\n\n# 版本发布说明与操作手册编排\n\n## 编写原则\n1. **先说价值再说操作**：每个新功能先用一句话说明“解决了什么问题、谁会受益”。\n2. **步骤具体可照做**：用 ① ② ③ 标出关键入口、按钮文案和预期结果，避免内部研发术语。\n3. **配图红框对齐**：截图红框仅标注本步骤真正需要点击的 1~3 个核心区域。\n4. **影响与回滚说明**：涉及历史数据迁移或权限变化的改动，单独用醒目提示块说明。"
  },
  {
    "slug": "deliver-launch-checklist",
    "name": "deliver-launch-checklist",
    "title": "跨部门上线准备清单（deliver-launch-checklist）",
    "stage": "delivery",
    "summary": "协调研发、测试、运营、客服、培训与应急预案就绪度",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills/blob/main/skills/deliver-launch-checklist/SKILL.md",
    "tags": [
      "delivery",
      "deliver",
      "launch",
      "checklist"
    ],
    "bundledBody": false
  },
  {
    "slug": "before-after-migration-guide",
    "name": "before-after-migration-guide",
    "title": "老员工新旧操作对照指南（before-after-migration-guide）",
    "stage": "delivery",
    "summary": "按入口、路径、字段、数据四要素生成 Before/After 对比表",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/jasonmeans/pm-skills",
    "tags": [
      "delivery",
      "before",
      "after",
      "migration",
      "guide"
    ],
    "bundledBody": true,
    "body": "---\nname: before-after-migration-guide\ndescription: 为系统改版与分批迁移生成新旧操作对照表（入口、路径、字段、数据）\nstage: delivery\nlicense: MIT\n---\n\n# 新旧版本操作对照与迁移指南\n\n## 四要素对比表\n针对每个改版模块，输出「旧版做法 vs 新版做法」对照：\n1. **功能入口变化**：原菜单位置 → 新菜单位置。\n2. **操作步骤变化**：原步骤 → 简化后的新步骤。\n3. **字段与口径变化**：新增/废弃/更名字段说明。\n4. **存量数据影响**：老数据如何迁移、哪些历史脏数据已清理。"
  },
  {
    "slug": "faq-from-changes",
    "name": "faq-from-changes",
    "title": "变更预判 FAQ 生成器（faq-from-changes）",
    "stage": "delivery",
    "summary": "提前预判业务/客服在发版后 3 天内最可能问的 10 个问题",
    "license": "See source repo",
    "sourceRepo": "jasonmeans/pm-skills",
    "sourceUrl": "https://github.com/jasonmeans/pm-skills",
    "tags": [
      "delivery",
      "faq",
      "from",
      "changes"
    ],
    "bundledBody": false
  },
  {
    "slug": "role-based-training-playbook",
    "name": "role-based-training-playbook",
    "title": "分岗位实操演练剧本（role-based-training-playbook）",
    "stage": "delivery",
    "summary": "按客服/门店/财务等岗位设计真实业务案例与通关考核题",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Prompts",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Prompts",
    "tags": [
      "delivery",
      "role",
      "based",
      "training",
      "playbook"
    ],
    "bundledBody": false
  },
  {
    "slug": "pdf",
    "name": "pdf",
    "title": "专业排版 PDF 生成规范（pdf）",
    "stage": "delivery",
    "summary": "规范封面、目录、页眉页脚、图注同页与分页防截断",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md",
    "tags": [
      "delivery",
      "pdf"
    ],
    "bundledBody": false
  },
  {
    "slug": "xlsx",
    "name": "xlsx",
    "title": "结构化表格与清单导出（xlsx）",
    "stage": "delivery",
    "summary": "生成带公式、筛选与条件格式的需求/验收/排期 Excel 表",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/blob/main/skills/xlsx/SKILL.md",
    "tags": [
      "delivery",
      "xlsx"
    ],
    "bundledBody": false
  },
  {
    "slug": "in-app-announcement-copy",
    "name": "in-app-announcement-copy",
    "title": "系统内更新弹窗微文案（in-app-announcement-copy）",
    "stage": "delivery",
    "summary": "撰写 50 字内高点击率的系统内新功能引导浮层文案",
    "license": "MIT",
    "sourceRepo": "coreyhaines31/marketingskills",
    "sourceUrl": "https://github.com/coreyhaines31/marketingskills",
    "tags": [
      "delivery",
      "in",
      "app",
      "announcement",
      "copy"
    ],
    "bundledBody": false
  },
  {
    "slug": "customer-email-changelog",
    "name": "customer-email-changelog",
    "title": "客户邮件版发版月报（customer-email-changelog）",
    "stage": "delivery",
    "summary": "面向 ToB 客户管理层汇总月度/季度交付价值与里程碑",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills",
    "tags": [
      "delivery",
      "customer",
      "email",
      "changelog"
    ],
    "bundledBody": false
  },
  {
    "slug": "rollback-runbook-writer",
    "name": "rollback-runbook-writer",
    "title": "应急回滚操作手册（rollback-runbook-writer）",
    "stage": "delivery",
    "summary": "写明发版异常判定指标、回滚步骤、数据补偿与通知口径",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents",
    "tags": [
      "delivery",
      "rollback",
      "runbook",
      "writer"
    ],
    "bundledBody": false
  },
  {
    "slug": "help-center-article-seo",
    "name": "help-center-article-seo",
    "title": "帮助中心标准词条写作（help-center-article-seo）",
    "stage": "delivery",
    "summary": "按“标题即问题 + 3 步解法 + 关联词条”生成知识库文章",
    "license": "MIT",
    "sourceRepo": "VoltAgent/awesome-agent-skills",
    "sourceUrl": "https://github.com/VoltAgent/awesome-agent-skills",
    "tags": [
      "delivery",
      "help",
      "center",
      "article",
      "seo"
    ],
    "bundledBody": false
  },
  {
    "slug": "demo-script-storyboard",
    "name": "demo-script-storyboard",
    "title": "产品演示动线与口播稿（demo-script-storyboard）",
    "stage": "delivery",
    "summary": "按“痛点引入 → 关键页面演示 → 价值总结”串联演示脚本",
    "license": "Apache-2.0",
    "sourceRepo": "product-on-purpose/pm-skills",
    "sourceUrl": "https://github.com/product-on-purpose/pm-skills",
    "tags": [
      "delivery",
      "demo",
      "script",
      "storyboard"
    ],
    "bundledBody": false
  },
  {
    "slug": "brd-gathering",
    "name": "brd-gathering",
    "title": "BRD 商业需求采集（brd-gathering）",
    "stage": "discovery",
    "summary": "通过提问梳理业务目标、干系人、范围和约束，形成 BRD。",
    "license": "See source repo",
    "sourceRepo": "nayyarsan/business-requirements-agent",
    "sourceUrl": "https://github.com/nayyarsan/business-requirements-agent/blob/main/.github/skills/brd-gathering/SKILL.md",
    "tags": [
      "discovery",
      "brd",
      "gathering"
    ],
    "bundledBody": false
  },
  {
    "slug": "market-requirements-generator-prompt",
    "name": "market-requirements-generator-prompt",
    "title": "MRD 市场需求提示词（market-requirements-generator-prompt）",
    "stage": "discovery",
    "summary": "逐问澄清市场、客户和机会，可按章节生成 MRD。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/product-manager-prompts",
    "sourceUrl": "https://github.com/deanpeters/product-manager-prompts/blob/main/prompt-generators/market-requirements-generator-prompt.md",
    "tags": [
      "discovery",
      "market",
      "requirements",
      "generator",
      "prompt"
    ],
    "bundledBody": false
  },
  {
    "slug": "product-strategy",
    "name": "product-strategy",
    "title": "产品战略画布（product-strategy）",
    "stage": "discovery",
    "summary": "用九个部分描述愿景、目标客户、取胜方式和防御能力。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-strategy/skills/product-strategy",
    "tags": [
      "discovery",
      "product",
      "strategy"
    ],
    "bundledBody": false
  },
  {
    "slug": "business-model",
    "name": "business-model",
    "title": "商业模式画布（business-model）",
    "stage": "discovery",
    "summary": "用九宫格梳理客户、价值、渠道、伙伴、收入和成本。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-strategy/skills/business-model",
    "tags": [
      "discovery",
      "business",
      "model"
    ],
    "bundledBody": false
  },
  {
    "slug": "value-proposition",
    "name": "value-proposition",
    "title": "价值主张（value-proposition）",
    "stage": "discovery",
    "summary": "按用户任务、使用前后变化和替代方案表达产品价值。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-strategy/skills/value-proposition",
    "tags": [
      "discovery",
      "value",
      "proposition"
    ],
    "bundledBody": false
  },
  {
    "slug": "market-sizing",
    "name": "market-sizing",
    "title": "市场规模估算（market-sizing）",
    "stage": "discovery",
    "summary": "用自上而下、自下而上的估算比较 TAM、SAM、SOM。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-market-research/skills/market-sizing",
    "tags": [
      "discovery",
      "market",
      "sizing"
    ],
    "bundledBody": false
  },
  {
    "slug": "pricing-strategy",
    "name": "pricing-strategy",
    "title": "定价策略（pricing-strategy）",
    "stage": "discovery",
    "summary": "对照付费意愿、竞品和价格弹性推导定价方案。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-strategy/skills/pricing-strategy",
    "tags": [
      "discovery",
      "pricing",
      "strategy"
    ],
    "bundledBody": false
  },
  {
    "slug": "porters-five-forces",
    "name": "porters-five-forces",
    "title": "波特五力（porters-five-forces）",
    "stage": "discovery",
    "summary": "分析行业竞争、买卖双方议价权、替代品和进入者。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-strategy/skills/porters-five-forces",
    "tags": [
      "discovery",
      "porters",
      "five",
      "forces"
    ],
    "bundledBody": false
  },
  {
    "slug": "vision-and-scope",
    "name": "vision-and-scope",
    "title": "愿景与范围（vision-and-scope）",
    "stage": "discovery",
    "summary": "定义业务目标、项目边界和干系人背景。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/vision-and-scope/SKILL.md",
    "tags": [
      "discovery",
      "vision",
      "and",
      "scope"
    ],
    "bundledBody": false
  },
  {
    "slug": "metrics-dashboard",
    "name": "metrics-dashboard",
    "title": "北极星指标与指标树（metrics-dashboard）",
    "stage": "discovery",
    "summary": "设计北极星、输入指标及告警阈值。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/metrics-dashboard",
    "tags": [
      "discovery",
      "metrics",
      "dashboard"
    ],
    "bundledBody": false
  },
  {
    "slug": "brainstorm-okrs",
    "name": "brainstorm-okrs",
    "title": "目标与关键结果（brainstorm-okrs）",
    "stage": "discovery",
    "summary": "把上层目标转成团队可衡量的关键结果。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/brainstorm-okrs",
    "tags": [
      "discovery",
      "brainstorm",
      "okrs"
    ],
    "bundledBody": false
  },
  {
    "slug": "outcome-roadmap",
    "name": "outcome-roadmap",
    "title": "成果路线图（outcome-roadmap）",
    "stage": "discovery",
    "summary": "把功能排期改写成分阶段要实现的用户或业务结果。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/outcome-roadmap",
    "tags": [
      "discovery",
      "outcome",
      "roadmap"
    ],
    "bundledBody": false
  },
  {
    "slug": "prioritization-frameworks",
    "name": "prioritization-frameworks",
    "title": "优先级方法选型（prioritization-frameworks）",
    "stage": "discovery",
    "summary": "比较 RICE、MoSCoW、Kano 等方法及适用条件。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/prioritization-frameworks",
    "tags": [
      "discovery",
      "prioritization",
      "frameworks"
    ],
    "bundledBody": false
  },
  {
    "slug": "feature-investment-advisor",
    "name": "feature-investment-advisor",
    "title": "功能投资判断（feature-investment-advisor）",
    "stage": "discovery",
    "summary": "从收益、成本、风险等角度评估功能是否值得投入。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/feature-investment-advisor",
    "tags": [
      "discovery",
      "feature",
      "investment",
      "advisor"
    ],
    "bundledBody": false
  },
  {
    "slug": "competitor-analysis",
    "name": "competitor-analysis",
    "title": "竞品横向分析（competitor-analysis）",
    "stage": "discovery",
    "summary": "比较多个竞品的强弱项、定位和差异化机会。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-market-research/skills/competitor-analysis",
    "tags": [
      "discovery",
      "competitor",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "competitive-teardown",
    "name": "competitive-teardown",
    "title": "单品深度拆解（competitive-teardown）",
    "stage": "discovery",
    "summary": "从定价、评价、体验等多个维度拆解一个竞争对手。",
    "license": "MIT",
    "sourceRepo": "alirezarezvani/claude-skills",
    "sourceUrl": "https://github.com/alirezarezvani/claude-skills/blob/main/product-team/skills/competitive-teardown/SKILL.md",
    "tags": [
      "discovery",
      "competitive",
      "teardown"
    ],
    "bundledBody": false
  },
  {
    "slug": "competitive-ads-extractor",
    "name": "competitive-ads-extractor",
    "title": "竞品广告拆解（competitive-ads-extractor）",
    "stage": "discovery",
    "summary": "从广告素材中提取竞品主打的痛点、卖点和表达。",
    "license": "See source repo",
    "sourceRepo": "ComposioHQ/awesome-claude-skills",
    "sourceUrl": "https://github.com/ComposioHQ/awesome-claude-skills/tree/master/competitive-ads-extractor",
    "tags": [
      "discovery",
      "competitive",
      "ads",
      "extractor"
    ],
    "bundledBody": false
  },
  {
    "slug": "market-segments",
    "name": "market-segments",
    "title": "市场细分（market-segments）",
    "stage": "discovery",
    "summary": "按特征、待完成任务和产品适配度划分潜在客群。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-market-research/skills/market-segments",
    "tags": [
      "discovery",
      "market",
      "segments"
    ],
    "bundledBody": false
  },
  {
    "slug": "user-personas",
    "name": "user-personas",
    "title": "用户画像（user-personas）",
    "stage": "discovery",
    "summary": "从研究数据提炼角色、目标、行为和痛点。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-market-research/skills/user-personas",
    "tags": [
      "discovery",
      "user",
      "personas"
    ],
    "bundledBody": false
  },
  {
    "slug": "jobs-to-be-done",
    "name": "jobs-to-be-done",
    "title": "用户待完成任务（jobs-to-be-done）",
    "stage": "discovery",
    "summary": "梳理用户真正要完成的任务、痛点和期望收益。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/jobs-to-be-done",
    "tags": [
      "discovery",
      "jobs",
      "to",
      "be",
      "done"
    ],
    "bundledBody": false
  },
  {
    "slug": "interview-script",
    "name": "interview-script",
    "title": "用户访谈提纲（interview-script）",
    "stage": "discovery",
    "summary": "围绕近期真实经历和 JTBD 设计访谈追问。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/interview-script",
    "tags": [
      "discovery",
      "interview",
      "script"
    ],
    "bundledBody": false
  },
  {
    "slug": "summarize-interview",
    "name": "summarize-interview",
    "title": "访谈纪要提炼（summarize-interview）",
    "stage": "discovery",
    "summary": "从访谈记录整理任务、满意度信号和后续行动。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/summarize-interview",
    "tags": [
      "discovery",
      "summarize",
      "interview"
    ],
    "bundledBody": false
  },
  {
    "slug": "survey-design",
    "name": "survey-design",
    "title": "调研问卷设计（survey-design）",
    "stage": "discovery",
    "summary": "从待决策问题出发编写问卷，考虑偏差、试填和样本。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/blob/main/pm-market-research/skills/survey-design/SKILL.md",
    "tags": [
      "discovery",
      "survey",
      "design"
    ],
    "bundledBody": false
  },
  {
    "slug": "observation-analysis",
    "name": "observation-analysis",
    "title": "现场观察分析（observation-analysis）",
    "stage": "discovery",
    "summary": "通过观察实际工作发现访谈中容易遗漏的隐性需求。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/observation-analysis/SKILL.md",
    "tags": [
      "discovery",
      "observation",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "analyze-feature-requests",
    "name": "analyze-feature-requests",
    "title": "功能诉求归并（analyze-feature-requests）",
    "stage": "discovery",
    "summary": "把零散功能请求按主题、需求和战略关联归类。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/analyze-feature-requests",
    "tags": [
      "discovery",
      "analyze",
      "feature",
      "requests"
    ],
    "bundledBody": false
  },
  {
    "slug": "customer-journey-map",
    "name": "customer-journey-map",
    "title": "用户旅程图（customer-journey-map）",
    "stage": "discovery",
    "summary": "按阶段整理触点、行为、情绪和痛点。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-market-research/skills/customer-journey-map",
    "tags": [
      "discovery",
      "customer",
      "journey",
      "map"
    ],
    "bundledBody": false
  },
  {
    "slug": "opportunity-solution-tree",
    "name": "opportunity-solution-tree",
    "title": "OST 机会解决方案树（opportunity-solution-tree）",
    "stage": "discovery",
    "summary": "将目标结果连接到机会、候选方案和验证实验。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/opportunity-solution-tree",
    "tags": [
      "discovery",
      "opportunity",
      "solution",
      "tree"
    ],
    "bundledBody": false
  },
  {
    "slug": "prioritize-assumptions",
    "name": "prioritize-assumptions",
    "title": "假设验证排序（prioritize-assumptions）",
    "stage": "discovery",
    "summary": "按影响和风险给假设排序，并提出验证办法。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-product-discovery/skills/prioritize-assumptions",
    "tags": [
      "discovery",
      "prioritize",
      "assumptions"
    ],
    "bundledBody": false
  },
  {
    "slug": "create-prd",
    "name": "create-prd",
    "title": "PRD 起草（create-prd）",
    "stage": "prd",
    "summary": "把功能想法或问题整理成结构化产品需求文档。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/create-prd",
    "tags": [
      "prd",
      "create"
    ],
    "bundledBody": false
  },
  {
    "slug": "problem-statement",
    "name": "problem-statement",
    "title": "问题陈述（problem-statement）",
    "stage": "prd",
    "summary": "明确受影响的人、具体问题、发生背景和影响。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/problem-statement",
    "tags": [
      "prd",
      "problem",
      "statement"
    ],
    "bundledBody": false
  },
  {
    "slug": "user-stories",
    "name": "user-stories",
    "title": "用户故事（user-stories）",
    "stage": "prd",
    "summary": "用 3C 和 INVEST 编写可讨论、可拆分、可测试的故事。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/user-stories",
    "tags": [
      "prd",
      "user",
      "stories"
    ],
    "bundledBody": false
  },
  {
    "slug": "user-story-mapping",
    "name": "user-story-mapping",
    "title": "用户故事地图（user-story-mapping）",
    "stage": "prd",
    "summary": "沿用户活动组织故事，识别端到端的版本切片。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/user-story-mapping",
    "tags": [
      "prd",
      "user",
      "story",
      "mapping"
    ],
    "bundledBody": false
  },
  {
    "slug": "use-case",
    "name": "use-case",
    "title": "用例与备选流（use-case）",
    "stage": "prd",
    "summary": "用触发条件、主流程、替代流程和异常描述一个业务用例。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/use-case/SKILL.md",
    "tags": [
      "prd",
      "use",
      "case"
    ],
    "bundledBody": false
  },
  {
    "slug": "process-modeling",
    "name": "process-modeling",
    "title": "业务流程与泳道图（process-modeling）",
    "stage": "prd",
    "summary": "用活动图或泳道图表示跨角色操作及交接。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/process-modeling/SKILL.md",
    "tags": [
      "prd",
      "process",
      "modeling"
    ],
    "bundledBody": false
  },
  {
    "slug": "state-modeling",
    "name": "state-modeling",
    "title": "业务状态机（state-modeling）",
    "stage": "prd",
    "summary": "用状态表和迁移图描述对象生命周期。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/state-modeling/SKILL.md",
    "tags": [
      "prd",
      "state",
      "modeling"
    ],
    "bundledBody": false
  },
  {
    "slug": "decision-table",
    "name": "decision-table",
    "title": "组合规则决策表（decision-table）",
    "stage": "prd",
    "summary": "将多个条件组合与应执行动作列成可核查的表。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/decision-table/SKILL.md",
    "tags": [
      "prd",
      "decision",
      "table"
    ],
    "bundledBody": false
  },
  {
    "slug": "context-diagram",
    "name": "context-diagram",
    "title": "系统上下文图（context-diagram）",
    "stage": "prd",
    "summary": "标明系统边界、外部参与者和跨边界数据流。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/context-diagram/SKILL.md",
    "tags": [
      "prd",
      "context",
      "diagram"
    ],
    "bundledBody": false
  },
  {
    "slug": "quality-attribute",
    "name": "quality-attribute",
    "title": "可度量非功能需求（quality-attribute）",
    "stage": "prd",
    "summary": "将性能、可靠性等质量要求写成可衡量目标。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/quality-attribute/SKILL.md",
    "tags": [
      "prd",
      "quality",
      "attribute"
    ],
    "bundledBody": false
  },
  {
    "slug": "analytics",
    "name": "analytics",
    "title": "产品埋点设计与审计（analytics）",
    "stage": "prd",
    "summary": "规划或核查事件追踪、指标口径和采集质量。",
    "license": "MIT",
    "sourceRepo": "coreyhaines31/marketingskills",
    "sourceUrl": "https://github.com/coreyhaines31/marketingskills/tree/main/skills/analytics",
    "tags": [
      "prd",
      "analytics"
    ],
    "bundledBody": false
  },
  {
    "slug": "specification-review-checklist",
    "name": "specification-review-checklist",
    "title": "需求规格自检（specification-review-checklist）",
    "stage": "prd",
    "summary": "用结构化清单检查需求完整性、清晰度和可验证性。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/specification-review-checklist/SKILL.md",
    "tags": [
      "prd",
      "specification",
      "review",
      "checklist"
    ],
    "bundledBody": false
  },
  {
    "slug": "requirements-baselining",
    "name": "requirements-baselining",
    "title": "需求基线（requirements-baselining）",
    "stage": "prd",
    "summary": "定义已确认需求的版本、批准记录和后续变更依据。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/requirements-baselining/SKILL.md",
    "tags": [
      "prd",
      "requirements",
      "baselining"
    ],
    "bundledBody": false
  },
  {
    "slug": "wwas",
    "name": "wwas",
    "title": "Why–What–Acceptance 需求条目（wwas）",
    "stage": "prd",
    "summary": "将待办写成原因、交付内容和接受条件三个部分。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/wwas",
    "tags": [
      "prd",
      "wwas"
    ],
    "bundledBody": false
  },
  {
    "slug": "ui-ux-pro-max",
    "name": "ui-ux-pro-max",
    "title": "界面设计知识库（ui-ux-pro-max）",
    "stage": "prototype",
    "summary": "检索适合 Web、移动端、桌面端的布局、字体、配色和交互指导。",
    "license": "MIT",
    "sourceRepo": "nextlevelbuilder/ui-ux-pro-max-skill",
    "sourceUrl": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/.claude/skills/ui-ux-pro-max/SKILL.md",
    "tags": [
      "prototype",
      "ui",
      "ux",
      "pro",
      "max"
    ],
    "bundledBody": false
  },
  {
    "slug": "frontend-design",
    "name": "frontend-design",
    "title": "前端视觉原型（frontend-design）",
    "stage": "prototype",
    "summary": "把视觉方向落实为可运行的前端界面。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
    "tags": [
      "prototype",
      "frontend",
      "design"
    ],
    "bundledBody": false
  },
  {
    "slug": "web-artifacts-builder",
    "name": "web-artifacts-builder",
    "title": "多组件交互原型（web-artifacts-builder）",
    "stage": "prototype",
    "summary": "组织带状态和多组件协作的 Web 交互产物。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/web-artifacts-builder",
    "tags": [
      "prototype",
      "web",
      "artifacts",
      "builder"
    ],
    "bundledBody": false
  },
  {
    "slug": "figma-generate-library",
    "name": "figma-generate-library",
    "title": "设计变量与组件库（figma-generate-library）",
    "stage": "prototype",
    "summary": "从代码提取 Tokens、主题和组件，在 Figma 构建设计库。",
    "license": "See source repo",
    "sourceRepo": "openai/skills",
    "sourceUrl": "https://github.com/openai/skills/blob/main/skills/.curated/figma-generate-library/SKILL.md",
    "tags": [
      "prototype",
      "figma",
      "generate",
      "library"
    ],
    "bundledBody": false
  },
  {
    "slug": "figma-create-design-system-rules",
    "name": "figma-create-design-system-rules",
    "title": "设计系统使用规范（figma-create-design-system-rules）",
    "stage": "prototype",
    "summary": "为具体代码库生成 Figma 到代码的组件、Token 和资源约定。",
    "license": "See source repo",
    "sourceRepo": "openai/skills",
    "sourceUrl": "https://github.com/openai/skills/blob/main/skills/.curated/figma-create-design-system-rules/SKILL.md",
    "tags": [
      "prototype",
      "figma",
      "create",
      "design",
      "system"
    ],
    "bundledBody": false
  },
  {
    "slug": "figma-code-connect-components",
    "name": "figma-code-connect-components",
    "title": "设计组件与代码映射（figma-code-connect-components）",
    "stage": "prototype",
    "summary": "将 Figma 组件连接到代码库中的对应实现。",
    "license": "See source repo",
    "sourceRepo": "openai/skills",
    "sourceUrl": "https://github.com/openai/skills/tree/main/skills/.curated/figma-code-connect-components",
    "tags": [
      "prototype",
      "figma",
      "code",
      "connect",
      "components"
    ],
    "bundledBody": false
  },
  {
    "slug": "figma-implement-design",
    "name": "figma-implement-design",
    "title": "设计稿还原（figma-implement-design）",
    "stage": "prototype",
    "summary": "利用 Figma 节点、截图和资源实现指定界面。",
    "license": "See source repo",
    "sourceRepo": "openai/skills",
    "sourceUrl": "https://github.com/openai/skills/tree/main/skills/.curated/figma-implement-design",
    "tags": [
      "prototype",
      "figma",
      "implement",
      "design"
    ],
    "bundledBody": false
  },
  {
    "slug": "dialog-map",
    "name": "dialog-map",
    "title": "页面与弹窗导航图（dialog-map）",
    "stage": "prototype",
    "summary": "盘点界面、导航关系和跳转条件。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/dialog-map/SKILL.md",
    "tags": [
      "prototype",
      "dialog",
      "map"
    ],
    "bundledBody": false
  },
  {
    "slug": "storyboard",
    "name": "storyboard",
    "title": "场景故事板（storyboard）",
    "stage": "prototype",
    "summary": "用连续分镜说明用户所处环境、动作和体验变化。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/storyboard",
    "tags": [
      "prototype",
      "storyboard"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-ux",
    "name": "bmad-ux",
    "title": "UX 体验规格（bmad-ux）",
    "stage": "prototype",
    "summary": "把体验意图和交互约定整理为设计与体验文档。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/reference/skills-and-agents.md",
    "tags": [
      "prototype",
      "bmad",
      "ux"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-adapt",
    "name": "impeccable adapt",
    "title": "跨设备适配工作流（impeccable adapt）",
    "stage": "prototype",
    "summary": "面向屏幕尺寸和设备输入方式调整界面。",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "adapt"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-harden",
    "name": "impeccable harden",
    "title": "界面边界加固工作流（impeccable harden）",
    "stage": "prototype",
    "summary": "处理长文案、溢出、错误反馈和国际化等边缘情况。",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "harden"
    ],
    "bundledBody": false
  },
  {
    "slug": "impeccable-critique",
    "name": "impeccable critique",
    "title": "视觉与体验走查工作流（impeccable critique）",
    "stage": "prototype",
    "summary": "对现有界面的层级、布局和体验给出有依据的评价。",
    "license": "Apache-2.0",
    "sourceRepo": "pbakaus/impeccable",
    "sourceUrl": "https://github.com/pbakaus/impeccable/blob/main/.agent/skills/impeccable/SKILL.md",
    "tags": [
      "prototype",
      "impeccable",
      "critique"
    ],
    "bundledBody": false
  },
  {
    "slug": "playwright-accessibility-testing",
    "name": "Playwright Accessibility Testing",
    "title": "无障碍测试规则（Playwright Accessibility Testing）",
    "stage": "prototype",
    "summary": "指导用 Playwright 编写无障碍检查。",
    "license": "CC0-1.0",
    "sourceRepo": "PatrickJS/awesome-cursorrules",
    "sourceUrl": "https://github.com/PatrickJS/awesome-cursorrules/blob/main/rules/playwright-accessibility-testing-cursorrules-prompt-file.mdc",
    "tags": [
      "prototype",
      "playwright",
      "accessibility",
      "testing"
    ],
    "bundledBody": false
  },
  {
    "slug": "openapi-spec-generation",
    "name": "openapi-spec-generation",
    "title": "OpenAPI 契约生成（openapi-spec-generation）",
    "stage": "engineering",
    "summary": "从设计或代码生成并维护 OpenAPI 3.1 规格。",
    "license": "MIT",
    "sourceRepo": "persim-pm/builtin",
    "sourceUrl": "https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/openapi-spec-generation/SKILL.md",
    "tags": [
      "engineering",
      "openapi",
      "spec",
      "generation"
    ],
    "bundledBody": true,
    "body": "---\nname: openapi-spec-generation\ndescription: 对齐 PRD 数据字段、状态枚举与 REST/OpenAPI 接口契约及错误码\nstage: engineering\nlicense: MIT\n---\n\n# PRD 与 OpenAPI 契约对齐\n\n## 核对清单\n1. **请求与响应字段**：逐一核对字段名、类型、必填性、长度上限与默认值。\n2. **状态与枚举值**：前后端使用统一英文枚举键 + 独立中文展示映射。\n3. **错误码契约**：明确 400（参数校验）、403（越权）、404（不存在/软删）、409（并发冲突/重复提交）的返回结构与用户可读文案。\n4. **分页与排序**：统一 `limit`/`offset` 或游标契约与上限约束。"
  },
  {
    "slug": "data-dictionary",
    "name": "data-dictionary",
    "title": "数据字典（data-dictionary）",
    "stage": "engineering",
    "summary": "定义数据元素、结构、组合及使用关系。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/data-dictionary/SKILL.md",
    "tags": [
      "engineering",
      "data",
      "dictionary"
    ],
    "bundledBody": false
  },
  {
    "slug": "data-modeling",
    "name": "data-modeling",
    "title": "实体关系建模（data-modeling）",
    "stage": "engineering",
    "summary": "把业务对象、属性和基数关系建模成 ER 图。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/data-modeling/SKILL.md",
    "tags": [
      "engineering",
      "data",
      "modeling"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-architecture",
    "name": "bmad-architecture",
    "title": "架构方案（bmad-architecture）",
    "stage": "engineering",
    "summary": "形成跨模块实现所需的架构决策和一致性约束。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/reference/skills-and-agents.md",
    "tags": [
      "engineering",
      "bmad",
      "architecture"
    ],
    "bundledBody": false
  },
  {
    "slug": "architecture-decision-records",
    "name": "architecture-decision-records",
    "title": "架构决策记录（architecture-decision-records）",
    "stage": "engineering",
    "summary": "用 ADR 保存一个重要选择的背景、备选项和代价。",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents/blob/main/plugins/documentation-generation/skills/architecture-decision-records/SKILL.md",
    "tags": [
      "engineering",
      "architecture",
      "decision",
      "records"
    ],
    "bundledBody": false
  },
  {
    "slug": "epic-breakdown-advisor",
    "name": "epic-breakdown-advisor",
    "title": "大需求业务拆分（epic-breakdown-advisor）",
    "stage": "engineering",
    "summary": "将 Epic 拆成可交付、可验证的故事切片。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/epic-breakdown-advisor",
    "tags": [
      "engineering",
      "epic",
      "breakdown",
      "advisor"
    ],
    "bundledBody": false
  },
  {
    "slug": "speckit-tasks",
    "name": "speckit-tasks",
    "title": "实现任务分解（speckit-tasks）",
    "stage": "engineering",
    "summary": "根据规格与技术计划生成带依赖顺序的实施任务。",
    "license": "MIT",
    "sourceRepo": "github/spec-kit",
    "sourceUrl": "https://github.com/github/spec-kit/blob/main/templates/commands/tasks.md",
    "tags": [
      "engineering",
      "speckit",
      "tasks"
    ],
    "bundledBody": false
  },
  {
    "slug": "change-impact-analysis",
    "name": "change-impact-analysis",
    "title": "变更影响分析（change-impact-analysis）",
    "stage": "engineering",
    "summary": "识别需求变化波及的产物、依赖和工作量。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/change-impact-analysis/SKILL.md",
    "tags": [
      "engineering",
      "change",
      "impact",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "requesting-code-review",
    "name": "requesting-code-review",
    "title": "技术评审准备（requesting-code-review）",
    "stage": "engineering",
    "summary": "带着规格、改动范围和实现背景发起代码评审。",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/tree/main/skills/requesting-code-review",
    "tags": [
      "engineering",
      "requesting",
      "code",
      "review"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-walkthrough",
    "name": "bmad-walkthrough",
    "title": "人工技术走读（bmad-walkthrough）",
    "stage": "engineering",
    "summary": "按块引导人员审阅提交、PR、文件或目录。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/reference/skills-and-agents.md",
    "tags": [
      "engineering",
      "bmad",
      "walkthrough"
    ],
    "bundledBody": false
  },
  {
    "slug": "systematic-debugging",
    "name": "systematic-debugging",
    "title": "系统化联调排查（systematic-debugging）",
    "stage": "engineering",
    "summary": "从复现和证据入手定位根因，再验证修复。",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/tree/main/skills/systematic-debugging",
    "tags": [
      "engineering",
      "systematic",
      "debugging"
    ],
    "bundledBody": false
  },
  {
    "slug": "playwright-api-testing",
    "name": "Playwright API Testing",
    "title": "接口验证规则（Playwright API Testing）",
    "stage": "engineering",
    "summary": "指导编写对 API 请求、响应及断言的测试。",
    "license": "CC0-1.0",
    "sourceRepo": "PatrickJS/awesome-cursorrules",
    "sourceUrl": "https://github.com/PatrickJS/awesome-cursorrules/blob/main/rules/playwright-api-testing-cursorrules-prompt-file.mdc",
    "tags": [
      "engineering",
      "playwright",
      "api",
      "testing"
    ],
    "bundledBody": false
  },
  {
    "slug": "gh-fix-ci",
    "name": "gh-fix-ci",
    "title": "GitHub CI 失败诊断（gh-fix-ci）",
    "stage": "engineering",
    "summary": "查看 PR 的失败检查，分析日志并定位问题。",
    "license": "See source repo",
    "sourceRepo": "openai/skills",
    "sourceUrl": "https://github.com/openai/skills/tree/main/skills/.curated/gh-fix-ci",
    "tags": [
      "engineering",
      "gh",
      "fix",
      "ci"
    ],
    "bundledBody": false
  },
  {
    "slug": "mcp-builder",
    "name": "mcp-builder",
    "title": "MCP 工具契约设计（mcp-builder）",
    "stage": "engineering",
    "summary": "指导设计 Agent 可理解、可调用的 MCP 工具。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/mcp-builder",
    "tags": [
      "engineering",
      "mcp",
      "builder"
    ],
    "bundledBody": false
  },
  {
    "slug": "test-scenarios",
    "name": "test-scenarios",
    "title": "业务测试场景（test-scenarios）",
    "stage": "review",
    "summary": "从用户故事推导正常、边界、异常场景。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/test-scenarios",
    "tags": [
      "review",
      "test",
      "scenarios"
    ],
    "bundledBody": false
  },
  {
    "slug": "dummy-dataset",
    "name": "dummy-dataset",
    "title": "仿真测试数据（dummy-dataset）",
    "stage": "review",
    "summary": "生成符合给定结构的 CSV、JSON、SQL 等假数据。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/dummy-dataset",
    "tags": [
      "review",
      "dummy",
      "dataset"
    ],
    "bundledBody": false
  },
  {
    "slug": "requirements-testing",
    "name": "requirements-testing",
    "title": "从需求推导验收用例（requirements-testing）",
    "stage": "review",
    "summary": "检查需求可测性并将其转换为验收测试。",
    "license": "See source repo",
    "sourceRepo": "jdm4pku/RE-Skills",
    "sourceUrl": "https://github.com/jdm4pku/RE-Skills/blob/main/skills/requirements-testing/SKILL.md",
    "tags": [
      "review",
      "requirements",
      "testing"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-tea-test-design",
    "name": "bmad-tea-test-design",
    "title": "风险驱动测试设计（bmad-tea-test-design）",
    "stage": "review",
    "summary": "按系统或需求风险制定覆盖策略和测试优先级。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/bmad-method-test-architecture-enterprise",
    "sourceUrl": "https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise/blob/main/docs/reference/commands.md#test-design",
    "tags": [
      "review",
      "bmad",
      "tea",
      "test",
      "design"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-tea-automate",
    "name": "bmad-tea-automate",
    "title": "自动化验收与覆盖扩展（bmad-tea-automate）",
    "stage": "review",
    "summary": "可在开发前生成验收测试骨架，也可为既有功能补覆盖。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/bmad-method-test-architecture-enterprise",
    "sourceUrl": "https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise/blob/main/docs/reference/commands.md#automate",
    "tags": [
      "review",
      "bmad",
      "tea",
      "automate"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-tea-nfr",
    "name": "bmad-tea-nfr",
    "title": "非功能验收（bmad-tea-nfr）",
    "stage": "review",
    "summary": "评估非功能要求及其证据是否满足目标。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/bmad-method-test-architecture-enterprise",
    "sourceUrl": "https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise/blob/main/docs/reference/commands.md",
    "tags": [
      "review",
      "bmad",
      "tea",
      "nfr"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-tea-test-review",
    "name": "bmad-tea-test-review",
    "title": "测试质量评审（bmad-tea-test-review）",
    "stage": "review",
    "summary": "评估现有测试本身的质量、稳定性和改进空间。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/bmad-method-test-architecture-enterprise",
    "sourceUrl": "https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise/blob/main/docs/reference/commands.md#test-review",
    "tags": [
      "review",
      "bmad",
      "tea",
      "test"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-tea-trace",
    "name": "bmad-tea-trace",
    "title": "AC 与测试覆盖追踪（bmad-tea-trace）",
    "stage": "review",
    "summary": "将需求、测试覆盖和验收判断关联起来。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/bmad-method-test-architecture-enterprise",
    "sourceUrl": "https://github.com/bmad-code-org/bmad-method-test-architecture-enterprise/blob/main/docs/reference/commands.md#trace",
    "tags": [
      "review",
      "bmad",
      "tea",
      "trace"
    ],
    "bundledBody": false
  },
  {
    "slug": "verify-work",
    "name": "verify-work",
    "title": "人工 UAT 工作流（verify-work）",
    "stage": "review",
    "summary": "生成 UAT 脚本，逐项记录使用者观察到的结果和问题。",
    "license": "MIT",
    "sourceRepo": "gsd-build/get-shit-done",
    "sourceUrl": "https://github.com/gsd-build/get-shit-done/blob/main/get-shit-done/workflows/verify-work.md",
    "tags": [
      "review",
      "verify",
      "work"
    ],
    "bundledBody": false
  },
  {
    "slug": "test-driven-development",
    "name": "test-driven-development",
    "title": "测试驱动修复（test-driven-development）",
    "stage": "review",
    "summary": "先用失败测试锁定行为，再实现并验证通过。",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/tree/main/skills/test-driven-development",
    "tags": [
      "review",
      "test",
      "driven",
      "development"
    ],
    "bundledBody": false
  },
  {
    "slug": "pixel-perfect",
    "name": "pixel-perfect",
    "title": "截图基线回归（pixel-perfect）",
    "stage": "review",
    "summary": "用 Playwright 将同状态截图与视觉基线逐像素比较。",
    "license": "MIT",
    "sourceRepo": "maxrihter/claude-skill-visual-regression",
    "sourceUrl": "https://github.com/maxrihter/claude-skill-visual-regression/blob/main/SKILL.md",
    "tags": [
      "review",
      "pixel",
      "perfect"
    ],
    "bundledBody": false
  },
  {
    "slug": "webapp-testing",
    "name": "webapp-testing",
    "title": "浏览器功能验收（webapp-testing）",
    "stage": "review",
    "summary": "用 Playwright 操作运行中的网页并捕获界面和调试证据。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/webapp-testing",
    "tags": [
      "review",
      "webapp",
      "testing"
    ],
    "bundledBody": false
  },
  {
    "slug": "qa-bug-report",
    "name": "QA Bug Report",
    "title": "缺陷报告规则（QA Bug Report）",
    "stage": "review",
    "summary": "用统一结构记录环境、复现步骤、期望与实际行为。",
    "license": "CC0-1.0",
    "sourceRepo": "PatrickJS/awesome-cursorrules",
    "sourceUrl": "https://github.com/PatrickJS/awesome-cursorrules/blob/main/rules/qa-bug-report-cursorrules-prompt-file.mdc",
    "tags": [
      "review",
      "qa",
      "bug",
      "report"
    ],
    "bundledBody": false
  },
  {
    "slug": "verification-before-completion",
    "name": "verification-before-completion",
    "title": "完成前证据核对（verification-before-completion）",
    "stage": "review",
    "summary": "要求完成声明有当次执行的验证结果支撑。",
    "license": "MIT",
    "sourceRepo": "obra/superpowers",
    "sourceUrl": "https://github.com/obra/superpowers/tree/main/skills/verification-before-completion",
    "tags": [
      "review",
      "verification",
      "before",
      "completion"
    ],
    "bundledBody": false
  },
  {
    "slug": "release-notes",
    "name": "release-notes",
    "title": "用户版发布说明（release-notes）",
    "stage": "delivery",
    "summary": "将工单、PRD 和变更记录改写为用户可读的版本说明。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/release-notes",
    "tags": [
      "delivery",
      "release",
      "notes"
    ],
    "bundledBody": false
  },
  {
    "slug": "changelog-generator",
    "name": "changelog-generator",
    "title": "Git 更新日志（changelog-generator）",
    "stage": "delivery",
    "summary": "从提交历史归类和整理变更。",
    "license": "See source repo",
    "sourceRepo": "ComposioHQ/awesome-claude-skills",
    "sourceUrl": "https://github.com/ComposioHQ/awesome-claude-skills/tree/master/changelog-generator",
    "tags": [
      "delivery",
      "changelog",
      "generator"
    ],
    "bundledBody": false
  },
  {
    "slug": "gtm-strategy",
    "name": "gtm-strategy",
    "title": "GTM 上市策略（gtm-strategy）",
    "stage": "delivery",
    "summary": "把目标市场、渠道、信息、指标和发布计划连起来。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-go-to-market/skills/gtm-strategy",
    "tags": [
      "delivery",
      "gtm",
      "strategy"
    ],
    "bundledBody": false
  },
  {
    "slug": "launch",
    "name": "launch",
    "title": "上线准备清单（launch）",
    "stage": "delivery",
    "summary": "规划内测、早期用户、公告时机和正式发布检查。",
    "license": "MIT",
    "sourceRepo": "coreyhaines31/marketingskills",
    "sourceUrl": "https://github.com/coreyhaines31/marketingskills/blob/main/skills/launch/SKILL.md",
    "tags": [
      "delivery",
      "launch"
    ],
    "bundledBody": false
  },
  {
    "slug": "beachhead-segment",
    "name": "beachhead-segment",
    "title": "首发客户选择（beachhead-segment）",
    "stage": "delivery",
    "summary": "选择最有机会验证产品价值的首批细分客户。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-go-to-market/skills/beachhead-segment",
    "tags": [
      "delivery",
      "beachhead",
      "segment"
    ],
    "bundledBody": false
  },
  {
    "slug": "competitive-battlecard",
    "name": "competitive-battlecard",
    "title": "销售竞品对战卡（competitive-battlecard）",
    "stage": "delivery",
    "summary": "生成面向销售的差异点、异议回应及应对策略。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-go-to-market/skills/competitive-battlecard",
    "tags": [
      "delivery",
      "competitive",
      "battlecard"
    ],
    "bundledBody": false
  },
  {
    "slug": "doc-coauthoring",
    "name": "doc-coauthoring",
    "title": "文档协同编写（doc-coauthoring）",
    "stage": "delivery",
    "summary": "通过收集上下文、分节起草、读者检验完善文档。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/doc-coauthoring",
    "tags": [
      "delivery",
      "doc",
      "coauthoring"
    ],
    "bundledBody": false
  },
  {
    "slug": "technical-documentation",
    "name": "technical-documentation",
    "title": "操作指南与参考手册（technical-documentation）",
    "stage": "delivery",
    "summary": "按读者任务编写入门指南、操作步骤和参考说明。",
    "license": "MIT",
    "sourceRepo": "wondelai/skills",
    "sourceUrl": "https://github.com/wondelai/skills/blob/main/plugins/wondelai-skills/skills/technical-documentation/SKILL.md",
    "tags": [
      "delivery",
      "technical",
      "documentation"
    ],
    "bundledBody": false
  },
  {
    "slug": "process-doc",
    "name": "process-doc",
    "title": "业务 SOP（process-doc）",
    "stage": "delivery",
    "summary": "将实际业务流程整理成 SOP、流程图和职责分工表。",
    "license": "Apache-2.0",
    "sourceRepo": "anthropics/knowledge-work-plugins",
    "sourceUrl": "https://github.com/anthropics/knowledge-work-plugins/blob/main/operations/skills/process-doc/SKILL.md",
    "tags": [
      "delivery",
      "process",
      "doc"
    ],
    "bundledBody": false
  },
  {
    "slug": "pptx",
    "name": "pptx",
    "title": "业务培训课件制作（pptx）",
    "stage": "delivery",
    "summary": "创建或编辑可交付的 PowerPoint 文件。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/pptx",
    "tags": [
      "delivery",
      "pptx"
    ],
    "bundledBody": false
  },
  {
    "slug": "docx",
    "name": "docx",
    "title": "Word 交付文档制作（docx）",
    "stage": "delivery",
    "summary": "创建、编辑和组织正式 Word 文档。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/docx",
    "tags": [
      "delivery",
      "docx"
    ],
    "bundledBody": false
  },
  {
    "slug": "eol-message",
    "name": "eol-message",
    "title": "功能下线通知（eol-message）",
    "stage": "delivery",
    "summary": "为产品或功能退役编写对外说明和迁移指引。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/tree/main/skills/eol-message",
    "tags": [
      "delivery",
      "eol",
      "message"
    ],
    "bundledBody": false
  },
  {
    "slug": "eol-internal-enablement",
    "name": "eol-internal-enablement",
    "title": "下线客服与销售培训（eol-internal-enablement）",
    "stage": "delivery",
    "summary": "在对外公告前准备内部 FAQ、话术及异议处理。",
    "license": "See source repo",
    "sourceRepo": "deanpeters/Product-Manager-Skills",
    "sourceUrl": "https://github.com/deanpeters/Product-Manager-Skills/blob/main/skills/eol-internal-enablement/SKILL.md",
    "tags": [
      "delivery",
      "eol",
      "internal",
      "enablement"
    ],
    "bundledBody": false
  },
  {
    "slug": "gtm-motions",
    "name": "gtm-motions",
    "title": "市场进入方式选择（gtm-motions）",
    "stage": "delivery",
    "summary": "比较产品驱动、销售驱动等获客和交付方式。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-go-to-market/skills/gtm-motions",
    "tags": [
      "delivery",
      "gtm",
      "motions"
    ],
    "bundledBody": false
  },
  {
    "slug": "sprint-plan",
    "name": "sprint-plan",
    "title": "迭代与版本规划（sprint-plan）",
    "stage": "delivery",
    "summary": "结合容量、候选故事、依赖和风险规划 Sprint。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/sprint-plan",
    "tags": [
      "delivery",
      "sprint",
      "plan"
    ],
    "bundledBody": false
  },
  {
    "slug": "retro",
    "name": "retro",
    "title": "迭代复盘（retro）",
    "stage": "delivery",
    "summary": "引导团队回顾本次迭代并形成改进行动。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/retro",
    "tags": [
      "delivery",
      "retro"
    ],
    "bundledBody": false
  },
  {
    "slug": "pre-mortem",
    "name": "pre-mortem",
    "title": "事前风险推演（pre-mortem）",
    "stage": "delivery",
    "summary": "假设项目已经失败，倒推出重要风险和预警信号。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/pre-mortem",
    "tags": [
      "delivery",
      "pre",
      "mortem"
    ],
    "bundledBody": false
  },
  {
    "slug": "postmortem-writing",
    "name": "postmortem-writing",
    "title": "事故复盘（postmortem-writing）",
    "stage": "delivery",
    "summary": "按无责复盘方式记录影响、时间线、成因和整改项。",
    "license": "MIT",
    "sourceRepo": "wshobson/agents",
    "sourceUrl": "https://github.com/wshobson/agents/tree/main/plugins/incident-response/skills/postmortem-writing",
    "tags": [
      "delivery",
      "postmortem",
      "writing"
    ],
    "bundledBody": false
  },
  {
    "slug": "stakeholder-map",
    "name": "stakeholder-map",
    "title": "干系人沟通地图（stakeholder-map）",
    "stage": "delivery",
    "summary": "按影响力和关注程度设计沟通策略。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/stakeholder-map",
    "tags": [
      "delivery",
      "stakeholder",
      "map"
    ],
    "bundledBody": false
  },
  {
    "slug": "summarize-meeting",
    "name": "summarize-meeting",
    "title": "会议决议提炼（summarize-meeting）",
    "stage": "delivery",
    "summary": "从会议记录提取决定、待办和未解决问题。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-execution/skills/summarize-meeting",
    "tags": [
      "delivery",
      "summarize",
      "meeting"
    ],
    "bundledBody": false
  },
  {
    "slug": "internal-comms",
    "name": "internal-comms",
    "title": "内部项目通报（internal-comms）",
    "stage": "delivery",
    "summary": "为不同内部受众起草进展、风险和组织沟通材料。",
    "license": "See source repo",
    "sourceRepo": "anthropics/skills",
    "sourceUrl": "https://github.com/anthropics/skills/tree/main/skills/internal-comms",
    "tags": [
      "delivery",
      "internal",
      "comms"
    ],
    "bundledBody": false
  },
  {
    "slug": "cohort-analysis",
    "name": "cohort-analysis",
    "title": "同期群分析（cohort-analysis）",
    "stage": "delivery",
    "summary": "比较不同批次用户的留存、采用和参与度变化。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-data-analytics/skills/cohort-analysis",
    "tags": [
      "delivery",
      "cohort",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "sql-queries",
    "name": "sql-queries",
    "title": "指标查询草拟（sql-queries）",
    "stage": "delivery",
    "summary": "将业务问题转成指定数据库方言的 SQL。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-data-analytics/skills/sql-queries",
    "tags": [
      "delivery",
      "sql",
      "queries"
    ],
    "bundledBody": false
  },
  {
    "slug": "ab-test-analysis",
    "name": "ab-test-analysis",
    "title": "A/B 实验结果分析（ab-test-analysis）",
    "stage": "delivery",
    "summary": "检查样本量、统计结果，并给出继续、停止或发布建议。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-data-analytics/skills/ab-test-analysis",
    "tags": [
      "delivery",
      "ab",
      "test",
      "analysis"
    ],
    "bundledBody": false
  },
  {
    "slug": "ab-testing",
    "name": "ab-testing",
    "title": "A/B 实验设计（ab-testing）",
    "stage": "delivery",
    "summary": "规划假设、分组、指标和停止规则，也支持解读实验。",
    "license": "MIT",
    "sourceRepo": "coreyhaines31/marketingskills",
    "sourceUrl": "https://github.com/coreyhaines31/marketingskills/tree/main/skills/ab-testing",
    "tags": [
      "delivery",
      "ab",
      "testing"
    ],
    "bundledBody": false
  },
  {
    "slug": "growth-loops",
    "name": "growth-loops",
    "title": "增长循环设计（growth-loops）",
    "stage": "delivery",
    "summary": "描述一个用户行为如何带来下一轮获客或使用。",
    "license": "MIT",
    "sourceRepo": "phuryn/pm-skills",
    "sourceUrl": "https://github.com/phuryn/pm-skills/tree/main/pm-go-to-market/skills/growth-loops",
    "tags": [
      "delivery",
      "growth",
      "loops"
    ],
    "bundledBody": false
  },
  {
    "slug": "churn-prevention",
    "name": "churn-prevention",
    "title": "流失预防（churn-prevention）",
    "stage": "delivery",
    "summary": "分析取消原因、挽留方案和续费失败恢复。",
    "license": "MIT",
    "sourceRepo": "coreyhaines31/marketingskills",
    "sourceUrl": "https://github.com/coreyhaines31/marketingskills/blob/main/skills/churn-prevention/SKILL.md",
    "tags": [
      "delivery",
      "churn",
      "prevention"
    ],
    "bundledBody": false
  },
  {
    "slug": "bmad-eval",
    "name": "bmad-eval",
    "title": "工作台 Skill 效果评估（bmad-eval）",
    "stage": "delivery",
    "summary": "用基线、变体、质量和触发评测衡量 Skill 表现。",
    "license": "See source repo",
    "sourceRepo": "bmad-code-org/BMAD-METHOD",
    "sourceUrl": "https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/reference/skills-and-agents.md",
    "tags": [
      "delivery",
      "bmad",
      "eval"
    ],
    "bundledBody": false
  }
];
