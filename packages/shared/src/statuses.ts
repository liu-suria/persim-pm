import type { StatusItemConfig } from './types.js';
/**
 * Built-in status vocabulary shared by server and web (v2.7.6).
 *
 * Projects can relabel, recolour, disable and extend statuses, but these keys carry built-in
 * semantics (lifecycle mapping, default role permissions), so both sides must agree on them.
 */
export const BUILTIN_REVIEW_STATUS_KEYS = [
  'draft',
  'organizing',
  'designing',
  'ready',
  'in_progress',
  'queued',
  'testing',
  'defect',
  'retest',
  'regression',
  'accepting',
  'done',
  'deprecated',
] as const;

export const BUILTIN_VERSION_STATUS_KEYS = [
  'planning',
  'dev_ready',
  'in_progress',
  'ready',
  'published',
  'deprecated',
] as const;

/** Workbench requirement lifecycle values (requirements.status). */
export const REQUIREMENT_LIFECYCLE_KEYS = [
  'idea',
  'draft',
  'in_review',
  'confirmed',
  'in_dev',
  'shipped',
  'archived',
] as const;

/** Review status → workbench requirement lifecycle (custom statuses map to themselves). */
export const REQUIREMENT_LIFECYCLE_MAP: Readonly<Record<string, string>> = {
  draft: 'draft',
  organizing: 'draft',
  designing: 'draft',
  ready: 'confirmed',
  in_progress: 'in_dev',
  queued: 'in_dev',
  testing: 'in_dev',
  defect: 'in_dev',
  retest: 'in_dev',
  regression: 'in_dev',
  accepting: 'in_dev',
  done: 'shipped',
  deprecated: 'archived',
};

export type StatusScope = 'version' | 'requirement' | 'page';

export function isBuiltinStatusKey(scope: StatusScope, key: string): boolean {
  const list: readonly string[] =
    scope === 'version' ? BUILTIN_VERSION_STATUS_KEYS : BUILTIN_REVIEW_STATUS_KEYS;
  return list.includes(key);
}

/** Dev issue status keys that count as closed when the dictionary does not say otherwise. */
export const CLOSED_DEV_ISSUE_STATUS_KEYS = ['resolved', 'closed'] as const;

export function isDevIssueStatusOpen(key: string, isOpen?: boolean): boolean {
  if (isOpen !== undefined) return isOpen;
  return !(CLOSED_DEV_ISSUE_STATUS_KEYS as readonly string[]).includes(key);
}

/**
 * Shared cascade-matching rule used by both preview dialogs and server mutations:
 * exact configured custom keys on either side must match literally; otherwise fall back to legacy alias normalization.
 */
export function doesPageStatusMatchForCascade(
  reqRawStatus: string,
  pageRawStatus: string,
  normalizeLegacy: (value: string) => string,
  reqIsExactCustom: boolean,
  pageIsExactCustom: boolean
): boolean {
  const fromRaw = reqRawStatus.trim();
  const pgRaw = pageRawStatus.trim();
  if (fromRaw.toLowerCase() === pgRaw.toLowerCase()) return true;
  if (reqIsExactCustom || pageIsExactCustom) return false;
  return normalizeLegacy(pgRaw) === normalizeLegacy(fromRaw);
}

/** Historical and synonym review-status keys mapped to the built-in key they mean (lower case). */
export const REVIEW_STATUS_ALIASES: Readonly<Record<string, string>> = {
  draft: 'draft',
  todo: 'draft',
  pending: 'draft',
  organizing: 'organizing',
  in_review: 'organizing',
  reviewing: 'organizing',
  designing: 'designing',
  design: 'designing',
  ready: 'ready',
  confirmed: 'ready',
  approved: 'ready',
  in_progress: 'in_progress',
  in_dev: 'in_progress',
  developing: 'in_progress',
  queued: 'queued',
  ready_for_qa: 'queued',
  testing: 'testing',
  qa: 'testing',
  defect: 'defect',
  bug: 'defect',
  retest: 'retest',
  regression: 'regression',
  accepting: 'accepting',
  pending_acceptance: 'accepting',
  done: 'done',
  completed: 'done',
  released: 'done',
  deprecated: 'deprecated',
  archived: 'deprecated',
  cancelled: 'deprecated'
};

