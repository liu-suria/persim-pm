import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';
import type { ReviewProjectStatusConfigs, ReviewStatusItemConfig } from './types';

export type ReviewStatusKey =
  | 'draft'
  | 'organizing'
  | 'designing'
  | 'ready'
  | 'in_progress'
  | 'queued'
  | 'testing'
  | 'defect'
  | 'retest'
  | 'regression'
  | 'accepting'
  | 'done'
  | 'deprecated'
  | (string & {});

export interface ReviewStatusDef {
  key: ReviewStatusKey;
  index: number;
  label: string;
  shortLabel: string;
  mark: string;
  dotColor: string;
  barColor: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  darkTextColor: string;
  isFilled?: boolean;
  isStrikethrough?: boolean;
  lightBadgeClass: string;
  darkBadgeClass: string;
  pageLightTextClass: string;
  pageDarkTextClass: string;
  separatorBefore?: boolean;
  enabled?: boolean;
  isDefault?: boolean;
}

export const REVIEW_STATUSES: ReviewStatusDef[] = [
  {
    key: 'draft',
    index: 1,
    label: '待梳理',
    shortLabel: '待梳理',
    mark: '○',
    dotColor: '#64748b',
    barColor: '#cbd5e1',
    bgColor: '#edf1f4',
    textColor: '#52606b',
    borderColor: '#cbd4dc',
    darkTextColor: '#c3ced8',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    darkBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    pageLightTextClass: 'text-[#52606b]',
    pageDarkTextClass: 'text-[#c3ced8]',
  },
  {
    key: 'organizing',
    index: 2,
    label: '梳理中',
    shortLabel: '梳理中',
    mark: '◌',
    dotColor: '#7048a8',
    barColor: '#7c3aed',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    darkTextColor: '#d5b7fa',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    darkBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    pageLightTextClass: 'text-[#7048a8]',
    pageDarkTextClass: 'text-[#d5b7fa]',
  },
  {
    key: 'designing',
    index: 3,
    label: '设计中',
    shortLabel: '设计中',
    mark: '◈',
    dotColor: '#a21caf',
    barColor: '#c026d3',
    bgColor: '#fae8ff',
    textColor: '#86198f',
    borderColor: '#e879f9',
    darkTextColor: '#f0abfc',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#fae8ff] text-[#86198f] border-[#e879f9]',
    darkBadgeClass: 'bg-[#fae8ff] text-[#86198f] border-[#e879f9]',
    pageLightTextClass: 'text-[#86198f]',
    pageDarkTextClass: 'text-[#f0abfc]',
  },
  {
    key: 'ready',
    index: 4,
    label: '可开发',
    shortLabel: '可开发',
    mark: '◇',
    dotColor: '#006579',
    barColor: '#0891b2',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    darkTextColor: '#90dfec',
    isFilled: false,
    isStrikethrough: false,
    isDefault: true,
    lightBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    darkBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    pageLightTextClass: 'text-[#006579]',
    pageDarkTextClass: 'text-[#90dfec]',
  },
  {
    key: 'in_progress',
    index: 5,
    label: '开发中',
    shortLabel: '开发中',
    mark: '↻',
    dotColor: '#ffffff',
    barColor: '#245bd6',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#245bd6] text-white border-[#245bd6]',
    darkBadgeClass: 'bg-[#245bd6] text-white border-[#4b7bec]',
    pageLightTextClass: 'text-[#245bd6]',
    pageDarkTextClass: 'text-[#a4c4ff]',
  },
  {
    key: 'queued',
    index: 6,
    label: '待测试',
    shortLabel: '待测试',
    mark: '⧖',
    dotColor: '#854d0e',
    barColor: '#eab308',
    bgColor: '#fff3bf',
    textColor: '#6b5200',
    borderColor: '#e0c24a',
    darkTextColor: '#f3dc7a',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#fff3bf] text-[#6b5200] border-[#e0c24a]',
    darkBadgeClass: 'bg-[#fff3bf] text-[#6b5200] border-[#e0c24a]',
    pageLightTextClass: 'text-[#6b5200]',
    pageDarkTextClass: 'text-[#f3dc7a]',
  },
  {
    key: 'testing',
    index: 7,
    label: '测试中',
    shortLabel: '测试中',
    mark: '▶',
    dotColor: '#ffffff',
    barColor: '#4338ca',
    bgColor: '#4338ca',
    textColor: '#ffffff',
    borderColor: '#4338ca',
    darkTextColor: '#b4b0ff',
    isFilled: true,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#4338ca] text-white border-[#4338ca]',
    darkBadgeClass: 'bg-[#4338ca] text-white border-[#6366f1]',
    pageLightTextClass: 'text-[#4338ca]',
    pageDarkTextClass: 'text-[#b4b0ff]',
  },
  {
    key: 'defect',
    index: 8,
    label: '有缺陷',
    shortLabel: '有缺陷',
    mark: '✕',
    dotColor: '#a12626',
    barColor: '#dc2626',
    bgColor: '#fde8e8',
    textColor: '#a12626',
    borderColor: '#d06666',
    darkTextColor: '#ffb4b4',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#fde8e8] text-[#a12626] border-[#d06666]',
    darkBadgeClass: 'bg-[#fde8e8] text-[#a12626] border-[#f8b4b4]',
    pageLightTextClass: 'text-[#a12626]',
    pageDarkTextClass: 'text-[#ffb4b4]',
  },
  {
    key: 'retest',
    index: 9,
    label: '待回归',
    shortLabel: '待回归',
    mark: '↶',
    dotColor: '#9a3f00',
    barColor: '#ea580c',
    bgColor: '#ffe2cc',
    textColor: '#9a3f00',
    borderColor: '#f0a766',
    darkTextColor: '#ffbf8c',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#ffe2cc] text-[#9a3f00] border-[#f0a766]',
    darkBadgeClass: 'bg-[#ffe2cc] text-[#9a3f00] border-[#f0a766]',
    pageLightTextClass: 'text-[#9a3f00]',
    pageDarkTextClass: 'text-[#ffbf8c]',
  },
  {
    key: 'regression',
    index: 10,
    label: '回归中',
    shortLabel: '回归中',
    mark: '↺',
    dotColor: '#ffffff',
    barColor: '#be185d',
    bgColor: '#be185d',
    textColor: '#ffffff',
    borderColor: '#be185d',
    darkTextColor: '#ff9fc9',
    isFilled: true,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#be185d] text-white border-[#be185d]',
    darkBadgeClass: 'bg-[#be185d] text-white border-[#ec4899]',
    pageLightTextClass: 'text-[#be185d]',
    pageDarkTextClass: 'text-[#ff9fc9]',
  },
  {
    key: 'accepting',
    index: 11,
    label: '待验收',
    shortLabel: '待验收',
    mark: '◎',
    dotColor: '#0f766e',
    barColor: '#14b8a6',
    bgColor: '#ccfbf1',
    textColor: '#0f766e',
    borderColor: '#5eead4',
    darkTextColor: '#99f6e4',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#ccfbf1] text-[#0f766e] border-[#5eead4]',
    darkBadgeClass: 'bg-[#ccfbf1] text-[#0f766e] border-[#5eead4]',
    pageLightTextClass: 'text-[#0f766e]',
    pageDarkTextClass: 'text-[#99f6e4]',
  },
  {
    key: 'done',
    index: 12,
    label: '已完成',
    shortLabel: '已完成',
    mark: '✓',
    dotColor: '#146335',
    barColor: '#16a34a',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    darkTextColor: '#a3e0b5',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    darkBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    pageLightTextClass: 'text-[#146335]',
    pageDarkTextClass: 'text-[#a3e0b5]',
  },
  {
    key: 'deprecated',
    index: 13,
    label: '已废弃',
    shortLabel: '已废弃',
    mark: '⊘',
    dotColor: '#64748b',
    barColor: '#94a3b8',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
    lightBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    darkBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    pageLightTextClass: 'text-[#5f6670] line-through',
    pageDarkTextClass: 'text-[#aab2bc] line-through',
    separatorBefore: true,
  },
];

