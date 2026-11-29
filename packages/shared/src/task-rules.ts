export const TASK_RULE_SCENES = {
  discovery: '机会与验证', prd: '需求定义', prototype: '原型设计', engineering: '研发协作',
  review: '测试验收', release: '发布交付', learn: '度量与复盘',
} as const;
export type TaskRuleScene = keyof typeof TASK_RULE_SCENES;

export function isTaskRuleScene(value: unknown): value is TaskRuleScene {
  return typeof value === 'string' && Object.hasOwn(TASK_RULE_SCENES, value);
}

const workflowStages: Record<string, TaskRuleScene> = {
  research: 'discovery', frontend: 'engineering', backend: 'engineering', qa: 'review',
  delivery: 'release', quick_fix: 'prototype', quickfix: 'prototype', hotfix: 'prototype', rework: 'prototype',
};
const taskStages: Record<string, TaskRuleScene> = {
  requirements: 'prd', business: 'prd', prd: 'prd', prototype: 'prototype',
  verify: 'review', apply_fix: 'prototype', self_check: 'review',
  tidy_audit: 'discovery', tidy_calibrate: 'engineering', tidy_report: 'review',
};

const goalStages: Array<[RegExp, TaskRuleScene]> = [
  [/复盘|留存分析|效果评估|漏斗分析|实验结果|上线效果|postmortem|cohort analysis|retrospective|experiment results/i, 'learn'],
  [/发布说明|灰度方案|发版公告|迁移指南|上线清单|发布计划|回滚预案|版本公告|release notes|changelog|rollout plan/i, 'release'],
  [/验收用例|回归测试|冒烟测试|验收报告|测试计划|验收标准|回归验证|test plan|acceptance criteria/i, 'review'],
  [/接口联调|接口契约|数据迁移方案|技术方案|研发交接|接口设计|架构决策|openapi|api contract|technical design/i, 'engineering'],
  [/交互原型|可用性走查|原型设计|交互稿|线框图|prototype|wireframe/i, 'prototype'],
  [/需求文档|需求规格|用户故事|\bprd\b|user stor(?:y|ies)/i, 'prd'],
];

export function resolveTaskRuleScene(workflow?: string | null, phase?: string | null, taskId?: string | null,
  goal = ''): TaskRuleScene {
  const kind = workflow?.trim().toLowerCase() ?? '';
  if (phase === 'review' || taskId === 'verify' || taskId === 'self_check') return 'review';
  if (taskId && taskId !== 'clarify' && Object.hasOwn(taskStages, taskId)) return taskStages[taskId]!;
  if (isTaskRuleScene(kind)) return kind;
  if (Object.hasOwn(workflowStages, kind)) return workflowStages[kind]!;
  if (['project_tidy', 'project-tidy', 'tidy'].includes(kind)) return 'discovery';
  // Older work orders append attachment summaries and execution boilerplate after a section marker.
  const objective = goal.split(/\r?\n[ \t]*【/u, 1)[0] ?? '';
  return goalStages.find(([pattern]) => pattern.test(objective))?.[1] ?? (phase === 'delivery' ? 'prototype' : 'discovery');
}

export interface ProjectRuleOverride {
  ruleId: string;
  enabled: boolean;
  content: string | null;
}

export interface TaskRulePreview {
  rules: Array<{ id: string; title: string; content: string; builtin: boolean; scope: string; scene: TaskRuleScene | null; overridden: boolean }>;
}

export interface RuleAnalysis {
  caseStatus?: 'missing' | 'verified' | 'unrelated';
  verdict: 'supplement' | 'duplicate' | 'conflict' | 'revise';
  canConfirm: boolean;
  reason: string;
  relatedRuleIds: string[];
  suggestedContent: string;
  acceptance: string;
}

export interface RuleReviewDraft {
  draftId: string;
  ruleId: string;
  title: string;
  content: string;
  scene: TaskRuleScene | null;
  projectId: string | null;
  scope: 'project' | 'global';
  analysisId: string | null;
  analysis: RuleAnalysis | null;
}

export interface RuleCaseSelection {
  projectId: string;
  workOrderId: string;
  draftId: string;
}

export interface RuleCaseEvidence {
  projectId: string;
  workOrderId: string;
  workOrderTitle: string;
  updatedAt: string;
  sourceField: 'title' | 'goal' | 'brief' | 'description';
  quote: string;
  applicable: boolean;
  before: string;
  after: string;
  cost: string;
}
