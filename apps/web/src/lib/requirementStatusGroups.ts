import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_REVIEW_STATUS_ITEMS,
  BUILTIN_VERSION_STATUS_ITEMS,
  REVIEW_STATUS_ALIASES,
  builtinReviewStatusLabel,
  type StatusItemConfig,
} from '@persim/shared';
import { readStored, writeStored } from './storage';

type StatusGroupTier = 'active' | 'prep' | 'archive';

export interface RequirementStatusGroup<T> {
  key: string;
  label: string;
  dotColor: string;
  tier: StatusGroupTier;
  defaultExpanded: boolean;
  items: T[];
}

/**
 * Action-first status order for the "by requirement" view:
 * 1) Active delivery (in_progress, ready, defect/testing/accepting) — expanded by default
 * 2) Preparation (organizing, designing, draft) — collapsed by default
 * 3) Archive (done, deprecated) — collapsed by default at the bottom
 */
const ACTIVE_STATUS_ORDER = [
  'in_progress',
  'ready',
  'defect',
  'retest',
  'regression',
  'testing',
  'queued',
  'accepting',
] as const;

const PREP_STATUS_ORDER = ['organizing', 'designing', 'draft'] as const;
const ARCHIVE_STATUS_ORDER = ['done', 'deprecated'] as const;

const PREP_SET = new Set<string>(PREP_STATUS_ORDER);
const ARCHIVE_SET = new Set<string>(ARCHIVE_STATUS_ORDER);

const DEFAULT_STATUS_BY_KEY = new Map<string, StatusItemConfig>(
  BUILTIN_REVIEW_STATUS_ITEMS.map((s: StatusItemConfig) => [s.key, s])
);

function normalizeStatusKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'organizing';
  const lower = trimmed.toLowerCase();
  if (DEFAULT_STATUS_BY_KEY.has(lower)) return lower;
  return REVIEW_STATUS_ALIASES[lower] ?? lower;
}

const PRIORITY_RANK: Record<string, number> = {
  p0: 0,
  high: 0,
  p1: 1,
  medium: 1,
  p2: 2,
  low: 2,
  p3: 3,
};

function priorityWeight(priority?: string | null): number {
  const k = String(priority ?? '').trim().toLowerCase();
  return k in PRIORITY_RANK ? PRIORITY_RANK[k] : 9;
}

function compareCodeDesc(a?: string | null, b?: string | null): number {
  return String(b ?? '').localeCompare(String(a ?? ''), undefined, { numeric: true, sensitivity: 'base' });
}

function classifyStatusTier(key: string): StatusGroupTier {
  if (PREP_SET.has(key)) return 'prep';
  if (ARCHIVE_SET.has(key)) return 'archive';
  return 'active';
}

function getStatusGroupOrder(key: string, prepFirst = false): number {
  const ai = ACTIVE_STATUS_ORDER.indexOf(key as (typeof ACTIVE_STATUS_ORDER)[number]);
  const pi = PREP_STATUS_ORDER.indexOf(key as (typeof PREP_STATUS_ORDER)[number]);
  const ri = ARCHIVE_STATUS_ORDER.indexOf(key as (typeof ARCHIVE_STATUS_ORDER)[number]);
  if (prepFirst) {
    if (pi !== -1) return pi;
    if (ai !== -1) return 100 + ai;
    if (ri !== -1) return 200 + ri;
    return 150;
  }
  if (ai !== -1) return ai;
  if (pi !== -1) return 100 + pi;
  if (ri !== -1) return 200 + ri;
  // Custom non-builtin statuses sit at the end of the active tier so they are never hidden
  return 50;
}

interface GroupableRequirement {
  id: string;
  code?: string | null;
  title?: string | null;
  status?: string | null;
  reviewStatus?: string | null;
  priority?: string | null;
  pinned?: boolean | null;
}