export type VersionStatusKey =
  | 'planning'
  | 'dev_ready'
  | 'in_progress'
  | 'ready'
  | 'published'
  | 'deprecated'
  | (string & {});

export interface VersionStatusDef {
  key: VersionStatusKey;
  index: number;
  label: string;
  shortLabel?: string;
  mark: string;
  dotColor: string;
  barColor: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  darkTextColor: string;
  isFilled?: boolean;
  isStrikethrough?: boolean;
  lightBadgeClass: string;
  darkBadgeClass: string;
  separatorBefore?: boolean;
  enabled?: boolean;
  isDefault?: boolean;
}

export const VERSION_STATUSES: VersionStatusDef[] = [
  {
    key: 'planning',
    index: 1,
    label: '规划中',
    shortLabel: '规划中',
    mark: '○',
    dotColor: '#7048a8',
    barColor: '#7c3aed',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    darkTextColor: '#d5b7fa',
    isFilled: false,
    isStrikethrough: false,
    isDefault: true,
    lightBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    darkBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
  },
  {
    key: 'dev_ready',
    index: 2,
    label: '可开发',
    shortLabel: '可开发',
    mark: '◇',
    dotColor: '#006579',
    barColor: '#0891b2',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    darkTextColor: '#90dfec',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    darkBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
  },
  {
    key: 'in_progress',
    index: 3,
    label: '开发中',
    shortLabel: '开发中',
    mark: '↻',
    dotColor: '#ffffff',
    barColor: '#245bd6',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#245bd6] text-white border-[#245bd6]',
    darkBadgeClass: 'bg-[#245bd6] text-white border-[#4b7bec]',
  },
  {
    key: 'ready',
    index: 4,
    label: '待发布',
    shortLabel: '待发布',
    mark: '↑',
    dotColor: '#814400',
    barColor: '#eab308',
    bgColor: '#ffedbd',
    textColor: '#814400',
    borderColor: '#e9ba56',
    darkTextColor: '#f3dc7a',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#ffedbd] text-[#814400] border-[#e9ba56]',
    darkBadgeClass: 'bg-[#ffedbd] text-[#814400] border-[#e9ba56]',
  },
  {
    key: 'published',
    index: 5,
    label: '已发布',
    shortLabel: '已发布',
    mark: '✓',
    dotColor: '#146335',
    barColor: '#16a34a',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    darkTextColor: '#a3e0b5',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    darkBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
  },
  {
    key: 'deprecated',
    index: 6,
    label: '已废弃',
    shortLabel: '已废弃',
    mark: '⊘',
    dotColor: '#64748b',
    barColor: '#94a3b8',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
    lightBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    darkBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    separatorBefore: true,
  },
];

