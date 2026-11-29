export const WORK_ORDER_DELIVERY_LABELS = {
  product: '产品交付', research: '研究结论', release_notes: '发布说明', acceptance_report: '验收报告'
} as const;

export type WorkOrderDeliveryKind = keyof typeof WORK_ORDER_DELIVERY_LABELS;

export const RESEARCH_DECISION_LABELS = { continue: '继续', pause: '暂缓', stop: '停止' } as const;

export interface WorkOrderDeliveryReport {
  content: string;
  evidence: string;
  counterEvidence?: string;
  reopenCondition?: string;
  decision?: keyof typeof RESEARCH_DECISION_LABELS;
}

export function reportEvidenceFields(kind: WorkOrderDeliveryKind, report?: Partial<WorkOrderDeliveryReport> | null) {
  const labels = { content: '报告正文', evidence: '证据来源', counterEvidence: '反例或局限', decision: '建议决定', reopenCondition: '重开条件' };
  const fields: Array<keyof WorkOrderDeliveryReport> = kind === 'product' ? [] : ['content', 'evidence'];
  if (kind === 'research') {
    fields.push('counterEvidence', 'decision');
    if (report?.decision === 'pause') fields.push('reopenCondition');
  }
  return fields.filter(key => report?.[key]?.trim()).map(key => ({ key, id: 'report.' + key, label: labels[key] }));
}

export function proposeWorkOrderDelivery(goal: string, workflowType = ''): WorkOrderDeliveryKind {
  if (['quick_fix', 'quickfix', 'hotfix', 'project_tidy', 'project-tidy', 'tidy'].includes(workflowType)) return 'product';
  if (workflowType === 'research') return 'research';
  const objective = goal.split(/\r?\n[ \t]*【/u, 1)[0] ?? '';
  if (/(?:编写|整理|输出|起草|撰写)(?:本次|本版|一份|本次版本的|本版本的)?(?:发布说明|发版说明)/u.test(objective)) return 'release_notes';
  if (/(?:出具|编写|整理|输出|撰写)(?:本次|本版|一份)?(?:验收报告|验收结论)/u.test(objective)) return 'acceptance_report';
  // The name of a feature can itself be “发布说明” or “用户调研”.
  if (/(?:制作|设计|开发|实现|改版|重构|修复)[^。！？；\n]{0,32}(?:页面|原型|工作台|系统|功能|界面)/u.test(objective)) return 'product';
  if (/发布说明|发版说明|release notes/i.test(objective)) return 'release_notes';
  if (/验收报告|验收结论|acceptance report/i.test(objective)) return 'acceptance_report';
  if (/(?:查清|调查|弄清|了解|验证|找出).{0,40}(?:为什么|为何|原因|是否)|用户研究|用户调研|访谈|调研|研究结论|探索假设|机会评估|研究.{0,20}(用户|可行性|需求|原因|是否)|research/i.test(objective)) return 'research';
  return 'product';
}

export function deliveryRuleScene(kind: WorkOrderDeliveryKind) {
  return ({ research: 'discovery', release_notes: 'release', acceptance_report: 'review', product: null } as const)[kind];
}

export interface ResearchRequirementSource {
  workOrderId: string;
  workOrderAvailable: boolean;
  receiptId: string;
  title: string;
  report: WorkOrderDeliveryReport;
  decidedAt: string;
}

export interface ResearchRequirementDecision {
  receiptId: string | null;
  target: { id: string; code: string; title: string } | null;
  linked: boolean;
  canCreate: boolean;
  choices: { id: string; code: string; title: string }[];
}
