import type { RequirementFlowView } from '@persim/shared';
import type { ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion } from './types';
import { byNewestConfirmation } from '../lib/milestones';

export function computeUniqueLogicalPages(pages: ReviewPage[]): ReviewPage[] {
  const byKey = new Map<string, ReviewPage>();
  for (const pg of pages) {
    const key = `${pg.endpointId ?? '__none__'}::${(pg.code || pg.title || pg.id).trim().toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, pg);
    } else {
      const prevTime = new Date(prev.updatedAt || prev.confirmedAt || 0).getTime();
      const nextTime = new Date(pg.updatedAt || pg.confirmedAt || 0).getTime();
      if (nextTime >= prevTime) byKey.set(key, pg);
    }
  }
  return Array.from(byKey.values());
}

export function computeHomeFlowStats(
  requirementFlows: RequirementFlowView[],
  uniqueLogicalPages: ReviewPage[]
): { uniqueFlows: number; nonFlowPages: number } {
  const flowKeys = new Set<string>();
  const flowEpIds = new Set<string>();
  for (const f of requirementFlows) {
    flowKeys.add(f.projectFlowId || `${f.endpointId || ''}:${f.title}`);
    if (f.endpointId) flowEpIds.add(f.endpointId);
  }
  const nonFlowPages = uniqueLogicalPages.filter(
    p => !p.endpointId || !flowEpIds.has(p.endpointId)
  ).length;
  return { uniqueFlows: flowKeys.size, nonFlowPages };
}

type StatusDefLike = {
  key: string;
  label: string;
  barColor: string;
  bgColor: string;
  textColor: string;
  isFilled?: boolean;
  isStrikethrough?: boolean;
};

/** Reads a requirement's status in the project's own status set. */
type StatusLookup<D extends StatusDefLike> = {
  normalizeStatusKey: (kind: 'requirement', raw?: string | null) => string;
  getStatusDef: (kind: 'requirement', raw?: string | null) => D;
};

/** Done and still-active requirement counts (deprecated and struck-through statuses are neither). */
export function countRequirementProgress<D extends StatusDefLike>(requirements: ReviewRequirement[], statuses: StatusLookup<D>) {
  let done = 0;
  let active = 0;
  for (const r of requirements) {
    const st = statuses.normalizeStatusKey('requirement', r.status);
    const def = statuses.getStatusDef('requirement', st);
    if (st === 'done') done += 1;
    else if (st !== 'deprecated' && !def.isStrikethrough) active += 1;
  }
  return { done, active };
}

/** Versions each requirement is bound to, keyed by requirement id. */
export function groupVersionsByRequirement(versions: ReviewVersion[]): Map<string, ReviewVersion[]> {
  const map = new Map<string, ReviewVersion[]>();
  for (const v of versions) {
    for (const reqId of v.requirementIds ?? []) {
      const list = map.get(reqId) ?? [];
      list.push(v);
      map.set(reqId, list);
    }
  }
  return map;
}

/** The most recently confirmed milestone of each entity. */
export function latestMilestoneByEntity(milestones: ReviewMilestone[]): Map<string, ReviewMilestone> {
  const map = new Map<string, ReviewMilestone>();
  for (const ms of [...milestones].sort(byNewestConfirmation)) {
    if (!map.has(ms.entityId)) map.set(ms.entityId, ms);
  }
  return map;
}

/**
 * Status summary of the requirements in the shown version (all requirements when there is none): counts per
 * status, the progress bar segments (configured statuses plus any unknown ones in use), and the summary chips —
 * the built-in five groups, or the first six configured statuses when the project uses its own status set.
 */
export function computeVersionStats<D extends StatusDefLike>({ activeVersion, requirements, pages, requirementStatuses, builtinStatusKeys, statuses }: {
  activeVersion: ReviewVersion | null;
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementStatuses: D[];
  builtinStatusKeys: string[];
  statuses: StatusLookup<D>;
}) {
  const { getStatusDef, normalizeStatusKey } = statuses;
  const boundIds = new Set(activeVersion?.requirementIds ?? []);
  const latestReqs = activeVersion ? requirements.filter(r => boundIds.has(r.id)) : requirements;
  const latestReqIds = new Set(latestReqs.map(r => r.id));
  const latestPages = pages.filter(p => latestReqIds.has(p.requirementId));

  const statusCounts = new Map<string, number>();
  for (const r of latestReqs) {
    const key = normalizeStatusKey('requirement', r.status);
    statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
  }

  const baseKeys = new Set(requirementStatuses.map(st => st.key));
  const barSegments = [...requirementStatuses];
  for (const [k, cnt] of statusCounts.entries()) {
    if (!baseKeys.has(k) && cnt > 0) barSegments.push(getStatusDef('requirement', k));
  }

  const isCustomKeySet = requirementStatuses.map(s => s.key).join(',') !== builtinStatusKeys.join(',');
  const count = (key: string) => statusCounts.get(key) ?? 0;
  const testingCount = count('queued') + count('testing') + count('retest') + count('regression');

  const summaryCards = isCustomKeySet
    ? requirementStatuses
        .filter(st => !st.isStrikethrough || count(st.key) > 0)
        .slice(0, 6)
        .map(st => ({ key: st.key, label: st.label, count: count(st.key), color: st.isFilled ? st.bgColor : st.textColor }))
    : [
        { key: 'ready', label: getStatusDef('requirement', 'ready').label, count: count('ready'), color: getStatusDef('requirement', 'ready').textColor },
        { key: 'in_progress', label: getStatusDef('requirement', 'in_progress').label, count: count('in_progress'), color: getStatusDef('requirement', 'in_progress').bgColor },
        { key: 'testing', label: '测试/回归', count: testingCount, color: getStatusDef('requirement', 'testing').bgColor },
        { key: 'defect', label: getStatusDef('requirement', 'defect').label, count: count('defect'), color: getStatusDef('requirement', 'defect').textColor },
        { key: 'done', label: getStatusDef('requirement', 'done').label, count: count('done'), color: getStatusDef('requirement', 'done').textColor },
      ];

  return { latestReqs, latestPages, statusCounts, barSegments, summaryCards };
}

export type TimelineFilter = 'all' | 'active' | 'done';

/**
 * Requirement update records: filtered by status group and by a search over the requirement's code, title and
 * summary and its pages' codes and titles; newest update (or confirmation) first, then by code descending.
 */
export function filterTimelineRecords<D extends StatusDefLike>({ requirements, pagesByReqId, filter, search, statuses }: {
  requirements: ReviewRequirement[];
  pagesByReqId: Map<string, ReviewPage[]>;
  filter: TimelineFilter;
  search: string;
  statuses: StatusLookup<D>;
}): ReviewRequirement[] {
  const q = search.trim().toLowerCase();
  return [...requirements]
    .filter(r => {
      const st = statuses.normalizeStatusKey('requirement', r.status);
      const def = statuses.getStatusDef('requirement', st);
      if (filter === 'done' && st !== 'done') return false;
      if (filter === 'active' && (st === 'done' || st === 'deprecated' || def.isStrikethrough)) return false;
      if (!q) return true;
      const matchReq =
        (r.code ?? '').toLowerCase().includes(q) ||
        (r.title ?? '').toLowerCase().includes(q) ||
        (r.summary ?? '').toLowerCase().includes(q);
      return matchReq || (pagesByReqId.get(r.id) ?? []).some(
        p => (p.code ?? '').toLowerCase().includes(q) || (p.title ?? '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const ta = new Date(a.updatedAt || a.confirmedAt || 0).getTime();
      const tb = new Date(b.updatedAt || b.confirmedAt || 0).getTime();
      if (tb !== ta) return tb - ta;
      return (b.code || '').localeCompare(a.code || '');
    });
}