const STATUS_MAP = new Map<string, ReviewStatusDef>(
  REVIEW_STATUSES.map(item => [item.key, item])
);

const VERSION_MAP = new Map<string, VersionStatusDef>(
  VERSION_STATUSES.map(item => [item.key, item])
);

const LEGACY_STATUS_ALIAS: Record<string, string> = {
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
  cancelled: 'deprecated',
};

export function normalizeReviewStatus(raw?: string | null): ReviewStatusKey {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'draft';
  const lower = trimmed.toLowerCase();
  return LEGACY_STATUS_ALIAS[lower] ?? trimmed;
}

function makeFallbackReviewDef(key: string): ReviewStatusDef {
  return {
    key,
    index: 99,
    label: key,
    shortLabel: key,
    mark: '◇',
    dotColor: '#52606b',
    barColor: '#64748b',
    bgColor: '#edf1f4',
    textColor: '#52606b',
    borderColor: '#cbd4dc',
    darkTextColor: '#c3ced8',
    isFilled: false,
    isStrikethrough: false,
    lightBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    darkBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    pageLightTextClass: 'text-[#52606b]',
    pageDarkTextClass: 'text-[#c3ced8]',
  };
}

export function getVersionStatusDef(raw?: string | null): VersionStatusDef {
  const trimmed = (raw ?? 'planning').trim();
  if (!trimmed) return VERSION_STATUSES[0];
  const lower = trimmed.toLowerCase();
  const normalized = lower === 'done' || lower === 'completed' || lower === 'released' ? 'published' : trimmed;
  return (
    VERSION_MAP.get(normalized) ??
    VERSION_MAP.get(normalized.toLowerCase()) ?? {
      ...VERSION_STATUSES[0],
      key: trimmed,
      label: trimmed,
      shortLabel: trimmed,
    }
  );
}

export function getReviewStatusDef(raw?: string | null): ReviewStatusDef {
  const key = normalizeReviewStatus(raw);
  return STATUS_MAP.get(key) ?? STATUS_MAP.get(key.toLowerCase()) ?? makeFallbackReviewDef(key);
}