export function groupRequirementsByStatus<T extends GroupableRequirement>(
  items: T[],
  options?: {
    customStatuses?: StatusItemConfig[];
    resolveMeta?: (key: string) => { label: string; dotColor: string };
    /** Expand preparation tier (organizing/designing/draft) by default — used in workbench & internal preview. */
    expandPrepByDefault?: boolean;
    /** Internal preview mode: put preparation tier (organizing) first & expanded, collapse ready & done by default. */
    previewMode?: boolean;
  }
): RequirementStatusGroup<T>[] {
  if (items.length === 0) return [];

  const customByKey = new Map<string, StatusItemConfig>(
    (options?.customStatuses ?? []).map((s) => [s.key, s])
  );

  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const raw = String(item.reviewStatus || item.status || '').trim();
    const key = customByKey.has(raw) ? raw : normalizeStatusKey(raw);
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }

  const groups: RequirementStatusGroup<T>[] = Array.from(buckets.entries()).map(([key, list]) => {
    const tier = classifyStatusTier(key);
    const custom = customByKey.get(key);
    const builtin = DEFAULT_STATUS_BY_KEY.get(key);
    const resolved = options?.resolveMeta?.(key);

    const label =
      resolved?.label ||
      custom?.shortLabel ||
      custom?.label ||
      builtin?.shortLabel ||
      builtin?.label ||
      builtinReviewStatusLabel(key);
    const dotColor =
      resolved?.dotColor ||
      custom?.barColor ||
      custom?.textColor ||
      builtin?.barColor ||
      '#64748b';

    const sorted = [...list].sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      if (tier === 'active') {
        const pDiff = priorityWeight(a.priority) - priorityWeight(b.priority);
        if (pDiff !== 0) return pDiff;
      }
      const codeDiff = compareCodeDesc(a.code, b.code);
      if (codeDiff !== 0) return codeDiff;
      return String(a.title ?? '').localeCompare(String(b.title ?? ''), 'zh-CN');
    });

    const defaultExpanded = options?.previewMode
      ? tier === 'prep' || (tier === 'active' && key !== 'ready')
      : tier === 'active' || (Boolean(options?.expandPrepByDefault) && tier === 'prep');

    return {
      key,
      label,
      dotColor,
      tier,
      defaultExpanded,
      items: sorted,
    };
  });

  groups.sort((a, b) => {
    const orderDiff =
      getStatusGroupOrder(a.key, Boolean(options?.previewMode)) -
      getStatusGroupOrder(b.key, Boolean(options?.previewMode));
    if (orderDiff !== 0) return orderDiff;
    return a.key.localeCompare(b.key);
  });

  // Fallback: if all groups are cold (e.g. only organizing or only done), expand the first group
  // so the sidebar never appears completely folded on initial load.
  if (groups.length > 0 && !groups.some((g) => g.defaultExpanded)) {
    groups[0] = { ...groups[0], defaultExpanded: true };
  }

  return groups;
}

function readStoredOverrides(storageKey: string): Record<string, boolean> {
  try {
    const parsed = JSON.parse(readStored(storageKey, 'session') ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeStoredOverrides(storageKey: string, map: Record<string, boolean>): void {
  writeStored(storageKey, Object.keys(map).length === 0 ? null : JSON.stringify(map), 'session');
}

/**
 * Manages expand/collapse state for requirement status groups with:
 * - Default expanded for active tier, collapsed for prep/archive tiers
 * - Automatic temporary expansion when searching or filtering by a specific status
 * - Automatic expansion when a deep-linked/selected requirement enters a collapsed group
 * - Per-project sessionStorage persistence for manual toggles
 */
export function useStatusGroupExpansion<T>(
  scopeKey: string,
  groups: RequirementStatusGroup<T>[],
  opts: {
    forceExpandAll?: boolean;
    activeGroupKey?: string | null;
  } = {}
) {
  const { forceExpandAll = false, activeGroupKey = null } = opts;
  const storageKey = `persim:req-status-groups:v2:${scopeKey}`;
  const [overrides, setOverrides] = useState<Record<string, boolean>>(() =>
    typeof window !== 'undefined' ? readStoredOverrides(storageKey) : {}
  );

  // Reload overrides when switching project / scope
  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setOverrides(typeof window !== 'undefined' ? readStoredOverrides(storageKey) : {});
    }
  }, [scopeKey, storageKey]);

  // Auto-expand the group containing a newly selected / deep-linked requirement
  const prevActiveGroupRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeGroupKey || activeGroupKey === prevActiveGroupRef.current) return;
    prevActiveGroupRef.current = activeGroupKey;
    const grp = groups.find((g) => g.key === activeGroupKey);
    if (!grp) return;
    setOverrides((prev) => {
      const currentlyExpanded = prev[activeGroupKey] ?? grp.defaultExpanded;
      if (currentlyExpanded) return prev;
      const next = { ...prev, [activeGroupKey]: true };
      writeStoredOverrides(storageKey, next);
      return next;
    });
  }, [activeGroupKey, groups, storageKey]);

  const isExpanded = useCallback(
    (group: RequirementStatusGroup<T>): boolean => {
      if (forceExpandAll) return true;
      if (group.key in overrides) return overrides[group.key];
      return group.defaultExpanded;
    },
    [forceExpandAll, overrides]
  );

  const toggleGroup = useCallback(
    (group: RequirementStatusGroup<T>) => {
      setOverrides((prev) => {
        const current = group.key in prev ? prev[group.key] : group.defaultExpanded;
        const next = { ...prev, [group.key]: !current };
        writeStoredOverrides(storageKey, next);
        return next;
      });
    },
    [storageKey]
  );

  const expandAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const g of groups) next[g.key] = true;
    setOverrides(next);
    writeStoredOverrides(storageKey, next);
  }, [groups, storageKey]);

  const resetToActiveOnly = useCallback(() => {
    setOverrides({});
    writeStoredOverrides(storageKey, {});
  }, [storageKey]);

  const allExpanded = useMemo(
    () => groups.length > 0 && groups.every((g) => isExpanded(g)),
    [groups, isExpanded]
  );

  const activeCount = useMemo(
    () => groups.filter((g) => g.tier === 'active').reduce((sum, g) => sum + g.items.length, 0),
    [groups]
  );

  const hasCollapsedDefault = useMemo(
    () => groups.some((g) => !g.defaultExpanded),
    [groups]
  );

  return {
    isExpanded,
    toggleGroup,
    expandAll,
    resetToActiveOnly,
    allExpanded,
    activeCount,
    hasCollapsedDefault,
  };
}

