import type { DatabaseSync } from 'node:sqlite';
import type {
  AskFirstPolicyConfig,
  BuiltinRiskFlagKey,
  ModelPersonaDialect,
  ModelPersonaRecommendation,
  RiskFlagKey
} from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';

export const ASK_FIRST_SPEC_KIND = 'ask_first_policy';
export const ASK_FIRST_SPEC_KEY = 'default';

export const DEFAULT_ASK_FIRST_POLICY: AskFirstPolicyConfig = {
  mustAskItems: [
    '删除已有业务页面、清空数据或废弃已确认里程碑',
    '修改核心业务方向、收费/分润计费口径或角色权限边界',
    '主视觉整体换风格或新建终端首屏定调（须先出 2~3 版风格小样供挑选）',
    '对外发送真实通知、Webhook 推送或修改项目预览站域名与密钥'
  ],
  autoProceedItems: [
    '调字号、间距、对齐、配色微调及响应式错位修复',
    '补齐常规空状态、加载态、报错重试提示与表单基础校验',
    '核对上下游关联页、跨端对称页与公共字段；范围外变更另行授权',
    '修复死链、闭合 Markdown 代码块与消除 Auto-Lint 告警（做完直接提交，禁止中途停下问“要不要继续”）'
  ],
  reportingRules: [
    '先说结论：用户或业务人员在界面上能看到什么变化（控制在 3 句话内）',
    '屏蔽黑话：严禁在交付说明里堆砌文件名、函数名、SQL 或终端排查命令',
    '一次问清：确需负责人拍板时，必须列出选项 A/B 的业务后果并给出明确推荐项'
  ]
};

export interface RiskFlagMetaEntry {
  label: string;
  badge: string;
  deepChecks: string[];
  preferredPersona?: 'claude' | 'codex' | 'gemini' | null;
}

/** Risk flag key → display + deep-audit meta. Project dictionaries produce the same shape. */
export type RiskFlagMetaMap = Record<string, RiskFlagMetaEntry>;

/** Built-in defaults (seed for the project `riskFlags` dictionary). */
export const RISK_FLAG_META: Record<BuiltinRiskFlagKey, RiskFlagMetaEntry> = {
  financial: {
    label: '资损与计费计算',
    badge: '💰 资损计费',
    deepChecks: [
      '金额单位（元/分）、小数位精度与舍入规则（四舍五入 vs 只舍不入）必须显式写死并举例验算',
      '优惠叠加、退款逆向退回、并发重复提交幂等令牌（Idempotency）必须逐一覆盖',
      '账单明细汇总公式必须保证「分项之和 === 总额」，严禁前端浮点直算'
    ]
  },
  auth_permission: {
    label: '权限与数据隔离',
    badge: '🔐 权限隔离',
    deepChecks: [
      '明确各角色及租户/门店/个人的数据可见范围，接口层必须校验归属权防止越权直连（IDOR）',
      '无权限操作态（隐藏按钮 vs 置灰提示原因）与登录态失效跳回逻辑必须完整定义'
    ]
  },
  external_notify: {
    label: '对外通知与触达',
    badge: '📢 对外触达',
    deepChecks: [
      '明确短信/企微/订阅消息的触发时机、接收人范围、免打扰时段与同事件防骚扰频控',
      '群发或全量推送动作必须具备二次确认弹窗（含预计触达人数预览）与撤回/熔断机制'
    ]
  },
  destructive_state: {
    label: '不可逆状态/数据变更',
    badge: '⚠️ 不可逆变更',
    deepChecks: [
      '删除、作废、解绑、批量状态扭转必须说明前置拦截条件（如存在未完结订单禁止注销）',
      '必须提供高危二次确认文案及审计操作留痕说明'
    ]
  }
};

const RISK_FLAG_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Parses stored / submitted risk flags. With `allowed`, keeps only those keys (write path:
 * the project's enabled dictionary keys); without, keeps any well-formed key (read path).
 */
export function parseRiskFlagsJson(raw?: string | null, allowed?: Iterable<string>): RiskFlagKey[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const valid = allowed ? new Set<string>(allowed) : null;
    return Array.from(
      new Set(
        arr
          .map(x => String(x ?? '').trim())
          .filter(x => RISK_FLAG_KEY_RE.test(x) && (!valid || valid.has(x)))
      )
    ) as RiskFlagKey[];
  } catch {
    return [];
  }
}