function mapConfigItemToReviewDef(item: ReviewStatusItemConfig, index: number): ReviewStatusDef {
  const isFilled = Boolean(item.isFilled);
  const isStrikethrough = Boolean(item.isStrikethrough);
  const bgColor = item.bgColor || '#edf1f4';
  const textColor = item.textColor || '#52606b';
  const borderColor = item.borderColor || '#cbd4dc';
  const barColor = item.barColor || (isFilled ? bgColor : '#64748b');
  const darkTextColor = item.darkTextColor || (isFilled ? '#cbd5e1' : textColor);
  const dotColor = isFilled ? '#ffffff' : textColor;
  const strikeCls = isStrikethrough ? ' border-dashed line-through' : '';

  return {
    key: item.key,
    index,
    label: item.label,
    shortLabel: item.shortLabel || item.label,
    mark: item.mark || '○',
    dotColor,
    barColor,
    bgColor,
    textColor,
    borderColor,
    darkTextColor,
    isFilled,
    isStrikethrough,
    separatorBefore: Boolean(item.separatorBefore),
    enabled: item.enabled !== false,
    isDefault: Boolean(item.isDefault),
    lightBadgeClass: strikeCls.trim(),
    darkBadgeClass: strikeCls.trim(),
    pageLightTextClass: isStrikethrough ? 'line-through' : '',
    pageDarkTextClass: isStrikethrough ? 'line-through' : '',
  };
}

export interface ReviewStatusConfigContextValue {
  versionStatuses: ReviewStatusDef[];
  requirementStatuses: ReviewStatusDef[];
  pageStatuses: ReviewStatusDef[];
  dictionaries?: import('@persim/shared').ProjectDictionaries | null;
  getStatusDef: (kind: 'version' | 'requirement' | 'page', raw?: string | null) => ReviewStatusDef;
  normalizeStatusKey: (kind: 'version' | 'requirement' | 'page', raw?: string | null) => string;
}

function buildStatusConfigContextValue(
  configs?: ReviewProjectStatusConfigs | null,
  dictionaries?: import('@persim/shared').ProjectDictionaries | null
): ReviewStatusConfigContextValue {
  const allVersionDefs =
    configs?.version && configs.version.length > 0
      ? configs.version.map((it, idx) => mapConfigItemToReviewDef(it, idx + 1))
      : VERSION_STATUSES.map(v => ({
          ...v,
          shortLabel: v.shortLabel || v.label,
          pageLightTextClass: v.isStrikethrough ? 'line-through' : '',
          pageDarkTextClass: v.isStrikethrough ? 'line-through' : '',
        }));

  const allReqDefs =
    configs?.requirement && configs.requirement.length > 0
      ? configs.requirement.map((it, idx) => mapConfigItemToReviewDef(it, idx + 1))
      : REVIEW_STATUSES;

  const allPageDefs =
    configs?.page && configs.page.length > 0
      ? configs.page.map((it, idx) => mapConfigItemToReviewDef(it, idx + 1))
      : REVIEW_STATUSES;

  const reindexEnabled = (list: ReviewStatusDef[]) => {
    const enabled = list.filter(it => it.enabled !== false);
    const effective = enabled.length > 0 ? enabled : list;
    return effective.map((it, idx) => ({ ...it, index: idx + 1 }));
  };

  const versionStatuses = reindexEnabled(allVersionDefs);
  const requirementStatuses = reindexEnabled(allReqDefs);
  const pageStatuses = reindexEnabled(allPageDefs);

  const buildLookup = (allDefs: ReviewStatusDef[], fallbackMap: Map<string, ReviewStatusDef>) => {
    const byExact = new Map<string, ReviewStatusDef>();
    const byLower = new Map<string, ReviewStatusDef>();
    for (const d of allDefs) {
      byExact.set(d.key, d);
      byLower.set(d.key.toLowerCase(), d);
    }
    return { byExact, byLower, fallbackMap };
  };

  const verLookup = buildLookup(
    allVersionDefs,
    new Map(
      VERSION_STATUSES.map(v => [
        v.key,
        {
          ...v,
          shortLabel: v.shortLabel || v.label,
          pageLightTextClass: v.isStrikethrough ? 'line-through' : '',
          pageDarkTextClass: v.isStrikethrough ? 'line-through' : '',
        },
      ])
    )
  );
  const reqLookup = buildLookup(allReqDefs, STATUS_MAP);
  const pageLookup = buildLookup(allPageDefs, STATUS_MAP);

  const normalizeStatusKey = (
    kind: 'version' | 'requirement' | 'page',
    raw?: string | null
  ): string => {
    const trimmed = (raw ?? '').trim();
    const lookup = kind === 'version' ? verLookup : kind === 'page' ? pageLookup : reqLookup;
    const enabledList =
      kind === 'version'
        ? versionStatuses
        : kind === 'page'
          ? pageStatuses
          : requirementStatuses;
    const defaultItem = enabledList.find(it => it.isDefault) ?? enabledList[0];

    if (!trimmed) {
      return defaultItem?.key ?? (kind === 'version' ? 'planning' : 'draft');
    }
    const exact = lookup.byExact.get(trimmed) ?? lookup.byLower.get(trimmed.toLowerCase());
    if (exact) return exact.key;
    if (kind !== 'version') {
      const aliased = LEGACY_STATUS_ALIAS[trimmed.toLowerCase()];
      if (aliased) return aliased;
    }
    return trimmed;
  };

  const getStatusDef = (
    kind: 'version' | 'requirement' | 'page',
    raw?: string | null
  ): ReviewStatusDef => {
    const lookup = kind === 'version' ? verLookup : kind === 'page' ? pageLookup : reqLookup;
    const norm = normalizeStatusKey(kind, raw);
    return (
      lookup.byExact.get(norm) ??
      lookup.byLower.get(norm.toLowerCase()) ??
      lookup.fallbackMap.get(norm) ??
      lookup.fallbackMap.get(norm.toLowerCase()) ??
      makeFallbackReviewDef(norm)
    );
  };

  return {
    versionStatuses,
    requirementStatuses,
    pageStatuses,
    dictionaries: dictionaries ?? null,
    getStatusDef,
    normalizeStatusKey,
  };
}