/** Built-in requirement and page review statuses: the defaults every project starts from. */
export const BUILTIN_REVIEW_STATUS_ITEMS = [
  {
    key: 'draft',
    label: '待梳理',
    shortLabel: '待梳理',
    mark: '○',
    bgColor: '#edf1f4',
    textColor: '#52606b',
    borderColor: '#cbd4dc',
    barColor: '#cbd5e1',
    darkTextColor: '#c3ced8',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'organizing',
    label: '梳理中',
    shortLabel: '梳理中',
    mark: '◌',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    barColor: '#7c3aed',
    darkTextColor: '#d5b7fa',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'designing',
    label: '设计中',
    shortLabel: '设计中',
    mark: '◈',
    bgColor: '#fae8ff',
    textColor: '#86198f',
    borderColor: '#e879f9',
    barColor: '#c026d3',
    darkTextColor: '#f0abfc',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'ready',
    label: '可开发',
    shortLabel: '可开发',
    mark: '◇',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    barColor: '#0891b2',
    darkTextColor: '#90dfec',
    isFilled: false,
    enabled: true,
    isDefault: true
  },
  {
    key: 'in_progress',
    label: '开发中',
    shortLabel: '开发中',
    mark: '↻',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    barColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
    enabled: true,
    isDefault: false
  },
  {
    key: 'queued',
    label: '待测试',
    shortLabel: '待测试',
    mark: '⧖',
    bgColor: '#fff3bf',
    textColor: '#6b5200',
    borderColor: '#e0c24a',
    barColor: '#eab308',
    darkTextColor: '#f3dc7a',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'testing',
    label: '测试中',
    shortLabel: '测试中',
    mark: '▶',
    bgColor: '#4338ca',
    textColor: '#ffffff',
    borderColor: '#4338ca',
    barColor: '#4338ca',
    darkTextColor: '#b4b0ff',
    isFilled: true,
    enabled: true,
    isDefault: false
  },
  {
    key: 'defect',
    label: '有缺陷',
    shortLabel: '有缺陷',
    mark: '✕',
    bgColor: '#fde8e8',
    textColor: '#a12626',
    borderColor: '#d06666',
    barColor: '#dc2626',
    darkTextColor: '#ffb4b4',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'retest',
    label: '待回归',
    shortLabel: '待回归',
    mark: '↶',
    bgColor: '#ffe2cc',
    textColor: '#9a3f00',
    borderColor: '#f0a766',
    barColor: '#ea580c',
    darkTextColor: '#ffbf8c',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'regression',
    label: '回归中',
    shortLabel: '回归中',
    mark: '↺',
    bgColor: '#be185d',
    textColor: '#ffffff',
    borderColor: '#be185d',
    barColor: '#be185d',
    darkTextColor: '#ff9fc9',
    isFilled: true,
    enabled: true,
    isDefault: false
  },
  {
    key: 'accepting',
    label: '待验收',
    shortLabel: '待验收',
    mark: '◎',
    bgColor: '#ccfbf1',
    textColor: '#0f766e',
    borderColor: '#5eead4',
    barColor: '#14b8a6',
    darkTextColor: '#99f6e4',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'done',
    label: '已完成',
    shortLabel: '已完成',
    mark: '✓',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    barColor: '#16a34a',
    darkTextColor: '#a3e0b5',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'deprecated',
    label: '已废弃',
    shortLabel: '已废弃',
    mark: '⊘',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    barColor: '#94a3b8',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
    separatorBefore: true,
    enabled: true,
    isDefault: false
  }
];

/** Built-in version statuses. */
export const BUILTIN_VERSION_STATUS_ITEMS = [
  {
    key: 'planning',
    label: '规划中',
    shortLabel: '规划中',
    mark: '○',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    barColor: '#7c3aed',
    darkTextColor: '#d5b7fa',
    isFilled: false,
    enabled: true,
    isDefault: true
  },
  {
    key: 'dev_ready',
    label: '可开发',
    shortLabel: '可开发',
    mark: '◇',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    barColor: '#0891b2',
    darkTextColor: '#90dfec',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'in_progress',
    label: '开发中',
    shortLabel: '开发中',
    mark: '↻',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    barColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
    enabled: true,
    isDefault: false
  },
  {
    key: 'ready',
    label: '待发布',
    shortLabel: '待发布',
    mark: '↑',
    bgColor: '#ffedbd',
    textColor: '#814400',
    borderColor: '#e9ba56',
    barColor: '#eab308',
    darkTextColor: '#f3dc7a',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'published',
    label: '已发布',
    shortLabel: '已发布',
    mark: '✓',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    barColor: '#16a34a',
    darkTextColor: '#a3e0b5',
    isFilled: false,
    enabled: true,
    isDefault: false
  },
  {
    key: 'deprecated',
    label: '已废弃',
    shortLabel: '已废弃',
    mark: '⊘',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    barColor: '#94a3b8',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
    separatorBefore: true,
    enabled: true,
    isDefault: false
  }
];

/** The built-in name of a requirement or page review status (the key itself when it is not built in). */
export function builtinReviewStatusLabel(key: string): string {
  return BUILTIN_REVIEW_STATUS_ITEMS.find(item => item.key === key)?.label ?? key;
}