export function loadAskFirstPolicy(db: DatabaseSync, projectId: string): AskFirstPolicyConfig {
  try {
    const row = db
      .prepare(
        `SELECT value_json FROM project_standard_overrides WHERE project_id = ? AND kind = ? AND key = ?`
      )
      .get(projectId, ASK_FIRST_SPEC_KIND, ASK_FIRST_SPEC_KEY) as { value_json: string } | undefined;
    if (!row?.value_json) return DEFAULT_ASK_FIRST_POLICY;
    const parsed = JSON.parse(row.value_json) as Partial<AskFirstPolicyConfig>;
    return {
      mustAskItems:
        Array.isArray(parsed.mustAskItems)
          ? parsed.mustAskItems.map(String)
          : DEFAULT_ASK_FIRST_POLICY.mustAskItems,
      autoProceedItems:
        Array.isArray(parsed.autoProceedItems)
          ? parsed.autoProceedItems.map(String)
          : DEFAULT_ASK_FIRST_POLICY.autoProceedItems,
      reportingRules:
        Array.isArray(parsed.reportingRules)
          ? parsed.reportingRules.map(String)
          : DEFAULT_ASK_FIRST_POLICY.reportingRules
    };
  } catch {
    return DEFAULT_ASK_FIRST_POLICY;
  }
}

export function saveAskFirstPolicy(
  db: DatabaseSync,
  projectId: string,
  input: Partial<AskFirstPolicyConfig>
): AskFirstPolicyConfig {
  const current = loadAskFirstPolicy(db, projectId);
  const next: AskFirstPolicyConfig = {
    mustAskItems: Array.isArray(input.mustAskItems)
      ? input.mustAskItems.map(s => String(s).trim()).filter(Boolean)
      : current.mustAskItems,
    autoProceedItems: Array.isArray(input.autoProceedItems)
      ? input.autoProceedItems.map(s => String(s).trim()).filter(Boolean)
      : current.autoProceedItems,
    reportingRules: Array.isArray(input.reportingRules)
      ? input.reportingRules.map(s => String(s).trim()).filter(Boolean)
      : current.reportingRules
  };
  const ts = nowIso();
  db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'workflow_ai', ?, ?, '项目先问清单与汇报护栏', ?, ?)
     ON CONFLICT(project_id, kind, key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(createId('spc'), projectId, ASK_FIRST_SPEC_KIND, ASK_FIRST_SPEC_KEY, JSON.stringify(next), ts);
  return next;
}

export function recommendModelPersona(input: {
  workflowType?: string | null;
  phase?: string | null;
  title?: string | null;
  goal?: string | null;
  riskFlags?: RiskFlagKey[];
  pageCount?: number;
  styleProbeMode?: boolean;
  /** Project risk-flag dictionary; a ticked flag with `preferredPersona` decides the route. */
  riskMeta?: RiskFlagMetaMap;
}): ModelPersonaRecommendation {
  const wf = String(input.workflowType ?? 'product').toLowerCase();
  const text = `${input.title ?? ''} ${input.goal ?? ''}`.toLowerCase();
  const riskFlags = input.riskFlags ?? [];

  const routedFlag = input.riskMeta
    ? riskFlags.find(f => input.riskMeta?.[f]?.preferredPersona)
    : undefined;
  const routedPersona = routedFlag ? input.riskMeta?.[routedFlag]?.preferredPersona : null;
  if (routedPersona) {
    const label = input.riskMeta?.[routedFlag!]?.label ?? routedFlag;
    return {
      recommendedPersona: routedPersona,
      personaLabel: routedPersona === 'codex' ? 'GPT / Codex 严谨铁军档' : routedPersona === 'gemini' ? 'Gemini 军师顾问档' : 'Claude 审美与统筹主控档',
      reason: `已勾选高风险标签「${label}」，项目字典指定由该档位承接。`,
      delegationAdvice: 'delegate_specialist',
      delegationTip: '按项目字典的派活约定执行；如需调整，请到项目配置 → 字典 → 高风险标签修改。'
    };
  }

  if (wf === 'quick_fix') {
    return {
      recommendedPersona: 'claude',
      personaLabel: 'Claude 主控顺手修',
      reason: '单点修补或快速联调调整，无需跨模型拆单对齐上下文。',
      delegationAdvice: 'inline_self',
      delegationTip: '轻量改动：派活沟通成本高于改动本身，建议当前主控 Agent 5 分钟内直接闭环。'
    };
  }

  if (/(文案|润色|提示语|空状态|脑暴|调研|创意|发散)/.test(text) || wf === 'research') {
    return {
      recommendedPersona: 'gemini',
      personaLabel: 'Gemini 军师顾问档',
      reason: '涉及发散构思、用户体验盲区排查或界面微文案“去说明书味”润色。',
      delegationAdvice: input.phase === 'discovery' ? 'dual_blind_first' : 'delegate_specialist',
      delegationTip: '建议将原始诉求与客观背景发给 Gemini 独立出点子或润色文案，再由主控核实落库。'
    };
  }


  if (
    (!input.riskMeta && (riskFlags.includes('financial') || riskFlags.includes('auth_permission'))) ||
    /(计费|分账|对账|算法|契约|openapi|状态机|权限矩阵|性能|核对|审查)/.test(text)
  ) {
    return {
      recommendedPersona: 'codex',
      personaLabel: 'GPT / Codex 严谨铁军档',
      reason: '涉及高敏资损计费、严密状态机或接口契约边界，需要极高严谨度与零遗漏核查。',
      delegationAdvice: 'delegate_specialist',
      delegationTip: '建议定死输入输出契约与验收标准后交由 GPT/Codex 深审或实现核心规则。'
    };
  }

  if (input.phase === 'discovery' && (input.pageCount ?? 0) >= 4) {
    return {
      recommendedPersona: 'claude',
      personaLabel: 'Claude 审美与统筹主控档',
      reason: '多页面产品规划与高保真原型构建，适合 Claude 统筹拆解并把控视觉质感。',
      delegationAdvice: 'dual_blind_first',
      delegationTip: '大需求建议先拆分核心页面与状态边界，确认后再动工。'
    };
  }

  return {
    recommendedPersona: 'claude',
    personaLabel: 'Claude 审美与统筹主控档',
    reason: input.styleProbeMode
      ? '已开启 2~3 版主视觉风格探针模式，适合审美上限最高的模型先出小样。'
      : '适合统筹已确认的交付清单，核对各项成果的一致性。',
    delegationAdvice: 'inline_self',
    delegationTip: '按本单约定完成交付，仅在涉及界面文案时安排审校。'
  };
}

