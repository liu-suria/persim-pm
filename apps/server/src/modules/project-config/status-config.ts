import type { DatabaseSync } from 'node:sqlite';
import type { ProjectStatusConfigs, StatusItemConfig } from '@persim/shared';
import { REQUIREMENT_LIFECYCLE_KEYS, REQUIREMENT_LIFECYCLE_MAP } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { createRevisionCache } from '../../db/revisions.js';

export type { ProjectStatusConfigs, StatusItemConfig };
export type StatusScopeKind = 'version' | 'requirement' | 'page';

export class StatusConfigValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'StatusConfigValidationError';
  }
}

const DEFAULT_REVIEW_STATUS_ITEMS: StatusItemConfig[] = [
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

const DEFAULT_VERSION_STATUS_ITEMS: StatusItemConfig[] = [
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

export const DEFAULT_STATUS_CONFIGS: ProjectStatusConfigs = {
  version: DEFAULT_VERSION_STATUS_ITEMS.map(item => ({ ...item })),
  requirement: DEFAULT_REVIEW_STATUS_ITEMS.map(item => ({ ...item })),
  page: DEFAULT_REVIEW_STATUS_ITEMS.map(item => ({ ...item }))
};

const SCOPE_LABELS: Record<StatusScopeKind, string> = {
  version: '版本状态配置',
  requirement: '需求状态配置',
  page: '页面状态配置'
};

const BUILTIN_WORKBENCH_REQ_LIFECYCLE = new Set<string>(REQUIREMENT_LIFECYCLE_KEYS);

export { REQUIREMENT_LIFECYCLE_MAP };

/** Workbench lifecycle that a requirement review status implies (custom keys map to themselves). */
export function lifecycleForReviewStatus(status: string): string {
  return REQUIREMENT_LIFECYCLE_MAP[status] ?? status;
}

function cloneItems(items: StatusItemConfig[]): StatusItemConfig[] {
  return items.map(item => ({
    ...item,
    ...(item.allowedRoles ? { allowedRoles: [...item.allowedRoles] } : {})
  }));
}

function sanitizeColor(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s || fallback;
}

/** `allowedRoles` empty / absent ⇒ every role that may change statuses can pick it. */
function normalizeAllowedRoles(raw: unknown): { allowedRoles?: string[] } {
  if (!Array.isArray(raw)) return {};
  const roles = [
    ...new Set(
      raw
        .map(r => String(r ?? '').trim())
        .filter(r => /^[a-zA-Z0-9_-]{1,64}$/.test(r))
    )
  ];
  return roles.length > 0 ? { allowedRoles: roles } : {};
}

function normalizeStatusItem(raw: unknown, fallbackDefault = false): StatusItemConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const key = String(obj.key ?? '').trim();
  const label = String(obj.label ?? '').trim();
  if (!key || !label) return null;

  const shortLabel = typeof obj.shortLabel === 'string' && obj.shortLabel.trim()
    ? obj.shortLabel.trim()
    : label;
  const mark = typeof obj.mark === 'string' && obj.mark.trim() ? obj.mark.trim() : '○';
  const isFilled = Boolean(obj.isFilled);
  const bgColor = sanitizeColor(obj.bgColor, isFilled ? '#245bd6' : '#edf1f4');
  const textColor = sanitizeColor(obj.textColor, isFilled ? '#ffffff' : '#52606b');
  const borderColor = sanitizeColor(obj.borderColor, isFilled ? bgColor : '#cbd4dc');
  const barColor = sanitizeColor(obj.barColor, isFilled ? bgColor : '#64748b');
  const darkTextColor =
    typeof obj.darkTextColor === 'string' && obj.darkTextColor.trim()
      ? obj.darkTextColor.trim()
      : isFilled
        ? '#cbd5e1'
        : textColor;

  return {
    key,
    label,
    shortLabel,
    mark,
    bgColor,
    textColor,
    borderColor,
    barColor,
    darkTextColor,
    isFilled,
    isStrikethrough: Boolean(obj.isStrikethrough),
    separatorBefore: Boolean(obj.separatorBefore),
    enabled: obj.enabled !== false,
    isDefault: obj.isDefault === true ? true : fallbackDefault,
    ...normalizeAllowedRoles(obj.allowedRoles)
  };
}

function ensureSingleDefault(items: StatusItemConfig[]): StatusItemConfig[] {
  let foundDefault = false;
  const result = items.map(item => {
    if (item.enabled !== false && item.isDefault && !foundDefault) {
      foundDefault = true;
      return { ...item, isDefault: true };
    }
    return { ...item, isDefault: false };
  });
  if (!foundDefault) {
    const firstEnabledIdx = result.findIndex(i => i.enabled !== false);
    if (firstEnabledIdx >= 0) {
      result[firstEnabledIdx] = { ...result[firstEnabledIdx], isDefault: true };
    }
  }
  return result;
}

function parseStoredScopeItems(rawJson: string): StatusItemConfig[] | null {
  try {
    const parsed = JSON.parse(rawJson);
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
        ? (parsed as { items: unknown[] }).items
        : null;
    if (!arr || arr.length === 0) return null;
    const normalized = arr
      .map(it => normalizeStatusItem(it))
      .filter((it): it is StatusItemConfig => it !== null);
    if (normalized.length === 0 || !normalized.some(it => it.enabled !== false)) {
      return null;
    }
    return ensureSingleDefault(normalized);
  } catch {
    return null;
  }
}

function readProjectStatusConfigs(db: DatabaseSync, projectId: string): ProjectStatusConfigs {
  const rows = db
    .prepare(
      `SELECT key, value_json
       FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'status_config'`
    )
    .all(projectId) as Array<{ key: string; value_json: string }>;

  const result: ProjectStatusConfigs = {
    version: cloneItems(DEFAULT_STATUS_CONFIGS.version),
    requirement: cloneItems(DEFAULT_STATUS_CONFIGS.requirement),
    page: cloneItems(DEFAULT_STATUS_CONFIGS.page)
  };

  for (const row of rows) {
    if (row.key === 'version' || row.key === 'requirement' || row.key === 'page') {
      const parsed = parseStoredScopeItems(row.value_json);
      if (parsed) {
        result[row.key] = parsed;
      }
    }
  }

  return result;
}

const statusConfigCache = createRevisionCache<ProjectStatusConfigs>('project_config');

/** Cached, shared instance — callers must not mutate it. */
export function peekProjectStatusConfigs(db: DatabaseSync, projectId: string): ProjectStatusConfigs {
  return statusConfigCache.get(db, projectId, () => readProjectStatusConfigs(db, projectId));
}

/** Mutable copy for route handlers. */
export function loadProjectStatusConfigs(db: DatabaseSync, projectId: string): ProjectStatusConfigs {
  const cached = peekProjectStatusConfigs(db, projectId);
  return {
    version: cloneItems(cached.version),
    requirement: cloneItems(cached.requirement),
    page: cloneItems(cached.page)
  };
}

function validateScopeItems(scope: StatusScopeKind, rawItems: unknown): StatusItemConfig[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}不能为空`);
  }

  const seenKeys = new Set<string>();
  const normalized: StatusItemConfig[] = [];

  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const raw = rawItems[idx];
    if (!raw || typeof raw !== 'object') {
      throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}第 ${idx + 1} 项格式无效`);
    }
    const obj = raw as Record<string, unknown>;
    const key = String(obj.key ?? '').trim();
    const label = String(obj.label ?? '').trim();
    if (!key) {
      throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}第 ${idx + 1} 项状态编码（key）不能为空`);
    }
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key)) {
      throw new StatusConfigValidationError(
        `状态编码「${key}」仅允许字母、数字、下划线或连字符（1-64 位）`
      );
    }
    if (!label) {
      throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}「${key}」状态名称（label）不能为空`);
    }
    const lower = key.toLowerCase();
    if (seenKeys.has(lower)) {
      throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}存在重复状态编码：${key}`);
    }
    seenKeys.add(lower);
    const item = normalizeStatusItem(obj);
    if (item) normalized.push(item);
  }

  if (!normalized.some(it => it.enabled !== false)) {
    throw new StatusConfigValidationError(`${SCOPE_LABELS[scope]}至少需要保留 1 个启用状态`);
  }

  return ensureSingleDefault(normalized);
}

function monotonicTimestamp(prevIso?: string | null): string {
  const now = Date.now();
  const prevMs = prevIso ? Date.parse(prevIso) : 0;
  const nextMs = Number.isFinite(prevMs) && prevMs >= now ? prevMs + 1 : now;
  return new Date(nextMs).toISOString();
}

export function saveProjectStatusConfigs(
  db: DatabaseSync,
  projectId: string,
  partialConfigs: Partial<Record<StatusScopeKind, StatusItemConfig[] | null>>,
  options: { manageTransaction?: boolean } = {}
): ProjectStatusConfigs {
  const manageTransaction = options.manageTransaction !== false;
  const scopes: StatusScopeKind[] = ['version', 'requirement', 'page'];
  const validated = new Map<StatusScopeKind, StatusItemConfig[] | null>();

  for (const scope of scopes) {
    if (partialConfigs[scope] === undefined) continue;
    if (partialConfigs[scope] === null) {
      validated.set(scope, null);
    } else {
      validated.set(scope, validateScopeItems(scope, partialConfigs[scope]));
    }
  }

  if (validated.size === 0) {
    return loadProjectStatusConfigs(db, projectId);
  }

  const prevProj = db
    .prepare('SELECT updated_at FROM projects WHERE id = ?')
    .get(projectId) as { updated_at?: string } | undefined;
  const prevSpec = db
    .prepare("SELECT MAX(updated_at) AS m FROM project_standard_overrides WHERE project_id = ? AND kind = 'status_config'")
    .get(projectId) as { m?: string | null } | undefined;
  const latestPrev =
    prevProj?.updated_at && prevSpec?.m
      ? prevProj.updated_at > prevSpec.m
        ? prevProj.updated_at
        : prevSpec.m
      : (prevProj?.updated_at ?? prevSpec?.m ?? null);
  const ts = monotonicTimestamp(latestPrev ?? nowIso());

  const upsertStmt = db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'interaction_rules', 'status_config', ?, ?, ?, ?)
     ON CONFLICT(project_id, kind, key) DO UPDATE SET
       label = excluded.label,
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  );
  const deleteStmt = db.prepare(
    `DELETE FROM project_standard_overrides WHERE project_id = ? AND kind = 'status_config' AND key = ?`
  );

  if (manageTransaction) db.exec('BEGIN');
  try {
    for (const [scope, items] of validated.entries()) {
      if (items === null) {
        deleteStmt.run(projectId, scope);
      } else {
        upsertStmt.run(
          createId('spc'),
          projectId,
          scope,
          SCOPE_LABELS[scope],
          JSON.stringify({ items }),
          ts
        );
      }
    }
    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);
    if (manageTransaction) db.exec('COMMIT');
  } catch (err) {
    if (manageTransaction) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
    }
    throw err;
  }

  return loadProjectStatusConfigs(db, projectId);
}

export function isValidProjectStatus(
  db: DatabaseSync,
  projectId: string,
  kind: StatusScopeKind,
  statusKey: string
): boolean {
  const trimmed = String(statusKey ?? '').trim();
  if (!trimmed) return false;

  // The effective config (project override or built-in defaults, which list every
  // built-in key) is authoritative: a status the admin disabled or removed can no
  // longer be set, while entities already holding it keep rendering via fallbacks.
  const scopeItems = peekProjectStatusConfigs(db, projectId)[kind];
  const item = scopeItems.find(it => it.key === trimmed);
  return Boolean(item && item.enabled !== false);
}

export function isValidRequirementLifecycleOrCustomStatus(
  db: DatabaseSync,
  projectId: string,
  statusKey: string
): boolean {
  const trimmed = String(statusKey ?? '').trim();
  if (!trimmed) return false;
  if (BUILTIN_WORKBENCH_REQ_LIFECYCLE.has(trimmed)) {
    return true;
  }
  return isValidProjectStatus(db, projectId, 'requirement', trimmed);
}

export function getDefaultProjectStatus(
  db: DatabaseSync,
  projectId: string,
  kind: StatusScopeKind
): string {
  const items = peekProjectStatusConfigs(db, projectId)[kind].filter(it => it.enabled !== false);
  const explicitDefault = items.find(it => it.isDefault);
  if (explicitDefault) return explicitDefault.key;
  if (items[0]) return items[0].key;
  return kind === 'version' ? 'planning' : 'ready';
}

export function getProjectStatusLabel(
  db: DatabaseSync,
  projectId: string,
  kind: StatusScopeKind,
  statusKey: string
): string {
  const trimmed = String(statusKey ?? '').trim();
  if (!trimmed) return '';
  const items = peekProjectStatusConfigs(db, projectId)[kind];
  const matched = items.find(it => it.key === trimmed || it.key.toLowerCase() === trimmed.toLowerCase());
  return matched?.label ?? trimmed;
}

/**
 * Whether a member role may move an entity into this status per the project config.
 * Items without `allowedRoles` stay open to every role holding the status permission.
 */
export function isStatusAllowedForRole(
  db: DatabaseSync,
  projectId: string,
  kind: StatusScopeKind,
  statusKey: string,
  role: string | null | undefined
): boolean {
  const item = peekProjectStatusConfigs(db, projectId)[kind].find(it => it.key === statusKey);
  if (!item?.allowedRoles || item.allowedRoles.length === 0) return true;
  const r = String(role ?? '').trim();
  return r === 'admin' || item.allowedRoles.includes(r);
}

/** Enabled statuses of a scope with their configured labels (prompt / tool descriptions). */
export function listEnabledProjectStatuses(
  db: DatabaseSync,
  projectId: string,
  kind: StatusScopeKind
): Array<{ key: string; label: string }> {
  return peekProjectStatusConfigs(db, projectId)
    [kind].filter(it => it.enabled !== false)
    .map(it => ({ key: it.key, label: it.label }));
}
