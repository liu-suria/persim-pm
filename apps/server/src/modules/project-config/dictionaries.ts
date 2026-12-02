import type { DatabaseSync } from 'node:sqlite';
import type { ProjectDictionaries } from '@persim/shared';
import { CLOSED_DEV_ISSUE_STATUS_KEYS } from '@persim/shared';
import { createRevisionCache } from '../../db/revisions.js';
import { createId } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { RISK_FLAG_META } from '@persim/shared';

export const PROJECT_DICTIONARY_SPEC_KIND = 'project_dictionary';

export const DEFAULT_PROJECT_DICTIONARIES: ProjectDictionaries = {
  priorities: [
    {
      key: 'p0',
      label: 'P0 核心紧急',
      bgColor: '#fde8e8',
      textColor: '#a12626',
      borderColor: '#f3b3b3',
      enabled: true
    },
    {
      key: 'p1',
      label: 'P1 重点常规',
      bgColor: '#fff3bf',
      textColor: '#854d0e',
      borderColor: '#e5c858',
      isDefault: true,
      enabled: true
    },
    {
      key: 'p2',
      label: 'P2 体验优化',
      bgColor: '#edf1f4',
      textColor: '#52606b',
      borderColor: '#cbd4dc',
      enabled: true
    }
  ],
  memberRoles: [
    {
      key: 'admin',
      label: '项目管理员',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: true,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'fullstack',
      promptMode: 'dev',
      enabled: true
    },
    {
      key: 'pm',
      label: '产品经理',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: true,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'product',
      promptMode: 'dev',
      enabled: true
    },
    {
      key: 'designer',
      label: 'UI / 交互设计',
      canViewPrd: true,
      canDownloadPrd: false,
      canChangeStatus: true,
      canEditSpec: false,
      canUseDevPrompt: false,
      canViewContracts: false,
      canViewStatusLogs: true,
      defaultTrack: 'frontend',
      promptMode: null,
      enabled: true
    },
    {
      key: 'fullstack',
      label: '全栈研发',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: false,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'fullstack',
      promptMode: 'dev',
      enabled: true
    },
    {
      key: 'frontend',
      label: '前端研发',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: false,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'frontend',
      promptMode: 'dev',
      enabled: true
    },
    {
      key: 'backend',
      label: '后端研发',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: false,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'backend',
      promptMode: 'dev',
      enabled: true
    },
    {
      key: 'qa',
      label: '测试 / QA',
      canViewPrd: true,
      canDownloadPrd: true,
      canChangeStatus: true,
      canEditSpec: false,
      canUseDevPrompt: true,
      canViewContracts: true,
      canViewStatusLogs: true,
      defaultTrack: 'fullstack',
      promptMode: 'qa',
      enabled: true
    },
    {
      key: 'customer',
      label: '业务方 / 客户评审（只读）',
      canViewPrd: false,
      canDownloadPrd: false,
      canChangeStatus: false,
      canEditSpec: false,
      canUseDevPrompt: false,
      canViewContracts: false,
      canViewStatusLogs: false,
      defaultTrack: 'product',
      promptMode: null,
      enabled: true
    }
  ],
  annotationCategories: [
    {
      key: 'ui',
      label: '视觉 / 布局',
      bgColor: '#eef2ff',
      textColor: '#4338ca',
      borderColor: '#c7d2fe',
      defaultTrack: 'frontend',
      enabled: true
    },
    {
      key: 'interaction',
      label: '交互与流转',
      bgColor: '#f0f9ff',
      textColor: '#0369a1',
      borderColor: '#bae6fd',
      defaultTrack: 'product',
      enabled: true
    },
    {
      key: 'copy',
      label: '文案与提示',
      bgColor: '#fefce8',
      textColor: '#854d0e',
      borderColor: '#fde047',
      defaultTrack: 'product',
      enabled: true
    },
    {
      key: 'logic',
      label: '业务规则',
      bgColor: '#fdf4ff',
      textColor: '#86198f',
      borderColor: '#f0abfc',
      defaultTrack: 'backend',
      enabled: true
    },
    {
      key: 'bug',
      label: '原型缺陷',
      bgColor: '#fef2f2',
      textColor: '#b91c1c',
      borderColor: '#fecaca',
      defaultTrack: 'fullstack',
      enabled: true
    }
  ],
  fieldTypes: [
    { key: 'id_code', label: '业务单号 / 编码', enabled: true },
    { key: 'money', label: '金额 / 费用', enabled: true },
    { key: 'enum', label: '状态枚举', enabled: true },
    { key: 'datetime', label: '日期时间', enabled: true },
    { key: 'phone_sensitive', label: '手机 / 敏感信息', enabled: true },
    { key: 'text', label: '普通文本', enabled: true },
    { key: 'number', label: '数值 / 比例', enabled: true }
  ],
  displayStyles: [
    {
      key: 'link_primary',
      label: '主色可点击单号链接',
      promptHint: '主色等宽可点击跳转 (.ui-num)',
      enabled: true
    },
    {
      key: 'monospace',
      label: '等宽编码展示',
      promptHint: '等宽字体 (.ui-num)',
      enabled: true
    },
    {
      key: 'right_tabular',
      label: '右对齐等宽金额/数字',
      promptHint: '右对齐等宽数字 (.ui-num)',
      enabled: true
    },
    {
      key: 'badge',
      label: '语义状态胶囊',
      promptHint: '语义彩色胶囊 (.ui-badge)',
      enabled: true
    },
    {
      key: 'masked',
      label: '默认脱敏展示（支持按权限查看明文）',
      promptHint: '脱敏文本展示',
      enabled: true
    },
    {
      key: 'plain',
      label: '标准正文展示',
      promptHint: '标准正文',
      enabled: true
    }
  ],
  pageChangeRoles: [
    {
      key: 'new',
      label: '本期新增',
      bgColor: '#ecfdf5',
      textColor: '#047857',
      borderColor: '#a7f3d0',
      isDashed: false,
      includeInCurrentDev: true,
      enabled: true
    },
    {
      key: 'modified',
      label: '本次改动',
      bgColor: '#fffbeb',
      textColor: '#92400e',
      borderColor: '#fde68a',
      isDashed: false,
      includeInCurrentDev: true,
      enabled: true
    },
    {
      key: 'context',
      label: '存量复用 · 无需开发',
      bgColor: '#f8fafc',
      textColor: '#64748b',
      borderColor: '#cbd5e1',
      isDashed: true,
      includeInCurrentDev: false,
      enabled: true
    }
  ],
  pageLinkTypes: [
    {
      key: 'same_end',
      label: '同端跳转',
      bgColor: '#f0f9ff',
      textColor: '#0369a1',
      borderColor: '#bae6fd',
      enabled: true
    },
    {
      key: 'cross_end',
      label: '跨端联动',
      bgColor: '#f5f3ff',
      textColor: '#6d28d9',
      borderColor: '#ddd6fe',
      enabled: true
    },
    {
      key: 'modal_sub',
      label: '弹窗子页',
      bgColor: '#fffbeb',
      textColor: '#92400e',
      borderColor: '#fde68a',
      enabled: true
    }
  ],
  specQuickSnippets: [
    {
      key: 'copy_validation',
      label: '+ 校验文案',
      snippet: '\n## 校验与文案\n- **触发场景**：「提示文案内容」\n',
      enabled: true
    },
    {
      key: 'interaction_rule',
      label: '+ 交互规则',
      snippet: '\n## 交互逻辑与规则\n- **显隐条件**：当数据为空时隐藏该区块\n',
      enabled: true
    },
    {
      key: 'calc_formula',
      label: '+ 计算公式',
      snippet: '\n- **计算公式**：`总额 ÷ 周期`（只舍不入，保留两位小数）\n',
      enabled: true
    },
    {
      key: 'biz_example',
      label: '+ 业务举例',
      snippet: '\n- **例子**：用户满足条件 A 时展示 X，满足条件 B 时保持原状\n',
      enabled: true
    },
    {
      key: 'unchanged_scope',
      label: '+ 未变更声明',
      snippet: '\n- **未变更范围**：存量公共页面仅复用入口，无需重复开发\n',
      enabled: true
    }
  ],
  specialSpecCategories: [
    { key: 'validation', label: '字符与输入校验', enabled: true },
    { key: 'security', label: '脱敏与隐私安全', enabled: true },
    { key: 'interaction', label: '弹窗与浮层优先级', enabled: true },
    { key: 'navigation', label: '返回栈与跨页跳转', enabled: true },
    { key: 'calculation', label: '金额与数值精度', enabled: true },
    { key: 'governance', label: '存量复用与边界', enabled: true }
  ],
  devIssueStatuses: [
    {
      key: 'open',
      label: '待确认',
      bgColor: '#fef2f2',
      textColor: '#b91c1c',
      borderColor: '#fecaca',
      enabled: true
    },
    {
      key: 'triaged',
      label: '已分派',
      bgColor: '#fffbeb',
      textColor: '#92400e',
      borderColor: '#fde68a',
      enabled: true
    },
    {
      key: 'in_progress',
      label: '处理中',
      bgColor: '#eff6ff',
      textColor: '#1d4ed8',
      borderColor: '#bfdbfe',
      enabled: true
    },
    {
      key: 'resolved',
      label: '已解决',
      bgColor: '#ecfdf5',
      textColor: '#047857',
      borderColor: '#a7f3d0',
      enabled: true
    },
    {
      key: 'closed',
      label: '已关闭',
      bgColor: '#f1f5f9',
      textColor: '#475569',
      borderColor: '#cbd5e1',
      enabled: true
    }
  ],
  devIssueCategories: [
    { key: 'clarification', label: '需求口径澄清', enabled: true },
    { key: 'contract_mismatch', label: '接口契约不一致', enabled: true },
    { key: 'edge_case', label: '边界异常补充', enabled: true },
    { key: 'ui_spec', label: '原型与交互细节', enabled: true }
  ],
  // v2.7.11: high-risk flags drive deep-audit checklists and model routing.
  riskFlags: [
    {
      key: 'financial',
      label: RISK_FLAG_META.financial.label,
      bgColor: '#fff7ed',
      textColor: '#9a3412',
      borderColor: '#fdba74',
      deepChecks: [...RISK_FLAG_META.financial.deepChecks],
      preferredPersona: 'codex',
      enabled: true
    },
    {
      key: 'auth_permission',
      label: RISK_FLAG_META.auth_permission.label,
      bgColor: '#eef2ff',
      textColor: '#4338ca',
      borderColor: '#c7d2fe',
      deepChecks: [...RISK_FLAG_META.auth_permission.deepChecks],
      preferredPersona: 'codex',
      enabled: true
    },
    {
      key: 'external_notify',
      label: RISK_FLAG_META.external_notify.label,
      bgColor: '#e0f2fe',
      textColor: '#0369a1',
      borderColor: '#bae6fd',
      deepChecks: [...RISK_FLAG_META.external_notify.deepChecks],
      preferredPersona: null,
      enabled: true
    },
    {
      key: 'destructive_state',
      label: RISK_FLAG_META.destructive_state.label,
      bgColor: '#fef2f2',
      textColor: '#b91c1c',
      borderColor: '#fecaca',
      deepChecks: [...RISK_FLAG_META.destructive_state.deepChecks],
      preferredPersona: null,
      enabled: true
    }
  ]
};