export function buildRiskTierMarkdown(
  riskFlags: RiskFlagKey[],
  reworkCount = 0,
  meta: RiskFlagMetaMap = RISK_FLAG_META
): string {
  const lines: string[] = [];
  if (riskFlags.length === 0) {
    lines.push(
      '### 审查与风控档位：⚡ 常规敏捷档（防过度挑刺）',
      '- **阻断红线**：仅「核心流程走不通、数据丢失、权限越界、跳转死链、Auto-Lint Error」算阻断项。',
      '- **非阻断建议**：极端凑巧才触发的边缘假设或主观微瑕记入交付备注即可，严禁反复自我打回空转。'
    );
  } else {
    const badges = riskFlags.map(k => meta[k]?.badge ?? k).join(' · ');
    lines.push(
      `### 审查与风控档位：🛡️ 高敏深审档（${badges}）`,
      '本工单触及高风险业务域，必须在 PRD 与原型说明中逐条落实以下强校验：'
    );
    for (const flag of riskFlags) {
      const entry = meta[flag];
      if (!entry) continue;
      for (const chk of entry.deepChecks) {
        lines.push(`- **[${entry.label}]** ${chk}`);
      }
    }
  }

  if (reworkCount >= 2) {
    lines.push(
      '',
      `> ⚡ **2 轮返工熔断提醒（当前已返工 ${reworkCount} 轮）**：严禁在次要细节上继续拉锯。请严格只修负责人明确指出的阻断问题，其余分歧直接写入交付单 \`pendingDecisions\` 交由负责人一键拍板。`
    );
  }
  return lines.join('\n');
}