const VERSION_ACTIVE_ORDER = ['in_progress', 'dev_ready', 'ready'] as const;
const VERSION_PREP_ORDER = ['planning'] as const;
const VERSION_ARCHIVE_ORDER = ['published', 'deprecated'] as const;

const VERSION_PREP_SET = new Set<string>(VERSION_PREP_ORDER);
const VERSION_ARCHIVE_SET = new Set<string>(VERSION_ARCHIVE_ORDER);

const DEFAULT_VERSION_STATUS_BY_KEY = new Map<string, StatusItemConfig>(
  BUILTIN_VERSION_STATUS_ITEMS.map((s: StatusItemConfig) => [s.key, s])
);

function getVersionGroupOrder(key: string): number {
  const ai = VERSION_ACTIVE_ORDER.indexOf(key as (typeof VERSION_ACTIVE_ORDER)[number]);
  if (ai !== -1) return ai;
  const pi = VERSION_PREP_ORDER.indexOf(key as (typeof VERSION_PREP_ORDER)[number]);
  if (pi !== -1) return 100 + pi;
  const ri = VERSION_ARCHIVE_ORDER.indexOf(key as (typeof VERSION_ARCHIVE_ORDER)[number]);
  if (ri !== -1) return 200 + ri;
  return 50;
}

export interface GroupableVersionSection<V extends { id: string; status?: string | null; code?: string | null }> {
  version: V | null;
}

/**
 * Groups version sections by version status:
 * - Active (in_progress / dev_ready / ready): expanded by default
 * - Prep (planning): expanded in internal preview, collapsed in formal review
 * - Archive (published / deprecated): collapsed by default at the bottom
 * - Unassigned section (version === null) is returned separately to render at the bottom.
 */
export function groupVersionsByStatus<
  V extends { id: string; status?: string | null; code?: string | null },
  S extends GroupableVersionSection<V>,
>(
  sections: S[],
  options?: {
    customStatuses?: StatusItemConfig[];
    expandPrepByDefault?: boolean;
  }
): { groups: RequirementStatusGroup<S>[]; unassigned: S | null } {
  const customByKey = new Map<string, StatusItemConfig>(
    (options?.customStatuses ?? []).map((s) => [s.key, s])
  );

  let unassigned: S | null = null;
  const buckets = new Map<string, S[]>();
  for (const sec of sections) {
    if (!sec.version) {
      unassigned = sec;
      continue;
    }
    const raw = String(sec.version.status ?? '').trim().toLowerCase();
    const key = customByKey.has(raw)
      ? raw
      : DEFAULT_VERSION_STATUS_BY_KEY.has(raw)
        ? raw
        : raw === 'released' || raw === 'done'
          ? 'published'
          : raw || 'planning';
    const list = buckets.get(key);
    if (list) list.push(sec);
    else buckets.set(key, [sec]);
  }

  const groups: RequirementStatusGroup<S>[] = Array.from(buckets.entries()).map(([key, list]) => {
    const tier: StatusGroupTier = VERSION_PREP_SET.has(key)
      ? 'prep'
      : VERSION_ARCHIVE_SET.has(key)
        ? 'archive'
        : 'active';
    const custom = customByKey.get(key);
    const builtin = DEFAULT_VERSION_STATUS_BY_KEY.get(key);
    const label = custom?.shortLabel || custom?.label || builtin?.shortLabel || builtin?.label || key;
    const dotColor = custom?.barColor || custom?.textColor || builtin?.barColor || '#64748b';

    return {
      key,
      label,
      dotColor,
      tier,
      defaultExpanded: tier === 'active' || (Boolean(options?.expandPrepByDefault) && tier === 'prep'),
      items: list,
    };
  });

  groups.sort((a, b) => {
    const diff = getVersionGroupOrder(a.key) - getVersionGroupOrder(b.key);
    if (diff !== 0) return diff;
    return a.key.localeCompare(b.key);
  });

  if (groups.length > 0 && !groups.some((g) => g.defaultExpanded)) {
    groups[0] = { ...groups[0], defaultExpanded: true };
  }

  return { groups, unassigned };
}