export type ProjectDictionaryKey = keyof ProjectDictionaries;

const DICTIONARY_KEYS: ProjectDictionaryKey[] = [
  'priorities',
  'memberRoles',
  'annotationCategories',
  'fieldTypes',
  'displayStyles',
  'pageChangeRoles',
  'pageLinkTypes',
  'specQuickSnippets',
  'specialSpecCategories',
  'devIssueStatuses',
  'devIssueCategories',
  'riskFlags'
];

function cloneDefault<K extends ProjectDictionaryKey>(key: K): ProjectDictionaries[K] {
  return JSON.parse(JSON.stringify(DEFAULT_PROJECT_DICTIONARIES[key])) as ProjectDictionaries[K];
}

function readProjectDictionaries(db: DatabaseSync, projectId: string): ProjectDictionaries {
  const result = {
    priorities: cloneDefault('priorities'),
    memberRoles: cloneDefault('memberRoles'),
    annotationCategories: cloneDefault('annotationCategories'),
    fieldTypes: cloneDefault('fieldTypes'),
    displayStyles: cloneDefault('displayStyles'),
    pageChangeRoles: cloneDefault('pageChangeRoles'),
    pageLinkTypes: cloneDefault('pageLinkTypes'),
    specQuickSnippets: cloneDefault('specQuickSnippets'),
    specialSpecCategories: cloneDefault('specialSpecCategories'),
    devIssueStatuses: cloneDefault('devIssueStatuses'),
    devIssueCategories: cloneDefault('devIssueCategories'),
    riskFlags: cloneDefault('riskFlags')
  };

  try {
    const rows = db
      .prepare(
        `SELECT key, value_json FROM project_standard_overrides
         WHERE project_id = ? AND kind = ?`
      )
      .all(projectId, PROJECT_DICTIONARY_SPEC_KIND) as Array<{ key: string; value_json: string }>;

    for (const r of rows) {
      const k = r.key as ProjectDictionaryKey;
      if (!DICTIONARY_KEYS.includes(k)) continue;
      try {
        const parsed = JSON.parse(r.value_json);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = normalizeDictionaryList(k, parsed);
          if (cleaned.length > 0) (result as Record<string, unknown>)[k] = cleaned;
        }
      } catch {
        // ignore malformed json
      }
    }
  } catch {
    // fallback to defaults
  }

  return result;
}

