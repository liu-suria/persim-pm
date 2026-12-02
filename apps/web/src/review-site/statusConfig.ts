import { BUILTIN_REVIEW_STATUS_ITEMS, BUILTIN_VERSION_STATUS_ITEMS, REVIEW_STATUS_ALIASES, type StatusItemConfig } from '@persim/shared';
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


type BuiltinBase = Pick<ReviewStatusDef, 'key' | 'label' | 'shortLabel' | 'mark' | 'bgColor' | 'textColor' | 'borderColor' | 'barColor' | 'darkTextColor' | 'isFilled' | 'isStrikethrough' | 'separatorBefore'>;

/** Names, marks and colours of a built-in status come from @persim/shared; this file adds display classes. */
function builtinBase(items: readonly StatusItemConfig[], key: string): BuiltinBase {
  const item = items.find(it => it.key === key);
  if (!item) throw new Error('Unknown built-in status: ' + key);
  return {
    key: item.key,
    label: item.label,
    shortLabel: item.shortLabel || item.label,
    mark: item.mark || '○',
    bgColor: item.bgColor || '#edf1f4',
    textColor: item.textColor || '#52606b',
    borderColor: item.borderColor || '#cbd4dc',
    barColor: item.barColor || '#64748b',
    darkTextColor: item.darkTextColor || item.textColor || '#52606b',
    isFilled: Boolean(item.isFilled),
    isStrikethrough: Boolean(item.isStrikethrough),
    ...(item.separatorBefore ? { separatorBefore: true } : {}),
  };
}
const reviewBase = (key: string) => builtinBase(BUILTIN_REVIEW_STATUS_ITEMS, key);
const versionBase = (key: string) => builtinBase(BUILTIN_VERSION_STATUS_ITEMS, key);

