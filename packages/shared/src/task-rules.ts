export const TASK_RULE_SCENES = { prd: 'PRD 编写', prototype: '原型设计', release: '发布交付' } as const;
export type TaskRuleScene = keyof typeof TASK_RULE_SCENES;

export function isTaskRuleScene(value: unknown): value is TaskRuleScene {
  return typeof value === 'string' && Object.hasOwn(TASK_RULE_SCENES, value);
}

/** Pipeline delivery builds the prototype. Release communications require a release task. */
export function resolveTaskRuleScene(workflow?: string | null, phase?: string | null): TaskRuleScene | null {
  if (workflow === 'release' || workflow === 'delivery') return 'release';
  if (workflow === 'project_tidy') return null;
  if (workflow === 'prototype' || workflow === 'quick_fix' || workflow === 'rework' || phase === 'delivery') return 'prototype';
  if (['prd', 'product', 'iteration', 'new', 'refactor'].includes(workflow ?? '')) return 'prd';
  return null;
}

export interface ProjectRuleOverride {
  ruleId: string;
  enabled: boolean;
  content: string | null;
}

export interface TaskRulePreview {
  rules: Array<{ id: string; title: string; content: string; builtin: boolean; scope: string; scene: TaskRuleScene | null; overridden: boolean }>;
}