// ── Per-dictionary schema normalisation (v2.7.5) ──────────────────────────────
// Stored JSON used to be kept verbatim, so `"false"` strings granted permissions and
// arbitrary text could land in CSS colour slots. Every load and save now coerces fields.

const BOOLEAN_FIELDS: Partial<Record<ProjectDictionaryKey, string[]>> = {
  priorities: ['isDefault'],
  memberRoles: [
    'canViewPrd',
    'canDownloadPrd',
    'canChangeStatus',
    'canEditSpec',
    'canUseDevPrompt',
    'canViewContracts',
    'canViewStatusLogs'
  ],
  pageChangeRoles: ['isDashed', 'includeInCurrentDev'],
  devIssueStatuses: ['isOpen']
};
const COLOR_FIELDS = ['bgColor', 'textColor', 'borderColor'];
const TRACKS = new Set(['frontend', 'backend', 'fullstack', 'product']);
const CLOSED_ISSUE_KEYS = new Set<string>(CLOSED_DEV_ISSUE_STATUS_KEYS);

function toBool(raw: unknown): boolean {
  if (typeof raw === 'string') return ['true', '1', 'yes', 'on'].includes(raw.trim().toLowerCase());
  return raw === true || raw === 1;
}

function toColor(raw: unknown, fallback: string): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return v && v.length <= 48 && /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]+|(rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\))$/.test(v)
    ? v
    : fallback;
}