const DEFAULT_CONTEXT_VALUE = buildStatusConfigContextValue(null, null);

export const ReviewStatusConfigContext =
  createContext<ReviewStatusConfigContextValue>(DEFAULT_CONTEXT_VALUE);

export function ReviewStatusConfigProvider({
  value,
  dictionaries,
  children,
}: {
  value?: ReviewProjectStatusConfigs | null;
  dictionaries?: import('@persim/shared').ProjectDictionaries | null;
  children: ReactNode;
}) {
  const ctxValue = useMemo(
    () => buildStatusConfigContextValue(value, dictionaries),
    [value, dictionaries]
  );
  return createElement(ReviewStatusConfigContext.Provider, { value: ctxValue }, children);
}

export function useReviewStatusConfig(): ReviewStatusConfigContextValue {
  return useContext(ReviewStatusConfigContext);
}

export interface PriorityMeta {
  key: 'p0' | 'p1' | 'p2' | 'p3';
  label: string;
  lightClass: string;
  darkClass: string;
}

const PRIORITY_MAP: Record<string, PriorityMeta> = {
  p0: {
    key: 'p0',
    label: 'P0',
    lightClass: 'bg-red-50 text-red-700 border-red-200',
    darkClass: 'bg-red-500/25 text-red-200 border-red-400/40',
  },
  p1: {
    key: 'p1',
    label: 'P1',
    lightClass: 'bg-amber-50 text-amber-700 border-amber-200',
    darkClass: 'bg-amber-500/25 text-amber-200 border-amber-400/40',
  },
  p2: {
    key: 'p2',
    label: 'P2',
    lightClass: 'bg-sky-50 text-sky-700 border-sky-200',
    darkClass: 'bg-sky-500/20 text-sky-200 border-sky-400/30',
  },
  p3: {
    key: 'p3',
    label: 'P3',
    lightClass: 'bg-slate-100 text-slate-600 border-slate-200',
    darkClass: 'bg-slate-700/80 text-slate-300 border-slate-600',
  },
};

export function getPriorityMeta(raw?: string | null): PriorityMeta | null {
  const key = (raw ?? '').trim().toLowerCase();
  return PRIORITY_MAP[key] ?? null;
}

export function formatReviewDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export function isMobileEndpointKind(kind?: string | null, name?: string | null): boolean {
  const k = (kind ?? '').trim().toLowerCase();
  if (['mobile', 'miniprogram', 'miniapp', 'mini-program', 'app', 'h5', 'ios', 'android', 'wechat'].includes(k)) {
    return true;
  }
  if (['desktop', 'web', 'pc', 'admin', 'console', 'portal'].includes(k)) {
    return false;
  }
  const n = (name ?? '').toLowerCase();
  if (/(后台|管理|控制台|中控台|大屏|pc|web|运营平台|服务商后台)/.test(n)) {
    return false;
  }
  return /(mobile|app|ios|android|h5|mini|wechat|小程序|移动端|手机|用户端)/.test(n);
}
