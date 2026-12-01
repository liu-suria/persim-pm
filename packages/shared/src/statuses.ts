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
