import type { RequirementFlowView } from '@persim/shared';
import type { ReviewPage } from './types';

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