export const REVIEW_STATUSES: ReviewStatusDef[] = [
  {
    ...reviewBase('draft'),
    index: 1,
    dotColor: '#64748b',
    lightBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    darkBadgeClass: 'bg-[#edf1f4] text-[#52606b] border-[#cbd4dc]',
    pageLightTextClass: 'text-[#52606b]',
    pageDarkTextClass: 'text-[#c3ced8]',
  },
  {
    ...reviewBase('organizing'),
    index: 2,
    dotColor: '#7048a8',
    lightBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    darkBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    pageLightTextClass: 'text-[#7048a8]',
    pageDarkTextClass: 'text-[#d5b7fa]',
  },
  {
    ...reviewBase('designing'),
    index: 3,
    dotColor: '#a21caf',
    lightBadgeClass: 'bg-[#fae8ff] text-[#86198f] border-[#e879f9]',
    darkBadgeClass: 'bg-[#fae8ff] text-[#86198f] border-[#e879f9]',
    pageLightTextClass: 'text-[#86198f]',
    pageDarkTextClass: 'text-[#f0abfc]',
  },
  {
    ...reviewBase('ready'),
    index: 4,
    dotColor: '#006579',
    isDefault: true,
    lightBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    darkBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    pageLightTextClass: 'text-[#006579]',
    pageDarkTextClass: 'text-[#90dfec]',
  },
  {
    ...reviewBase('in_progress'),
    index: 5,
    dotColor: '#ffffff',
    lightBadgeClass: 'bg-[#245bd6] text-white border-[#245bd6]',
    darkBadgeClass: 'bg-[#245bd6] text-white border-[#4b7bec]',
    pageLightTextClass: 'text-[#245bd6]',
    pageDarkTextClass: 'text-[#a4c4ff]',
  },
  {
    ...reviewBase('queued'),
    index: 6,
    dotColor: '#854d0e',
    lightBadgeClass: 'bg-[#fff3bf] text-[#6b5200] border-[#e0c24a]',
    darkBadgeClass: 'bg-[#fff3bf] text-[#6b5200] border-[#e0c24a]',
    pageLightTextClass: 'text-[#6b5200]',
    pageDarkTextClass: 'text-[#f3dc7a]',
  },
  {
    ...reviewBase('testing'),
    index: 7,
    dotColor: '#ffffff',
    lightBadgeClass: 'bg-[#4338ca] text-white border-[#4338ca]',
    darkBadgeClass: 'bg-[#4338ca] text-white border-[#6366f1]',
    pageLightTextClass: 'text-[#4338ca]',
    pageDarkTextClass: 'text-[#b4b0ff]',
  },
  {
    ...reviewBase('defect'),
    index: 8,
    dotColor: '#a12626',
    lightBadgeClass: 'bg-[#fde8e8] text-[#a12626] border-[#d06666]',
    darkBadgeClass: 'bg-[#fde8e8] text-[#a12626] border-[#f8b4b4]',
    pageLightTextClass: 'text-[#a12626]',
    pageDarkTextClass: 'text-[#ffb4b4]',
  },
  {
    ...reviewBase('retest'),
    index: 9,
    dotColor: '#9a3f00',
    lightBadgeClass: 'bg-[#ffe2cc] text-[#9a3f00] border-[#f0a766]',
    darkBadgeClass: 'bg-[#ffe2cc] text-[#9a3f00] border-[#f0a766]',
    pageLightTextClass: 'text-[#9a3f00]',
    pageDarkTextClass: 'text-[#ffbf8c]',
  },
  {
    ...reviewBase('regression'),
    index: 10,
    dotColor: '#ffffff',
    lightBadgeClass: 'bg-[#be185d] text-white border-[#be185d]',
    darkBadgeClass: 'bg-[#be185d] text-white border-[#ec4899]',
    pageLightTextClass: 'text-[#be185d]',
    pageDarkTextClass: 'text-[#ff9fc9]',
  },
  {
    ...reviewBase('accepting'),
    index: 11,
    dotColor: '#0f766e',
    lightBadgeClass: 'bg-[#ccfbf1] text-[#0f766e] border-[#5eead4]',
    darkBadgeClass: 'bg-[#ccfbf1] text-[#0f766e] border-[#5eead4]',
    pageLightTextClass: 'text-[#0f766e]',
    pageDarkTextClass: 'text-[#99f6e4]',
  },
  {
    ...reviewBase('done'),
    index: 12,
    dotColor: '#146335',
    lightBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    darkBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    pageLightTextClass: 'text-[#146335]',
    pageDarkTextClass: 'text-[#a3e0b5]',
  },
  {
    ...reviewBase('deprecated'),
    index: 13,
    dotColor: '#64748b',
    lightBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    darkBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    pageLightTextClass: 'text-[#5f6670] line-through',
    pageDarkTextClass: 'text-[#aab2bc] line-through',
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
    ...versionBase('planning'),
    index: 1,
    dotColor: '#7048a8',
    isDefault: true,
    lightBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
    darkBadgeClass: 'bg-[#eee5fb] text-[#7048a8] border-[#c9b0e9]',
  },
  {
    ...versionBase('dev_ready'),
    index: 2,
    dotColor: '#006579',
    lightBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
    darkBadgeClass: 'bg-[#d9f2f8] text-[#006579] border-[#8bcbd9]',
  },
  {
    ...versionBase('in_progress'),
    index: 3,
    dotColor: '#ffffff',
    lightBadgeClass: 'bg-[#245bd6] text-white border-[#245bd6]',
    darkBadgeClass: 'bg-[#245bd6] text-white border-[#4b7bec]',
  },
  {
    ...versionBase('ready'),
    index: 4,
    dotColor: '#814400',
    lightBadgeClass: 'bg-[#ffedbd] text-[#814400] border-[#e9ba56]',
    darkBadgeClass: 'bg-[#ffedbd] text-[#814400] border-[#e9ba56]',
  },
  {
    ...versionBase('published'),
    index: 5,
    dotColor: '#146335',
    lightBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
    darkBadgeClass: 'bg-[#d7f2df] text-[#146335] border-[#83c49b]',
  },
  {
    ...versionBase('deprecated'),
    index: 6,
    dotColor: '#64748b',
    lightBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
    darkBadgeClass: 'bg-[#f1f2f4] text-[#5f6670] border-[#8a919b] border-dashed line-through',
  },
];

const STATUS_MAP = new Map<string, ReviewStatusDef>(
  REVIEW_STATUSES.map(item => [item.key, item])
);

const VERSION_MAP = new Map<string, VersionStatusDef>(
  VERSION_STATUSES.map(item => [item.key, item])
);


export function normalizeReviewStatus(raw?: string | null): ReviewStatusKey {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'draft';
  const lower = trimmed.toLowerCase();
  return REVIEW_STATUS_ALIASES[lower] ?? trimmed;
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
      const aliased = REVIEW_STATUS_ALIASES[trimmed.toLowerCase()];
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