export function buildDialectExecutionHeader(options: {
  dialect: ModelPersonaDialect;
  recommended: ModelPersonaRecommendation;
  policy: AskFirstPolicyConfig;
  riskFlags: RiskFlagKey[];
  reworkCount?: number;
  styleProbeMode?: boolean;
  selectedStyleEntry?: string;
  riskMeta?: RiskFlagMetaMap;
}): string {
  const effective =
    options.dialect === 'auto' ? options.recommended.recommendedPersona : options.dialect;

  const personaIntro =
    effective === 'codex'
      ? [
          '## 模型协同方言：GPT / Codex 高密度契约模式',
          '- **执行铁律**：跳过一切寒暄与铺垫，严格按下方契约、字段字典、状态机与连带清单逐项核实执行。',
          '- **防盲从要求**：若发现指令前提与代码/数据库真实状态冲突，立即指出事实矛盾，禁止顺着错误前提硬写。',
          '- **人话交付**：调用 `submit_work_order` 时必须填写纯人话 `visibleChanges`（3 句话讲清用户可见变化，禁止贴代码路径与命令）。'
        ]
      : effective === 'gemini'
        ? [
            '## 模型协同方言：Gemini 方案军师与人话文案模式',
            '- **核心职责**：发挥用户同理心与产品创意，重点挖掘漏想的交互场景，并将生硬的“说明书式废话”改写为克制、自然的界面微文案。',
            '- **防幻觉护栏（硬性红线）**：凡未在项目上下文/字段字典中亲眼核实的字段、接口或历史数据，**在待拍板清单显式标注【推测待核实】，交付正文只写已核实事实**，严禁自信脑补不存在的系统能力或向用户乱许诺。'
          ]
        : [
            '## 模型协同方言：Claude 端到端主控与高审美模式',
            '- **核心职责**：按工单泳道及文档模式完成已确认的交付清单；界面文案力求克制说人话，切忌堆砌灰色解释性长句。',
            '- **防漏改铁律（头号纪律）**：动手前先看《防漏改连带核查清单》，核对上下游页面、跨端候选及异常态，仅修改本次授权范围内对象；**未亲眼核对保存结果与 `lint.passed === true` 前，严禁声称已完成**。'
          ];

  const probeLines = options.styleProbeMode
    ? options.selectedStyleEntry
      ? [
          '',
          `### 🎨 主视觉风格已锁定：\`${options.selectedStyleEntry}\``,
          '- 负责人已拍板选定该视觉探针方向，请严格沿用该方案的版式、色板与组件密度铺开全部剩余页面。'
        ]
      : [
          '',
          '### 🎨 当前处于「2~3 版主视觉小样探针阶段」',
          '- **先小样后全量**：在铺开全套页面前，请先针对核心首屏产出 2~3 个差异化视觉方向子屏（如 `style-a.html`、`style-b.html`、`style-c.html`）并提交负责人挑选，避免风格不符导致整批返工。'
        ]
    : [];

  const policyLines = [
    '',
    '### 🧭 负责人注意力护盾（先问清单 vs 直接执行）',
    `- **必须先问（附选项与推荐）**：${options.policy.mustAskItems.join('；')}。`,
    `- **直接闭环（禁问“要不要继续”）**：${options.policy.autoProceedItems.join('；')}。`,
    `- **汇报纪律**：${options.policy.reportingRules.join('；')}。`
  ];

  return [
    ...personaIntro,
    ...probeLines,
    ...policyLines,
    '',
    buildRiskTierMarkdown(options.riskFlags, options.reworkCount ?? 0, options.riskMeta)
  ].join('\n');
}