export function normalizeDictionaryItem(
  dictKey: ProjectDictionaryKey,
  raw: unknown
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const key = typeof obj.key === 'string' ? obj.key.trim() : '';
  const label = typeof obj.label === 'string' ? obj.label.trim() : '';
  if (!key || !label || key.length > 64) return null;

  const out: Record<string, unknown> = { ...obj, key, label: label.slice(0, 120) };
  out.enabled = obj.enabled === undefined ? true : toBool(obj.enabled);
  for (const f of BOOLEAN_FIELDS[dictKey] ?? []) {
    if (dictKey === 'devIssueStatuses' && f === 'isOpen') {
      out.isOpen = obj.isOpen === undefined ? !CLOSED_ISSUE_KEYS.has(key) : toBool(obj.isOpen);
    } else {
      out[f] = toBool(obj[f]);
    }
  }
  if (COLOR_FIELDS.some(f => f in obj)) {
    out.bgColor = toColor(obj.bgColor, '#f1f5f9');
    out.textColor = toColor(obj.textColor, '#475569');
    out.borderColor = toColor(obj.borderColor, '#cbd5e1');
  }
  if ('defaultTrack' in obj) {
    const t = String(obj.defaultTrack ?? '').trim();
    if (TRACKS.has(t)) out.defaultTrack = t;
    else delete out.defaultTrack;
  }
  if (dictKey === 'memberRoles') {
    const pm = obj.promptMode;
    out.promptMode = pm === 'dev' || pm === 'qa' ? pm : null;
  }
  if (dictKey === 'riskFlags') {
    const checks = Array.isArray(obj.deepChecks) ? obj.deepChecks : [];
    out.deepChecks = checks
      .map(c => String(c ?? '').trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 12);
    const persona = obj.preferredPersona;
    out.preferredPersona = persona === 'claude' || persona === 'codex' || persona === 'gemini' ? persona : null;
    out.bgColor = toColor(obj.bgColor, '#f1f5f9');
    out.textColor = toColor(obj.textColor, '#475569');
    out.borderColor = toColor(obj.borderColor, '#cbd5e1');
  }
  if (typeof obj.snippet === 'string') out.snippet = obj.snippet.slice(0, 4000);
  if (typeof obj.promptHint === 'string') out.promptHint = obj.promptHint.slice(0, 500);
  return out;
}

