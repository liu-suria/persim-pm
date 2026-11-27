import type {
  IdeaBlueprint,
  PrdGradeCheck,
  PrdGradeResult,
  PrdPendingDecision
} from './types.js';

export const QA_BOUNDARY_CHECKLIST = [
  '正常流程：有效输入完成预期操作', '空数据：显示空态与下一步', '加载：展示进度并防止重复提交',
  '输入校验：拒绝无效格式并指向具体字段', '权限不足：拒绝操作且不展示受限数据',
  '服务错误：说明原因并提供恢复动作', '并发与重试：重复请求只产生一次业务结果',
  '数值边界：按约定单位、精度和上下限计算', '跨端状态：各端展示与当前业务状态一致'
].join('；');

export function synthesizeIdeaBlueprint(rawIdea: string, answers: Record<string, string>): IdeaBlueprint {
  const title = rawIdea.trim().slice(0, 60) || '未命名产品想法';
  const targetUser = answers.target_user?.trim() || '待明确目标用户';
  const corePain = answers.core_pain?.trim() || '待明确核心痛点';
  const coreFlowRaw = answers.core_flow?.trim() || '待明确主流程';
  const nonGoalRaw = answers.non_goal?.trim() || '待明确首期范围';
  const successMetric = answers.success_metric?.trim() || '待明确衡量指标';

  const coreFlow = coreFlowRaw
    .split(/[→\n;；]+/)
    .map((s) => s.replace(/^\d+[.、\s]+/, '').trim())
    .filter(Boolean);
  const nonGoals = nonGoalRaw
    .split(/[,，、\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const targetUsers = targetUser
    .split(/[,，、\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const successMetrics = [successMetric];
  const jtbd = `当 ${targetUsers.join(' / ')} 面临「${corePain}」时，希望通过「${title}」快速完成核心闭环，从而达成「${successMetric}」。`;

  const generatedPrdMarkdown = `# ${title}

## 1. 背景与目标（JTBD）
- **核心任务（JTBD）**：${jtbd}
- **目标用户**：${targetUsers.join('、')}
- **衡量指标**：${successMetrics.join('；')}

## 2. 核心业务流程
${coreFlow.map((step, i) => `${i + 1}. **${step}**`).join('\n')}

## 3. 角色与权限矩阵
- 待补充：各角色可以查看、执行和审批哪些操作，数据范围如何限定？

## 4. 关键状态与异常边界
- 待补充：在此流程中，空态和加载态分别展示什么？
- 待补充：报错后由谁重试，重试失败如何处理？
- 待补充：并发、防重与边界值的判断规则是什么？

## 5. 共享字段与口径约定
- 待补充本需求涉及的核心字段名称、类型、单位与脱敏口径（例如金额统一以「分」存储、编号固定长度）。

## 6. 不在范围（首期不做）
${nonGoals.map((item) => `- ${item}`).join('\n')}

## 7. 验收标准
- 待补充：选取核心场景，写明初始条件、执行动作与可观察的通过标准。
`;

  return {
    title,
    summary: jtbd,
    jtbd,
    targetUsers,
    coreFlow,
    nonGoals,
    successMetrics,
    generatedPrdMarkdown
  };
}

/** Extract open decisions separately from affirmative prose used for the nine checks. */
function reviewBusinessDecisions(markdown: string) {
  const pending: PrdPendingDecision[] = [];
  const evidence: string[] = [];
  const statements: string[] = [];
  const visible: string[] = [];
  const headings: string[] = [];
  const seen = new Set<string>();
  const add = (question: string, line?: number) => {
    if (!seen.has(question)) {
      pending.push({ question, line });
      seen.add(question);
    }
  };
  let fence = '';
  let decisionLevel = 0;
  for (const [i, raw] of markdown.split(/\r?\n/).entries()) {
    const trimmed = raw.trim();
    const delimiter = trimmed.match(/^(`{3,}|~{3,})/)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = '';
      continue;
    }
    if (fence || !trimmed) continue;
    visible.push(trimmed);
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      headings.length = heading[1].length - 1;
      headings.push(heading[2]);
      if (heading[1].length <= decisionLevel) decisionLevel = 0;
      if (/待决事项|待确认(事项|问题)|开放问题|open questions/i.test(heading[2]))
        decisionLevel = heading[1].length;
      continue;
    }
    const line = trimmed
      .replace(/^[\s>*#|+-]+|^\d+[.)、]\s*|\s*\|$/g, '')
      .replace(/\*\*|`/g, '')
      .trim();
    if (!line || /^[:|\s-]+$/.test(line)) continue;
    // Treat explicit placeholders as unresolved. Labels like「待确认报价」are workflow states.
    const placeholder =
      /^(?:待补充|待明确|待讨论)|\b(?:TODO|TBD)\b|(?:[：:|]\s*|^)(?:待确认|待定)(?:[：:。；;]|$)|(?:待确认|待定|未确定)[。；;]?$/i.test(
        line
      );
    const wizardGap = line.match(/待明确(?:目标用户|核心痛点|主流程|首期范围|衡量指标)/g);
    if (wizardGap) {
      for (const gap of wizardGap) add(gap, i + 1);
    } else if (placeholder || (decisionLevel && !/^(?:无|暂无|已确认|已解决)[。.]?$/.test(line))) {
      add(line, i + 1);
    } else if (!decisionLevel) {
      for (const clause of line.split(/(?<=[。；;！？!?])/u).map(s => s.trim()).filter(Boolean)) {
        if (/[？?]$|^(?:是否|如何|谁来|何时|怎样|能否)|(?:如何|能否|是什么|有哪些|由谁).*[。.]?$/.test(clause)) {
          add(clause, i + 1);
        } else {
          evidence.push(headings.filter(Boolean).join(' ') + '\n' + clause);
          statements.push(clause);
        }
      }
    }
  }

  const coupon = /优惠券|代金券|用券|退券|返券/;
  const topic = visible.some((line) => coupon.test(line) && /退款/.test(line));
  if (topic) {
    const policy = statements.filter(
      (line) =>
        /(?:退款|退单|撤销).{0,55}(?:退回|退还|返还|退券|返券|恢复可用|作废|[维保]持已核销|不退)|(?:优惠券|代金券|原券).{0,25}(?:退回|退还|返还|恢复可用|作废|[维保]持已核销|不退)/.test(
          line
        ) && !/(?:失败|超时|异常)/.test(line)
    );
    if (!policy.length) add('退款后优惠券退回、作废，还是继续保持已核销？');
    const neverReturns =
      policy.length > 0 &&
      policy.every((line) =>
        /(?:不再|不予|不|无需)(?:自动)?(?:退还|退回|返还|返券|退券)|不退券|[维保]持已核销|作废/.test(line)
      );
    if (!neverReturns) {
      const trigger = statements.some(
        (line) =>
          (coupon.test(line) || /退款/.test(line)) &&
          /(?:系统|服务|客服|运营|管理员|用户|商户|财务|定时任务|回调).{0,45}(?:触发|执行|退还|退回|退券|返还|返券)|(?:退券|返券).{0,20}由.{1,20}(?:执行|触发|处理)/.test(
            line
          )
      );
      if (!trigger) add('谁在什么退款状态下触发退券？');
      const recovery = statements.some(
        (line) =>
          /(?:退券|返券|退回|退还|返还|退款|优惠券).{0,22}(?:失败|超时|异常)/.test(line) &&
          /重试|人工|补偿|回滚|告警|通知|记录/.test(line)
      );
      if (!recovery) add('退券失败或超时后，如何恢复并记录结果？');
    }
  }
  return { pending, evidence: evidence.join('\n'), visible: visible.join('\n') };
}

/**
 * CPO 级 PRD 自动质检（对应资深 PM 能力沉淀）：
 * 检验 PRD 是否覆盖目标、角色权限、核心流程、不在范围、字段口径以及 9 态异常边界。
 */
export function gradePrdMarkdown(markdown: string): PrdGradeResult {
  const text = String(markdown || '').trim();
  const decisions = reviewBusinessDecisions(text);
  const evaluate = (body: string): PrdGradeCheck[] => {
    const has = (re: RegExp) => re.test(body);
    return [
      {
        id: 'goal',
        category: 'core',
        label: '明确背景、目标与衡量指标',
        passed: has(/目标|背景|JTBD|指标|价值/i) && body.length >= 120,
        suggestion: '补充「背景与目标」章节，说明服务对象、解决的痛点以及上线后的衡量指标。'
      },
      {
        id: 'flow',
        category: 'core',
        label: '清晰的主流程与步骤拆解',
        passed: has(/流程|步骤|场景|1\./),
        suggestion: '用有序步骤拆解用户的核心操作主路径，避免研发靠猜。'
      },
      {
        id: 'non_goal',
        category: 'core',
        label: '明确「不在范围 / 不做清单」',
        passed: has(/不在范围|不做|非目标|首期不/),
        suggestion: '显式写出首期「不做」的内容，防止开发与评审阶段需求蔓延。'
      },
      {
        id: 'roles',
        category: 'data_boundary',
        label: '角色与权限边界说明',
        passed: has(/角色|权限|管理员|越权|登录/),
        suggestion: '明确哪些角色可读、可写、可审批，以及无权限时的提示方式。'
      },
      {
        id: 'empty_loading',
        category: 'nine_states',
        label: '覆盖空态与加载态',
        passed: has(/空态|空状态|无数据|空白/) && has(/加载|骨架|loading|禁用/i),
        suggestion: '补充列表无数据时的空态引导，以及接口加载/提交防重态。'
      },
      {
        id: 'error_retry',
        category: 'nine_states',
        label: '覆盖报错、失败与重试恢复路径',
        passed: has(/报错|异常|失败|错误|超时/) && has(/重试|恢复|补偿|回退|重填|重新/),
        suggestion: '说明网络超时、校验失败或服务端报错时的提示文案与恢复动作。'
      },
      {
        id: 'concurrency_edge',
        category: 'nine_states',
        label: '覆盖并发冲突、幂等与极值边界',
        passed: has(/并发|幂等|防重|边界|超长|负数|极值/),
        suggestion: '补充重复点击、多人同时修改冲突以及输入长度/数值边界校验。'
      },
      {
        id: 'fields',
        category: 'data_boundary',
        label: '共享字段与数据口径定义',
        passed: has(/字段|口径|单位|脱敏|枚举|数据结构/),
        suggestion: '列出关键业务字段（如金额单位、订单号格式、状态枚举），确保前后端口径一致。'
      },
      {
        id: 'acceptance',
        category: 'delivery',
        label: '可执行的验收标准',
        passed: has(/验收|测试|通过标准|\bAC\b/i),
        suggestion: '写出可逐条勾选的验收标准，方便测试与研发对齐交付底线。'
      }
    ];
  };
  const structure = evaluate(decisions.visible);
  const structureScore = Math.round(
    (100 * structure.filter((check) => check.passed).length) / structure.length
  );
  const checks = evaluate(decisions.evidence);
  const passedCount = checks.filter((c) => c.passed).length;
  const evidenceScore = Math.round((100 * passedCount) / (checks.length + decisions.pending.length));
  const score = decisions.pending.length ? Math.min(84, evidenceScore) : evidenceScore;
  const level = score >= 85 ? 'excellent' : score >= 60 ? 'good' : 'needs_work';
  return {
    score,
    level,
    passedCount,
    totalCount: checks.length,
    checks,
    structureScore,
    pendingDecisions: decisions.pending
  };
}