export function exportProjectDialectRulebook(
  db: DatabaseSync,
  projectId: string,
  dialect: 'claude' | 'codex' | 'gemini'
): { filename: string; dialect: 'claude' | 'codex' | 'gemini'; content: string; activeRuleCount: number; guardSlimmedCount: number } {
  const project = db
    .prepare('SELECT id, slug, name, summary FROM projects WHERE id = ? OR slug = ?')
    .get(projectId, projectId) as
    | { id: string; slug: string; name: string; summary: string }
    | undefined;
  const pid = project?.id ?? projectId;
  const policy = loadAskFirstPolicy(db, pid);

  const rules = db
    .prepare(
      `SELECT r.id, r.title, r.content, r.category, r.enforced_by_guard_id,
              g.code AS guard_code, g.title AS guard_title, g.target_type, g.endpoint_kind, g.severity, g.baseline_exempt_json
       FROM knowledge_rules r
       -- Same rule as work-order briefs: only a guard that runs for this project enforces the rule here.
       LEFT JOIN custom_lint_guards g ON g.id = r.enforced_by_guard_id AND g.enabled = 1
         AND (g.scope = 'global' OR g.project_id = ?)
       WHERE r.enabled = 1 AND (r.scope = 'global' OR r.project_id = ?)
       ORDER BY r.scope ASC, r.updated_at DESC`
    )
    .all(pid, pid) as Array<{
    id: string;
    title: string;
    content: string;
    category: string;
    enforced_by_guard_id: string | null;
    guard_code: string | null;
    guard_title: string | null; target_type: string; endpoint_kind: string; severity: string; baseline_exempt_json: string;
  }>;

  const guards = db
    .prepare(
      `SELECT code, title, target_type, endpoint_kind, severity, fix_hint
       FROM custom_lint_guards
       WHERE enabled = 1 AND (scope = 'global' OR project_id = ?)
       ORDER BY created_at ASC`
    )
    .all(pid) as Array<{
    code: string;
    title: string;
    target_type: string;
    severity: string;
    fix_hint: string; endpoint_kind: string;
  }>;

  const filename =
    dialect === 'claude' ? 'CLAUDE.md' : dialect === 'codex' ? 'AGENTS.md' : 'GEMINI.md';

  const slimmedRules = rules.filter(r => r.guard_code && r.severity === 'error' && r.endpoint_kind === 'all' && r.baseline_exempt_json === '[]');
  const textRules = rules.filter(r => !slimmedRules.includes(r));

  const headerTitle =
    dialect === 'claude'
      ? `# ${project?.name ?? '项目'} · Claude 主控协同规则 (CLAUDE.md)`
      : dialect === 'codex'
        ? `# ${project?.name ?? '项目'} · Codex 严谨执行契约 (AGENTS.md)`
        : `# ${project?.name ?? '项目'} · Gemini 方案与文案顾问规则 (GEMINI.md)`;

  const dialectCore =
    dialect === 'claude'
      ? [
          '## 角色与沟通',
          '- 负责人定目标与业务取舍，你负责想全、做全、核实闭环。汇报用简短中文，先说做成了什么、界面有什么变化，不堆砌文件名和命令。',
          '- 改全与防漏：改任何页面或字段前，先核对上下游跳转页、跨端对称页、多子屏与异常态；未看到保存结果与 Lint 全绿前，不说“已完成”。',
          '- 界面文案保持地道克制，不写说明书式的解释性长句；重要界面完成后可调用微文案润色核对。'
        ]
      : dialect === 'codex'
        ? [
            '## 执行契约与边界',
            '- 严格依据输入输出契约、字段字典（Field Registry）与状态机实现，禁止擅自发散需求或更改未授权的视觉结构。',
            '- 遇到指令与真实代码/数据矛盾时直接报告事实证据，禁止顺从错误假设执行。',
            '- 审查分两级：仅资损算错、丢数据、越权、死链与契约破坏算阻断项（Blocker），其余归为非阻断建议。交付摘要限 3 句直白中文。'
          ]
        : [
            '## 顾问职责与防幻觉纪律',
            '- 独立方案对撞时，只基于负责人的原始诉求与客观项目背景发散盲区，找出主视角未考虑到的用户场景与交互断层。',
            '- 微文案润色时，删除一切“AI 说明书味”废话，让按钮、空状态、报错提示贴合真实中文直觉。',
            '- 严禁脑补：凡未在项目字典或页面列表中核实的能力，仅在内部待拍板清单标注【推测待核实】，不得当作既定事实写出。'
          ];

  const lines: string[] = [
    headerTitle,
    ...(dialect === 'codex' ? ['将本文件内容合并到项目现有的 AGENTS.md，保留其中已有的团队指令。'] : []),
    '',
    project?.summary ? `> 项目背景：${project.summary}` : '',
    '',
    ...dialectCore,
    '',
    '## 先问清单与自主边界',
    `- **必须先请示**：${policy.mustAskItems.join('；')}。`,
    `- **汇报规则**：${policy.reportingRules.join('；')}。`,
    `- **直接执行到底**：${policy.autoProceedItems.join('；')}。`,
    '',
    `## 核心执行规则（精炼正文 ${textRules.length} 条）`
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

  for (const r of textRules) {
    lines.push(`### ${r.title}`, r.content.trim(), '');
  }

  if (guards.length > 0 || slimmedRules.length > 0) {
    lines.push(
      '## 保存时运行的 Auto-Lint 守卫',
      '> 下列规则已转化为保存草稿时自动执行的机械检查，请按目标类型、适用端与严重级别检查回执：'
    );
    for (const g of guards) {
      lines.push(`- \`[${g.code}]\` (${g.target_type} / ${g.endpoint_kind} / ${g.severity}) ${g.title} —— 改法：${g.fix_hint}`);
    }
    for (const sr of slimmedRules) {
      lines.push(`- 已瘦身归档文字规则「${sr.title}」→ 由机械守卫 \`[${sr.guard_code}]\` 检查 ${sr.target_type}。全文用 get_project_specs(projectId, ruleId="${sr.id}") 读取`);
    }
  }

  return {
    filename,
    dialect,
    content: lines.join('\n').trim() + '\n',
    activeRuleCount: textRules.length,
    guardSlimmedCount: slimmedRules.length
  };
}