function normalizeDictionaryList(dictKey: ProjectDictionaryKey, list: unknown[]): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const cleaned: Array<Record<string, unknown>> = [];
  for (const item of list) {
    const norm = normalizeDictionaryItem(dictKey, item);
    if (!norm) continue;
    const lower = String(norm.key).toLowerCase();
    // Keys are lookup ids (priority / role / category codes): keep the first occurrence only.
    if (seen.has(lower)) continue;
    seen.add(lower);
    cleaned.push(norm);
  }
  return cleaned;
}

const dictionaryCache = createRevisionCache<ProjectDictionaries>('project_config');

/** Cached, shared instance — callers must not mutate it. */
export function peekProjectDictionaries(db: DatabaseSync, projectId: string): ProjectDictionaries {
  return dictionaryCache.get(db, projectId, () => readProjectDictionaries(db, projectId));
}

export function loadProjectDictionaries(db: DatabaseSync, projectId: string): ProjectDictionaries {
  return JSON.parse(JSON.stringify(peekProjectDictionaries(db, projectId))) as ProjectDictionaries;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, v]) => `${JSON.stringify(key)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sameItems(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Dictionaries the project changed from the defaults, as stored and normalized. */
export function projectDictionaryOverrides(db: DatabaseSync, projectId: string): Partial<ProjectDictionaries> {
  const out: Partial<ProjectDictionaries> = {};
  const rows = db
    .prepare('SELECT key, value_json FROM project_standard_overrides WHERE project_id = ? AND kind = ?')
    .all(projectId, PROJECT_DICTIONARY_SPEC_KIND) as Array<{ key: string; value_json: string }>;
  const current = peekProjectDictionaries(db, projectId);
  for (const r of rows) {
    const k = r.key as ProjectDictionaryKey;
    if (!DICTIONARY_KEYS.includes(k)) continue;
    // The settings page saves every dictionary at once; only ones that differ from the defaults are the project's own.
    // List order matters (it is display order); key order inside an item does not.
    if (sameItems(current[k], normalizeDictionaryList(k, DEFAULT_PROJECT_DICTIONARIES[k] as unknown[]))) continue;
    (out as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(current[k]));
  }
  return out;
}

/**
 * Writes the given dictionaries without opening a transaction; the caller owns it.
 * Returns whether anything was written.
 */
export function writeProjectDictionaries(
  db: DatabaseSync,
  projectId: string,
  partial: Partial<ProjectDictionaries>
): boolean {
  const writes: Array<{ key: ProjectDictionaryKey; serialized: string }> = [];
  for (const key of DICTIONARY_KEYS) {
    const list = partial[key];
    if (!Array.isArray(list) || list.length === 0) continue;
    const cleaned = normalizeDictionaryList(key, list as unknown[]);
    if (cleaned.length === 0) continue;
    writes.push({ key, serialized: JSON.stringify(cleaned) });
  }
  if (writes.length === 0) return false;
  // Monotonic revision timestamp: two saves within the same millisecond must still
  // change projects.updated_at / project_standard_overrides.updated_at, or review-data ETags go stale.
  const prev = db
    .prepare(
      `SELECT MAX(ts) AS m FROM (
         SELECT updated_at AS ts FROM projects WHERE id = ?
         UNION ALL SELECT MAX(updated_at) FROM project_standard_overrides WHERE project_id = ?
       )`
    )
    .get(projectId, projectId) as { m?: string | null } | undefined;
  const nowMs = Date.now();
  const prevMs = prev?.m ? Date.parse(prev.m) : 0;
  const ts = new Date(Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs).toISOString();
  const findStmt = db.prepare(
    'SELECT id FROM project_standard_overrides WHERE project_id = ? AND kind = ? AND key = ?'
  );
  const updateStmt = db.prepare(
    'UPDATE project_standard_overrides SET label = ?, value_json = ?, updated_at = ? WHERE id = ?'
  );
  const insertStmt = db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'language_fields', ?, ?, ?, ?, ?)`
  );
  for (const { key, serialized } of writes) {
    const existing = findStmt.get(projectId, PROJECT_DICTIONARY_SPEC_KIND, key) as { id: string } | undefined;
    if (existing) {
      updateStmt.run(`项目字典:${key}`, serialized, ts, existing.id);
    } else {
      insertStmt.run(createId('dic'), projectId, PROJECT_DICTIONARY_SPEC_KIND, key, `项目字典:${key}`, serialized, ts);
    }
  }
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);
  return true;
}

