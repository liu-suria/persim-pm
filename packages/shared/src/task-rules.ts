export const TASK_RULE_SCENES = { prd: 'PRD 编写', prototype: '原型设计', release: '发布交付' } as const;
export type TaskRuleScene = keyof typeof TASK_RULE_SCENES;

export function isTaskRuleScene(value: unknown): value is TaskRuleScene {
  return typeof value === 'string' && Object.hasOwn(TASK_RULE_SCENES, value);
}

/** Pipeline delivery builds the prototype. Release communications require a release task. */
export function resolveTaskRuleScene(workflow?: string | null, phase?: string | null): TaskRuleScene | null {
  workflow = workflow?.trim().toLowerCase();
  if (workflow === 'release' || workflow === 'delivery') return 'release';
  if (['project_tidy', 'project-tidy', 'tidy'].includes(workflow ?? '')) return null;
  if (['prototype', 'quick_fix', 'quickfix', 'hotfix', 'rework'].includes(workflow ?? '') || phase === 'delivery') return 'prototype';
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
