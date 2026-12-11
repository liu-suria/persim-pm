import type { DatabaseSync } from 'node:sqlite';
import type { TaskRuleScene } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';

export type MasterSkillStage = Extract<
  TaskRuleScene,
  'discovery' | 'prd' | 'prototype' | 'engineering' | 'review' | 'release'
>;

export interface MasterSkillDefinition {
  id: string;
  slug: string;
  title: string;
  taskStage: MasterSkillStage;
  description: string;
  deliverable: string;
  content: string;
}

export interface ParsedSkillFrontmatter {
  name?: string;
  title?: string;
  stage?: string;
  description?: string;
  deliverable?: string;
  tags: string[];
}

export function parseSkillFrontmatter(content: string): ParsedSkillFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { tags: [] };
  const result: ParsedSkillFrontmatter = { tags: [] };
  for (const rawLine of match[1].split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = rawLine.slice(idx + 1).trim();
    if (!val) continue;
    if (key === 'tags') {
      const inner = val.replace(/^\[|\]$/g, '');
      result.tags = inner
        .split(',')
        .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    } else if (key === 'name' || key === 'title' || key === 'stage' || key === 'description' || key === 'deliverable') {
      result[key] = val.replace(/^['"]|['"]$/g, '');
    }
  }
  return result;
}

function buildSkillDoc(meta: {
  slug: string;
  title: string;
  stage: MasterSkillStage;
  description: string;
  deliverable: string;
  tags: string[];
  when: string;
  inputs: string;
  steps: string[];
  output: string;
  criteria: string;
  refs: string;
}): MasterSkillDefinition {
  const frontmatter = [
    '---',
    `name: ${meta.slug}`,
    `title: ${meta.title}`,
    `stage: ${meta.stage}`,
    `description: ${meta.description}`,
    `deliverable: ${meta.deliverable}`,
    `tags: [${meta.tags.join(', ')}]`,
    '---'
  ].join('\n');
  const body = [
    `## 适用条件\n${meta.when}`,
    `## 输入\n${meta.inputs}`,
    `## 步骤\n${meta.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `## 交付物\n${meta.output}`,
    `## 完成判据\n${meta.criteria}`,
    `## 引用\n${meta.refs}`
  ].join('\n\n');
  return {
    id: `skill_${meta.slug}`,
    slug: meta.slug,
    title: meta.title,
    taskStage: meta.stage,
    description: meta.description,
    deliverable: meta.deliverable,
    content: `${frontmatter}\n\n${body}`
  };
}

export const MASTER_SKILLS: readonly MasterSkillDefinition[] = [
  buildSkillDoc({
    slug: 'evidence-theme-coding',
    title: '访谈与工单主题编码',
    stage: 'discovery',
    description: '将访谈纪要与客服工单按原话切片编码并映射到 OST 机会树，显式保留反例与样本边界。',
    deliverable: '主题证据与机会树表',
    tags: ['discovery', 'ost', 'coding', 'interviews', 'tickets'],
    when: '面临多来源定性材料（访谈录音、工单、反馈群）且团队对痛点优先级存在分歧，需要把零散声音收敛为可追责的机会结构时启用。',
    inputs: '原始访谈逐字稿或带编号的客服工单样本（含时间、角色、套餐/渠道标签）及本季度期望结果（Desired Outcome）。',
    steps: [
      '原子切片：将每条原始记录拆成单事实证据卡片（角色 + 情境 + 动作 + 阻碍），每卡绑定唯一来源编号，严禁提前改写为功能建议。',
      '双层编码：先做开放编码提炼具体痛点标签，再按业务流程归并为 3–6 个一级机会主题与子机会节点，形成机会解决方案树（OST）骨架。',
      '频次与严重度交叉：统计各主题覆盖的独立用户数与阻塞时长，避免单一高音量客户拉偏排序。',
      '反例留存：为每个头部主题强制检索至少 1 条不成立或无痛感的反例样本，标注适用前提与排除人群。',
      '收敛决策：在机会树叶节点圈定 1–2 个目标机会，暂不跳入具体界面方案。'
    ],
    output: '《主题证据与机会树表》：包含目标结果、一级/二级机会节点、来源编号索引、独立样本数、反例摘录与排除人群说明。',
    criteria: '每个高优机会至少关联 3 条不同来源的原话编号；所有主结论均附反例与样本口径；无未拆解的功能许愿池混入机会层。',
    refs: 'Teresa Torres《Continuous Discovery Habits》(OST 机会解决方案树)；扎根理论开放/主轴编码法。'
  }),
  buildSkillDoc({
    slug: 'appetite-opportunity-sizing',
    title: '机会量级估算与胃口定界',
    stage: 'discovery',
    description: '结合 Shape Up 胃口定界与自下而上敏感性估算，产出带假设来源的机会区间与兔子洞清单。',
    deliverable: '带假设来源的机会区间与兔子洞清单',
    tags: ['discovery', 'shape-up', 'appetite', 'sizing', 'rabbit-holes'],
    when: '候选机会不止一个或投入产出比模糊，需要在立项前锁定最大可承受周期并提前排除隐性技术/业务深坑时启用。',
    inputs: '目标机会描述、现有漏斗或工单基线数据、研发/设计可用周期约束及历史类似项目的交付实绩。',
    steps: [
      '反推胃口（Appetite）：先问“这个问题值多少周投入”，在 1–2 周小批量或 6 周大批量中选定固定时间盒，而非先估工时再凑排期。',
      '自下而上拆公式：把潜在收益拆解为可独立核验的因子（触达人数 × 转化/提效幅度 × 单次价值），逐项写明数据来源或类比依据。',
      '三点敏感性测算：为最不确定的 2 个因子分别给保守/基准/乐观三档取值，识别决定结论翻转的关键敏感项。',
      '排查兔子洞（Rabbit Holes）：围绕边界规则、历史脏数据、第三方依赖列出最可能导致周期失控的 3–5 个技术或流程暗坑。',
      '写清降级对策：为每个兔子洞指定“砍掉/人工兜底/先做子集”的明确边界，确保方案严丝合缝落入既定胃口。'
    ],
    output: '《带假设来源的机会区间与兔子洞清单》：含固定胃口周期、拆解公式与三档收益区间、敏感因子及逐条兔子洞化解策略。',
    criteria: '所有估算数字均可追溯至基线或显式假设；保守档仍能支撑决策或明确触发放弃；每条兔子洞均有对应的范围削减动作。',
    refs: 'Ryan Singer《Shape Up》(Appetite & Rabbit Holes)；Fermi 自下而上分解估算。'
  }),
  buildSkillDoc({
    slug: 'working-backwards-prfaq',
    title: '逆向立项压测（PR/FAQ）',
    stage: 'discovery',
    description: '以发布日新闻稿倒推客户价值，并通过内外硬核 FAQ 与事前验尸（Pre-mortem）完成立项压测。',
    deliverable: '一页纸新闻稿与内外部硬核 FAQ',
    tags: ['discovery', 'prfaq', 'working-backwards', 'pre-mortem'],
    when: '准备启动 0→1 新产品、新收费模块或高投入重构，需在写代码和画高保真前对商业闭环与致命风险做一次冷酷压测时启用。',
    inputs: '已确认的目标机会、目标用户画像、商业/成本边界及主要利益相关方的核心质疑。',
    steps: [
      '撰写一页纸新闻稿（PR）：以未来发布日口吻写清标题、副标题、问题现状、方案核心体验、客户原话背书与上手路径，全文严禁内部术语。',
      '编写外部 FAQ：模拟挑剔客户追问价格、迁移成本、隐私安全、不支持的场景与竞品替代差异，给出正面、无回避的答复。',
      '编写内部 FAQ：直面团队最不愿回答的问题——单位经济模型、组织依赖、法律合规、维护负担与不做它的机会成本。',
      '执行事前验尸（Pre-mortem）：假设 6 个月后项目彻底失败，独立列出 3–5 个最可能的致命死因，并反向补入应对措施或止损红线。',
      '压测评审：由非项目主导人逐段挑刺，标出“尚未证实的致命假设”并转入最小验证计划。'
    ],
    output: '《一页纸新闻稿与内外部硬核 FAQ》：含不超过 1 页的客户新闻稿、外部 FAQ、内部 FAQ 及事前验尸死因与红线表。',
    criteria: '新闻稿可让非技术人员 2 分钟读懂核心价值；FAQ 覆盖定价/迁移/失败止损三大硬问题；致命假设均附低成本验证方式。',
    refs: 'Amazon Working Backwards (PR/FAQ)；Gary Klein《Performing a Project Premortem》。'
  }),
  buildSkillDoc({
    slug: 'domain-object-modeling',
    title: '业务对象与归属建模',
    stage: 'prd',
    description: '从真实业务单据反推核心实体、唯一身份、关系基数、主从归属与编号语义，消除跨端概念漂移。',
    deliverable: '对象关系图与实体字典',
    tags: ['prd', 'ddd', 'modeling', 'entities', 'schema'],
    when: '需求涉及多单据流转、多端共用核心数据（如订单/履约单/账单拆分）或团队对同一名词理解不一、频繁扯皮时启用。',
    inputs: '3–5 份真实业务单据/导出表样、现有核心表结构或接口文档，以及跨端业务流程草图。',
    steps: [
      '从真实单据抽名词：圈出单据中独立产生、流转或被结算的对象，剔除纯展示聚合视图，确定核心领域实体清单。',
      '定义身份与生命周期：为每个实体明确全局唯一标识、编号语义（是否带业务前缀/可读性要求）、创建起点与归档/作废终点。',
      '标定关系基数与归属：用 `1:1`、`1:N`、`N:M` 标明实体关联，显式指定主从归属（Aggregate Root）与级联删除/冻结规则。',
      '厘清快照 vs 引用：区分必须随主数据动态更新的引用字段（如当前姓名）与成单瞬间必须冻结的历史快照（如当时单价、税率）。',
      '走查边界单据：用一笔含拆单、部分退款或跨组织转交的真实复杂单据逐字段验证模型是否自洽。'
    ],
    output: '《对象关系图与实体字典》：含 Mermaid ER 关系图、实体唯一身份与编号规则表、主从归属及快照/引用属性矩阵。',
    criteria: '同一业务名词在全文档仅对应唯一实体；所有关联均标明基数与级联策略；历史单据改价/删主数据时快照不漂移。',
    refs: 'Eric Evans《Domain-Driven Design》(Aggregate & Entity)；Martin Fowler《Analysis Patterns》。'
  }),
  buildSkillDoc({
    slug: 'policy-decision-table',
    title: '组合策略消歧与状态机',
    stage: 'prd',
    description: '用组合决策表与确定性状态机穷举规则分支，通过反例定位策略冲突并封堵终态非法迁移。',
    deliverable: '业务决策表与状态迁移矩阵',
    tags: ['prd', 'decision-table', 'state-machine', 'policy', 'stripe'],
    when: '业务包含 3 个以上叠加条件（优惠/风控/审批/分润）或复杂单据状态流转，自然语言描述极易遗漏组合或出现规则打架时启用。',
    inputs: '需求草稿中的业务规则、全部影响条件变量、合法状态集合及对应动作/副作用清单。',
    steps: [
      '枚举输入维度与状态集：列出全部离散条件及其完整取值域（含空值/未知），明确初始态、中间态与不可逆终态。',
      '构造组合决策表：以“条件组合 → 唯一输出动作/优先级”建表，合并真正无关的“不关心（-）”项，确保任意输入仅命中一行。',
      '反例冲突扫描：构造边界与互斥反例逐行压测，定位“同时命中两行（冲突）”或“落入空白（遗漏）”的规则缝隙并显式补齐默认兜底。',
      '绘制确定性状态迁移矩阵：按 `当前态 × 事件 → 目标态 + 守卫条件 + 副作用` 填表，遵循 Stripe 确定性原则显式标明每条非法迁移的拒绝码。',
      '封堵终态与并发竞争：确认所有终态无出边，标注两个并发事件同时到达同一中间态时的胜出裁决规则。'
    ],
    output: '《业务决策表与状态迁移矩阵》：含完备无冲突的组合决策表、状态迁移矩阵（含拒绝码）及 3 组反例验证记录。',
    criteria: '输入空间 100% 互斥且完备（MECE）；所有终态均无合法出边；并发竞争与未知组合均有确定的默认行为与错误语义。',
    refs: 'Stripe 确定性状态机设计实践；ISO/IEC 决策表完备性与一致性检验法。'
  }),
  buildSkillDoc({
    slug: 'vertical-slice-scoping',
    title: '垂直切片与范围裁剪',
    stage: 'prd',
    description: '运用 Linear Method 垂直切片与固定周期可变范围策略，将大需求拆解为可独立验收的增量切片。',
    deliverable: '可独立验收切片清单与不做项',
    tags: ['prd', 'scoping', 'vertical-slice', 'linear-method', 'mvp'],
    when: '需求体量超过单次迭代承载力，或团队习惯按前端/后端/联调水平拆分导致长期无法端到端验证时启用。',
    inputs: '完整需求目标、核心用户旅程、已锁定的研发周期胃口及各角色依赖清单。',
    steps: [
      '切出钢丝主干（Walking Skeleton）：优先定义切片 1——打通从入口到持久化的最小端到端闭环，哪怕仅支持单一高频类型。',
      '按价值与风险垂直切分：将后续能力按“完整用户结果”拆成 3–5 个独立切片，每片均包含对应数据、接口与界面改动，禁止纯技术层切片。',
      '设定固定周期、可变范围：按上线截止日倒推容量，将切片分为“必保核心（Must）”与“可顺延增强（Flexible）”。',
      '显式写清不做项（Non-Goals）：列出本期刻意延后的配置化、批量操作与边缘兼容，并写明触发重开的业务阈值。',
      '绑定切片验收信号：为每个切片定义一条 5 分钟内可现场演示的端到端验收场景与独立上线开关。'
    ],
    output: '《可独立验收切片清单与不做项》：含切片序号、端到端价值描述、依赖顺序、验收场景以及带重开条件的不做项列表。',
    criteria: '每个切片均可独立演示与灰度发布，无“前端做完等后端两周”的水平割裂；不做项清晰具体，杜绝范围蔓延。',
    refs: 'Linear Method《Principles & Practices》(Momentum & Scoping)；Shape Up Fixed Time Variable Scope。'
  }),
  buildSkillDoc({
    slug: 'navigation-tree-testing',
    title: '信息架构与入口树测',
    stage: 'prototype',
    description: '脱离视觉干扰，用纯文本菜单树与真实任务卡测试用户首次点击与误入路径，量化修复导航迷航。',
    deliverable: '入口可寻性报告',
    tags: ['prototype', 'ia', 'tree-testing', 'navigation', 'ux'],
    when: '新增一级/二级菜单、重组后台导航目录、整合多业务入口，或老用户频繁反馈“找不到功能在哪”时启用。',
    inputs: '候选纯文本菜单树（仅保留各级标签，去除图标与布局）及 5–8 个高频真实业务任务。',
    steps: [
      '构建去视觉菜单树：将现行或新版菜单导出为纯层级文本，隐去搜索框、颜色与徽章提示，确保仅靠分类语义接受检验。',
      '编写情境任务卡：用业务目标描述任务（如“查看上月已开票但未回款的客户”），严禁在题干中直接泄露出菜单原词。',
      '模拟或抽样走查：邀请 5–8 位目标角色（或跨岗位未参与设计者）逐题选出首次点击路径，记录每一步的犹豫、回退与最终落点。',
      '量化三项指标：按任务汇总首次点击正确率（First Click）、直达率（Directness）与最常误入的诱饵菜单节点。',
      '收敛结构修订：对直达率 < 70% 的任务执行重命名、合并同义目录或增设跨模块快捷入口，并复测验证。'
    ],
    output: '《入口可寻性报告》：含菜单树结构、任务卡清单、逐题首次点击率/直达率、高频误入路径及导航修订方案。',
    criteria: '核心高频任务首次点击正确率 ≥ 80%；所有主要误入诱饵均已定位并给出命名或归属调整；任务题干无关键词泄漏。',
    refs: 'NN/g《Tree Testing: Fast, Iterative Evaluation of Menu Labels and Categories》；Jeff Sauro First-Click Testing。'
  }),
  buildSkillDoc({
    slug: 'complex-form-orchestration',
    title: '复杂表单联动编排',
    stage: 'prototype',
    description: '系统推演多字段显隐、自动回填及上游改值时的保留/清空/重填策略，消除脏数据与死锁表单。',
    deliverable: '表单依赖交互图',
    tags: ['prototype', 'form', 'orchestration', 'dependencies', 'ux'],
    when: '页面包含 10 个以上字段且存在级联选择、条件显隐、草稿回填或编辑态重改上游选项的复杂业务表单时启用。',
    inputs: '表单字段清单、业务前置约束、新建/编辑/复制三种进入态的初始数据样例。',
    steps: [
      '绘制有向依赖图：标出所有“控制字段 → 受控字段”的依赖边，检查并消除环形依赖，确立清晰的从上到下阅读与填报顺序。',
      '定义四类联动语义：逐条写明上游变化触发的是显示/隐藏、只读/可编辑、选项池过滤，还是派生值自动计算。',
      '锁定上游改值脏数据处理：当用户已填下游字段后回改上游值时，逐项规定是“自动清空并提示”、“保留但标红校验”还是“弹窗确认后重置”。',
      '核对隐藏字段提交态：明确被隐藏的字段在提交时是不传、置空还是保留原值，防止编辑态误删历史数据。',
      '全进入态走查：分别用“空白新建、草稿恢复、历史单据编辑、审批驳回重提”四种场景完整走通字段状态。'
    ],
    output: '《表单依赖交互图》：含字段依赖关系表（Mermaid DAG）、上游改值处置策略矩阵及隐藏字段提交口径说明。',
    criteria: '依赖图无环；每个受控字段均写清上游改值后的保留/清空/重填策略；隐藏字段在编辑保存时不会引发静默数据丢失。',
    refs: 'Luke Wroblewski《Web Form Design》；Caroline Jarrett《Forms that Work》。'
  }),
  buildSkillDoc({
    slug: 'interaction-craft-audit',
    title: '交互细节与克制动效走查',
    stage: 'prototype',
    description: '融合 Devouring Details、Emil Kowalski 动效铁律与去 AI 味审计，打磨高质感克制微交互。',
    deliverable: '微交互与视觉减法修正清单',
    tags: ['prototype', 'craft', 'motion', 'micro-interaction', 'polish'],
    when: '原型主流程已通、准备进入评审或高保真打磨，需消除模板感/AI 味、修正突兀动效并提升操作手感时启用。',
    inputs: '可交互页面原型或关键状态切片、本端设计 Token 规范及高频操作路径列表。',
    steps: [
      '动效铁律体检：逐项核对过渡时长（高频交互 < 200ms，通用过渡 < 300ms）、严禁 `scale(0)` 弹入（改用 `0.95→1` + 透明度）、确保所有动效可随时中断且不阻塞下一次输入。',
      '频次克制分级：按使用频次裁减动画——每天触发百次的高频操作（切换、勾选、行展开）采用瞬时或极短缓动，仅在空间切换/状态反馈处保留物理暗示。',
      '隐形细节打磨（Devouring Details）：检查点击热区是否 ≥ 40px、悬停/按压态是否有明确反馈、数值变化是否使用 `tabular-nums` 防抖动、弹层关闭后焦点是否安全回落。',
      '去 AI 味视觉减法：清除无意义的渐变紫光晕、过度嵌套圆角卡片、泛滥装饰图标与空洞宣传副标题，让层级完全由字重、间距与留白驱动。',
      '输出逐条修正项：按“视觉减法 / 手感修正 / 动效收敛”归类记录改前问题与改后具体 CSS/交互参数。'
    ],
    output: '《微交互与视觉减法修正清单》：含问题位置、违背原则、改前/改后具体参数（时长、缓动、热区或删减项）。',
    criteria: '零 `scale(0)` 与 > 300ms 阻塞动画；高频路径动效全部可中断；页面无多余装饰卡片与 AI 味渐变套壳。',
    refs: 'Rauno Freiberg《Devouring Details》；Emil Kowalski《Why Custom Easing Matters & Great Animations》。'
  }),
  buildSkillDoc({
    slug: 'stripe-grade-api-async',
    title: '幂等契约与异步一致性设计',
    stage: 'engineering',
    description: '融合 Stripe API 演进规范与跨服务事件去重、Saga 补偿机制，设计抗重试且向后兼容的分布式契约。',
    deliverable: '契约兼容与故障补偿时序图',
    tags: ['engineering', 'api', 'idempotency', 'stripe', 'saga', 'async'],
    when: '设计涉及资金、库存、履约或跨服务异步编排的写接口与事件流，需保障重试安全与长期演进不破坏旧调用方时启用。',
    inputs: '领域对象模型、写接口草案、上下游调用方清单及消息队列/回调投递机制。',
    steps: [
      '规范化资源标识与只增不删契约：采用带业务语义的前缀 ID（如 `ord_`/`pay_`）防止跨实体误传；演进严格遵循只增可选字段、不删不改旧字段类型与语义。',
      '设计全链路幂等键（Idempotency-Key）：写操作强制支持客户端幂等键，服务端持久化“请求指纹 + 响应快照”，同键同参返回原响应，同键异参直接拒回 `409/422`。',
      '收口异步投递与消费去重：写库与发事件采用事务发件箱（Outbox）避免半成功；消费端基于事件 ID + 业务状态版本号实现幂等去重与乱序容忍。',
      '编排 Saga 故障补偿：针对多服务串联步骤，为每个可提交子步骤定义对应逆向补偿动作、超时阈值与人工死信兜底队列。',
      '绘制异常时序图：用时序图完整推演“网络超时客户端重试”和“下游第三步失败回滚”两条最坏路径。'
    ],
    output: '《契约兼容与故障补偿时序图》：含前缀 ID 与兼容规则、幂等键冲突策略、Outbox/去重设计及 Mermaid 异常补偿时序图。',
    criteria: '写接口均具备可验证的幂等键语义与冲突返回码；无“先改库再裸发 MQ”的双写漏洞；每个 Saga 步骤均有对应补偿或死信处理。',
    refs: 'Stripe API Design & Idempotency Principles；Chris Richardson《Microservices Patterns》(Outbox & Saga)。'
  }),
  buildSkillDoc({
    slug: 'backfill-migration-plan',
    title: '存量数据回填与对账方案',
    stage: 'engineering',
    description: '围绕分批键、水位线断点续跑、双写过渡与新旧数据对账，制定零停机可验证的存量迁移方案。',
    deliverable: '可续跑回填与对账方案',
    tags: ['engineering', 'migration', 'backfill', 'reconciliation', 'zero-downtime'],
    when: '需要新增强约束字段、拆分/合并核心业务表或切换存储引擎，且线上存量数据规模大、不可停服维护时启用。',
    inputs: '目标表结构变更脚本、存量数据量级与读写 QPS、主从复制延迟阈值及核心业务口径。',
    steps: [
      '采用四阶段 Expand-Contract 演进：先扩表/加可空列并上线双写，再执行存量回填，随后校验切读，最后在观察期满后清理旧列。',
      '确定单调分批键与水位线：选用主键自增 ID 或 `(created_at, id)` 复合游标分片，严禁大偏移 `OFFSET`；每批提交后持久化水位线，确保任意中断后可幂等续跑。',
      '配置限流与主从保护：按固定批大小（如 500–1000 行）与动态休眠控速，实时监控数据库 CPU 与从库延迟，超阈值自动降速或暂停。',
      '执行分层自动化对账：依次比对总行数、按天/状态聚合校验和、关键金额字段逐行抽样 Diff，产出差异明细表并支持定向重跑修复。',
      '预置切流与回退护栏：读流量按灰度比例切向新结构，保留旧结构只读/双写窗口，发现对账偏差立即一键切回旧读源。'
    ],
    output: '《可续跑回填与对账方案》：含四阶段演进顺序、游标水位线脚本参数、限流熔断阈值、自动化对账 SQL/指标及切回预案。',
    criteria: '回填任务重复执行结果完全幂等；支持从任意水位线断点恢复；切读前新旧对账差异率为 0 或全量差异已解释清零。',
    refs: 'Stripe Online Migrations 实践；Martin Fowler《Parallel Change / Expand-Contract Pattern》。'
  }),
  buildSkillDoc({
    slug: 'pairwise-test-compression',
    title: '风险驱动与组合测试压缩',
    stage: 'review',
    description: '结合高风险主路径保底与成对覆盖（Pairwise）组合压缩，以最小用例集捕获绝大多数交互缺陷。',
    deliverable: '标明覆盖关系的最小高风险测试集',
    tags: ['review', 'testing', 'pairwise', 'risk-based', 'qa'],
    when: '需求涉及多端、多角色、多参数组合导致笛卡尔积爆炸，测试时间有限却不能漏掉高危交互缺陷时启用。',
    inputs: '业务决策表/状态矩阵、参数取值清单、历史线上故障热点及可用测试窗口。',
    steps: [
      '划定高风险必测保底集：优先锁定资金、权限越权、并发状态切换与核心转化主路径，不经压缩直接列为 P0 必测用例。',
      '提炼正交参数与约束：将剩余多维配置（如端类型 × 账户等级 × 支付方式 × 优惠叠加）整理为参数取值表，并标出业务互斥的非法组合。',
      '生成 Pairwise 成对覆盖集：应用成对组合算法压缩用例，确保任意两个参数的合法取值对均至少共同出现 1 次，同时剔除等价冗余行。',
      '补充极值与异常注入：在最小组合集外叠加空值、边界长度、弱网重试与非法状态跃迁等专项异常用例。',
      '标注覆盖追踪矩阵：每条用例显式标明其覆盖的风险项或参数对，确保评审时删减任何一条都清楚损失了什么覆盖面。'
    ],
    output: '《标明覆盖关系的最小高风险测试集》：含 P0 风险保底集、Pairwise 压缩组合表、异常边界用例及参数对覆盖率统计。',
    criteria: '合法两两参数组合覆盖率 100%；用例总量较全组合压缩 ≥ 60%；每条用例均附精确前置数据、操作与可判定预期结果。',
    refs: 'NIST Combinatorial Testing (Pairwise / t-way)；James Bach 风险驱动测试法。'
  }),
  buildSkillDoc({
    slug: 'failure-minimization',
    title: '失败样例最小化与根因隔离',
    stage: 'review',
    description: '固定可观测失败信号，通过逐轮二分删减输入数据与操作步骤，提炼最小复现样例与回归断言。',
    deliverable: '最小复现样例与回归断言',
    tags: ['review', 'debugging', 'delta-debugging', 'repro', 'regression'],
    when: '缺陷只在复杂生产单据、冗长操作链路或偶发集成环境中触发，导致研发难以定位根因或修复后反复回归时启用。',
    inputs: '原始故障录屏/日志/请求报文、完整操作历史及受影响的环境版本信息。',
    steps: [
      '钉死确定性观察信号：将模糊现象转化为单一可机械判定的失败信号（如特定错误码、DOM 异常态、偏差字段值），排除无关警告噪音。',
      '隔离外部变量：固定账号角色、时区、特征开关与数据快照，确保在当前条件下连续执行 3 次可稳定复现。',
      '二分删减输入与步骤（Delta Debugging）：每轮尝试砍掉一半前置操作或一半请求字段，若信号仍触发则保留更小子集，否则回退并切分另一半。',
      '定位临界翻转点：找到“删掉任意剩余条件即不再复现”的最小集合，并用 1 个刚好不触发的对照样例交叉验证真正根因边界。',
      '沉淀永久回归断言：将最小输入与步骤写成脱敏后的自动化断言或最小手工复现卡，附入缺陷单与回归套件。'
    ],
    output: '《最小复现样例与回归断言》：含固定失败信号、≤ 5 步的最小复现路径、脱敏最小输入载荷、对照正常样例及回归断言。',
    criteria: '最小样例中删去任意一步或任一关键字段故障即消失；研发按文档 2 分钟内 100% 复现；回归断言已覆盖根因边界。',
    refs: 'Andreas Zeller《Why Programs Fail》(Delta Debugging 最小化算法)。'
  }),
  buildSkillDoc({
    slug: 'lrr-mixed-version-rollout',
    title: '上线准备与混合版本切换',
    stage: 'release',
    description: '融合 Google SRE LRR 检查、端/服/开关中间态推演与一线分诊树，保障零事故平滑发布。',
    deliverable: '版本切换时序表与支持分诊树',
    tags: ['release', 'sre', 'lrr', 'rollout', 'triage', 'mixed-version'],
    when: '准备发布跨客户端、后端与数据库结构的联动版本，或存在新旧版本长期并存与高客诉风险时启用。',
    inputs: '待发布组件清单、开关配置、监控告警看板、回滚预案及客服/运营一线支持通道。',
    steps: [
      '执行 LRR 准备度核查：确认黄金信号监控（延迟/错误/流量/饱和度）、容量冗余、告警值班人与一键回滚演练均已就绪。',
      '推演混合版本中间态：列出“旧端调新服、新端调旧服、开关半开/半关”三种过渡窗口，验证协议兼容与缓存键隔离无串扰。',
      '排定版本切换时序表：按“只增表结构 → 兼容后端 → 灰度开关 → 客户端放量 → 清理旧逻辑”顺序明确每步准入与熔断阈值。',
      '构建一线症状分诊树：按用户可见症状（白屏、提交报错、数据不同步）绘制 3 层排查决策树，写明首查指标、临时止血话术与升级责任人。',
      '设定观察窗与解除信号：定义每档灰度（1%→10%→50%→100%）的最短驻留时间与全量完成后的清理动作。'
    ],
    output: '《版本切换时序表与支持分诊树》：含 LRR 核查结果、混合版本兼容矩阵、分步切换与熔断时序表及一线症状分诊树。',
    criteria: '全部三种混合版本中间态均有验证结论；每步切换均带量化熔断阈值与回滚耗时上限；一线人员可凭分诊树 5 分钟内定界。',
    refs: 'Google SRE《Launch Coordination Checklist (LRR)》；混合版本向后兼容发布工程实践。'
  }),
  buildSkillDoc({
    slug: 'trustworthy-ab-postmortem',
    title: '可信实验评估与无责复盘',
    stage: 'release',
    description: '融合 Ron Kohavi 实验排雷铁律与 Google SRE 无责复盘法，产出可信实验体检或系统性根因改进。',
    deliverable: '实验可信度体检表与无责复盘清单',
    tags: ['release', 'ab-testing', 'kohavi', 'sre', 'postmortem', 'metrics'],
    when: '灰度实验出数准备拍板全量/下线，或线上发生故障/结果大幅偏离预期需要客观复盘并沉淀长期防线时启用。',
    inputs: '实验分流日志、核心与护栏指标报表、或线上事故时间线、日志证据与受影响范围。',
    steps: [
      '实验分流与 SRM 体检：先检验样本比例失配（SRM，p < 0.001 即判定数据不可信）及曝光触发口径，未通过前严禁解读任何业务提升。',
      '排雷三大统计陷阱：对照 Twyman 定律复核“好得不像真的”异常涨幅；禁止在未达预设样本量前偷看 p 值提前停表；按渠道/新老客分层排查辛普森悖论。',
      '联审核心指标与护栏：将主指标收益与延迟、报错、退单、客诉等护栏指标并列评估，写明新奇效应观察窗与最终继续/迭代/回滚裁决。',
      '开展无责复盘（若偏离或故障）：聚焦“系统为何允许错误发生”而非追责个人，按客观时间线还原检测、响应、止血与根因链条。',
      '固化高杠杆改进项：区分“短期止血”与“长期防呆（自动化校验/监控/规则）”，每条改进绑定单一负责人、截止日与可验证完成信号。'
    ],
    output: '《实验可信度体检表与无责复盘清单》：含 SRM/护栏/分层排查结论与发布裁决，或无责时间线与带验证信号的改进清单。',
    criteria: '实验结论均先过 SRM 与护栏检核且无偷看停表；复盘文本零个人指责，所有 P0/P1 改进项均具备自动化或可核验防呆信号。',
    refs: 'Ron Kohavi《Trustworthy Online Controlled Experiments》；Google SRE《Blameless Postmortem Culture》。'
  })
];

export function seedMasterSkills(db: DatabaseSync): void {
  const ts = nowIso();
  const insert = db.prepare(
    `INSERT INTO knowledge_rules
     (id, project_id, scope, category, title, content, enabled, updated_at, task_stage)
     VALUES (?, NULL, 'global', 'skill', ?, ?, 1, ?, ?)
     ON CONFLICT(id) DO NOTHING`
  );
  for (const skill of MASTER_SKILLS) {
    insert.run(skill.id, skill.title, skill.content, ts, skill.taskStage);
  }
}