export function saveProjectDictionaries(
  db: DatabaseSync,
  projectId: string,
  partial: Partial<ProjectDictionaries>
): ProjectDictionaries {
  runTransaction(db, () => writeProjectDictionaries(db, projectId, partial));
  return loadProjectDictionaries(db, projectId);
}

export function getDefaultProjectPriority(db: DatabaseSync, projectId: string): string {
  const enabled = peekProjectDictionaries(db, projectId).priorities.filter(item => item.enabled !== false);
  return (enabled.find(item => item.isDefault) ?? enabled[0])?.key ?? 'p1';
}

export function isValidProjectPriority(
  db: DatabaseSync,
  projectId: string,
  priority: string
): boolean {
  const p = String(priority ?? '').trim();
  if (!p) return false;
  return peekProjectDictionaries(db, projectId).priorities.some(
    item => item.enabled !== false && item.key.toLowerCase() === p.toLowerCase()
  );
}

export function isValidProjectMemberRole(
  db: DatabaseSync,
  projectId: string,
  role: string
): boolean {
  const r = String(role ?? '').trim();
  if (!r) return false;
  if (
    ['admin', 'pm', 'designer', 'fullstack', 'frontend', 'backend', 'qa', 'dev', 'customer'].includes(
      r.toLowerCase()
    )
  ) {
    return true;
  }
  return peekProjectDictionaries(db, projectId).memberRoles.some(
    item => item.enabled !== false && item.key === r
  );
}

function enabledKeys(items: Array<{ key: string; enabled?: boolean }>): string[] {
  return items.filter(it => it.enabled !== false).map(it => it.key);
}

/** Dev issue status must be an enabled `devIssueStatuses` entry of the project. */
export function isValidDevIssueStatus(db: DatabaseSync, projectId: string, status: string): boolean {
  const s = String(status ?? '').trim();
  return Boolean(s) && enabledKeys(peekProjectDictionaries(db, projectId).devIssueStatuses).includes(s);
}

export function isValidDevIssueCategory(db: DatabaseSync, projectId: string, category: string): boolean {
  const c = String(category ?? '').trim();
  return Boolean(c) && enabledKeys(peekProjectDictionaries(db, projectId).devIssueCategories).includes(c);
}

/**
 * Status keys that count as "unresolved" for this project (isOpen, defaulting to every key
 * except resolved/closed). Disabled keys still count so old issues are not silently hidden.
 */
export function getOpenDevIssueStatuses(db: DatabaseSync, projectId: string): string[] {
  const keys = peekProjectDictionaries(db, projectId)
    .devIssueStatuses.filter(it => it.isOpen ?? !CLOSED_ISSUE_KEYS.has(it.key))
    .map(it => it.key);
  return keys;
}

export function isValidPageChangeRole(db: DatabaseSync, projectId: string, role: string): boolean {
  const r = String(role ?? '').trim();
  return Boolean(r) && enabledKeys(peekProjectDictionaries(db, projectId).pageChangeRoles).includes(r);
}

export function listEnabledDictionaryKeys(
  db: DatabaseSync,
  projectId: string,
  dict: 'devIssueStatuses' | 'devIssueCategories' | 'pageChangeRoles' | 'priorities'
): Array<{ key: string; label: string }> {
  return (peekProjectDictionaries(db, projectId)[dict] as Array<{ key: string; label: string; enabled?: boolean }>)
    .filter(it => it.enabled !== false)
    .map(it => ({ key: it.key, label: it.label }));
}

/**
 * v2.7.6: Agents and members may report issues with categories the dictionary does not know
 * yet. Instead of rejecting them (breaking existing agents) or letting stats fragment, the key
 * is registered as an enabled dictionary entry (label = key) that admins can relabel or merge.
 * Returns the normalised category key.
 */
export function ensureDevIssueCategory(db: DatabaseSync, projectId: string, rawCategory: string): string {
  const key = String(rawCategory ?? '').trim().slice(0, 64) || 'clarification';
  const current = peekProjectDictionaries(db, projectId).devIssueCategories;
  const existing = current.find(it => it.key.toLowerCase() === key.toLowerCase());
  if (existing) return existing.key;
  try {
    saveProjectDictionaries(db, projectId, {
      devIssueCategories: [...current, { key, label: key, enabled: true }]
    });
  } catch {
    // never block issue creation on dictionary bookkeeping
  }
  return key;
}
