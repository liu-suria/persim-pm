import { indexById } from '../lib/collections';
import { compareRequirementListOrder } from '@persim/shared';
import { computeVersionProgress, getEndpointLabel, type VersionProgressSummary } from './page-directory';
import { normalizeReviewStatus } from './statusConfig';
import { flowScreens } from './prototype-stage/flow-links';
import type { ReviewEndpoint, ReviewPage, ReviewRequirement, ReviewVersion } from './types';

/**
 * What the review sidebar lists: requirement search (a requirement matches by its own title, code or
 * summary, or by any of its pages), the version-mode sections and the requirement-mode list.
 */
export function matchesRequirementSearch(q: string, r: ReviewRequirement, reqPages: ReviewPage[]): boolean {
  if (!q) return true;
  if (r.title.toLowerCase().includes(q) || (r.code ?? '').toLowerCase().includes(q) || (r.summary ?? '').toLowerCase().includes(q)) {
    return true;
  }
  return reqPages.some(pg =>
    pg.title.toLowerCase().includes(q) ||
    (pg.code ?? '').toLowerCase().includes(q) ||
    (pg.baseCode ?? '').toLowerCase().includes(q) ||
    (pg.legacyCode ?? '').toLowerCase().includes(q) ||
    (pg.menuPath ?? '').toLowerCase().includes(q));
}

export function groupPagesByEndpoint(list: ReviewPage[], endpointById: Map<string, ReviewEndpoint>) {
  const groups = new Map<string, { label: string; pages: ReviewPage[] }>();
  for (const pg of list) {
    const key = pg.endpointId ?? '__none__';
    const existing = groups.get(key);
    if (existing) existing.pages.push(pg);
    else groups.set(key, { label: getEndpointLabel(pg.endpointId, endpointById), pages: [pg] });
  }
  return Array.from(groups.values());
}

interface VersionSection {
  version: ReviewVersion | null;
  reqs: ReviewRequirement[];
  progress: VersionProgressSummary;
}

/** Version mode: one section per project version, then the requirements no version holds. */
export function buildVersionSections(input: {
  versions: ReviewVersion[];
  requirements: ReviewRequirement[];
  pagesByReqId: Map<string, ReviewPage[]>;
  versionFilter: string;
  q: string;
}): VersionSection[] {
  const { versions, requirements, pagesByReqId, versionFilter, q } = input;
  const requirementById = indexById(requirements);
  const matches = (r: ReviewRequirement) => matchesRequirementSearch(q, r, pagesByReqId.get(r.id) ?? []);
  const assigned = new Set<string>();
  const sections: VersionSection[] = [];
  for (const v of versions) {
    for (const rid of v.requirementIds) assigned.add(rid);
    if (versionFilter !== 'all' && versionFilter !== v.id) continue;
    const allBound = v.requirementIds.map(id => requirementById.get(id)).filter((r): r is ReviewRequirement => Boolean(r));
    const bound = allBound.filter(matches).sort(compareRequirementListOrder);
    if (q && bound.length === 0 && !v.code.toLowerCase().includes(q) && !v.title.toLowerCase().includes(q)) continue;
    sections.push({ version: v, reqs: bound, progress: computeVersionProgress(allBound) });
  }
  if (versionFilter === 'all' || versionFilter === '__unassigned__') {
    const unassigned = requirements.filter(r => !assigned.has(r.id)).filter(matches);
    if (unassigned.length > 0) sections.push({ version: null, reqs: unassigned, progress: computeVersionProgress(unassigned) });
  }
  return sections;
}

/**
 * Requirement mode: status and priority filters plus search, pinned first then natural code order.
 * A legacy status alias matches only when no requirement uses the filtered key literally.
 */
export function filterSidebarRequirements(input: {
  requirements: ReviewRequirement[];
  pagesByReqId: Map<string, ReviewPage[]>;
  status: string;
  priority: string;
  q: string;
}): ReviewRequirement[] {
  const { requirements, pagesByReqId, status, priority, q } = input;
  return requirements
    .filter(r => {
      if (status !== 'all') {
        const raw = String(r.status ?? '').trim();
        const exact = raw === status;
        const legacy = !exact &&
          raw.toLowerCase() !== status.toLowerCase() &&
          !requirements.some(other => String(other.status ?? '').trim() === status) &&
          normalizeReviewStatus(raw) === status;
        if (!exact && !legacy) return false;
      }
      if (priority !== 'all' && (r.priority ?? '').toLowerCase() !== priority) return false;
      return matchesRequirementSearch(q, r, pagesByReqId.get(r.id) ?? []);
    })
    .sort(compareRequirementListOrder);
}

/** "分组 · 流程名" titles (group of at most six characters) show the group once as a header and the rest as the name. */
export function splitFlowTitle(raw: string): { group: string; label: string } {
  const parts = raw.split(/\s*[·・]\s*/);
  if (parts.length >= 2 && parts[0].length <= 6) return { group: parts[0], label: parts.slice(1).join(' · ') };
  return { group: '', label: raw };
}

/**
 * A requirement's flows on one endpoint (no endpoint: flows without one), and the endpoint's pages that
 * no such flow shows, at any branch depth.
 */
export function endpointGroupFlows<F extends { requirementId: string; endpointId?: string | null; nodes: Parameters<typeof flowScreens>[0] }>(
  flows: F[], requirementId: string, endpointId: string | null, pages: ReviewPage[],
): { flows: F[]; ungroupedPages: ReviewPage[] } {
  const own = flows.filter(f => f.requirementId === requirementId && (endpointId ? f.endpointId === endpointId : !f.endpointId));
  if (own.length === 0) return { flows: own, ungroupedPages: pages };
  const shown = new Set(own.flatMap(fl => [...flowScreens(fl.nodes).pageIds]));
  return { flows: own, ungroupedPages: pages.filter(pg => !shown.has(pg.id)) };
}

/** "财务/ 报表 /" → "财务 / 报表"; empty paths give no tag. */
export function formatMenuPathTag(menuPath?: string | null): string | undefined {
  return menuPath?.trim() ? menuPath.split('/').map(s => s.trim()).filter(Boolean).join(' / ') : undefined;
}

export interface MenuDirectoryGroup {
  key: string;
  segments: string[];
  pages: ReviewPage[];
}

/**
 * Group standalone pages (e.g. admin desktop pages) by their normalized menu directory path.
 * Drops a trailing segment that duplicates the page title itself (e.g. "推广运营 / 推广订单与分佣" → ["推广运营"]).
 */
export function groupPagesByMenuDirectory(pages: ReviewPage[]): MenuDirectoryGroup[] {
  const groups = new Map<string, MenuDirectoryGroup>();
  for (const pg of pages) {
    const rawSegments = (pg.menuPath ?? '')
      .split('/')
      .map(s => s.trim())
      .filter(Boolean);
    const trimmedTitle = pg.title.trim();
    const segments =
      rawSegments.length > 1 && rawSegments[rawSegments.length - 1] === trimmedTitle
        ? rawSegments.slice(0, -1)
        : rawSegments;
    const key = segments.join(' / ');
    let group = groups.get(key);
    if (!group) {
      group = { key, segments, pages: [] };
      groups.set(key, group);
    }
    group.pages.push(pg);
  }
  return Array.from(groups.values());
}
