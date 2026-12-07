/** Review-site page directory: groups pages by endpoint and menu path, dedupes versions, and sums version progress. */
import { indexById } from '../lib/collections';
import { normalizeReviewStatus } from './statusConfig';
import type { ReviewEndpoint, ReviewPage, ReviewRequirement } from './types';

export interface SidebarFilters {
  version: string; // 'all' or version id or '__unassigned__'
  status: string;
  priority: string;
  endpointId: string;
  search: string;
}

interface PageDirectoryItem {
  latest: ReviewPage;
  allInstances: ReviewPage[];
  relatedReqCodes: string[];
  versionCount: number;
}

export interface PageMenuTreeNode {
  key: string;
  name: string;
  fullPath: string;
  children: PageMenuTreeNode[];
  items: PageDirectoryItem[];
  totalCount: number;
}

export interface EndpointPageDirectoryGroup {
  endpointId: string;
  label: string;
  items: PageDirectoryItem[];
  tree: PageMenuTreeNode[];
}

export function getEndpointLabel(
  endpointId: string | null | undefined,
  endpointById: Map<string, ReviewEndpoint>
): string {
  if (!endpointId) return '通用端';
  return endpointById.get(endpointId)?.name ?? '未分组端';
}

export interface VersionProgressSummary {
  total: number;
  done: number;
  inProgress: number;
  ready: number;
  todo: number;
  donePct: number;
  inProgressPct: number;
}

function classifyLiveRequirementStatus(raw?: string | null): 'done' | 'in_progress' | 'ready' | 'other' {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'other';
  const lower = trimmed.toLowerCase();
  const normalized = normalizeReviewStatus(trimmed);
  if (
    trimmed === '已完成' ||
    lower === 'done' ||
    lower === 'completed' ||
    lower === 'shipped' ||
    lower === 'released' ||
    normalized === 'done'
  ) {
    return 'done';
  }
  if (
    trimmed === '开发中' ||
    trimmed === '测试中' ||
    lower === 'in_progress' ||
    lower === 'in_dev' ||
    lower === 'developing' ||
    lower === 'testing' ||
    normalized === 'in_progress' ||
    normalized === 'testing'
  ) {
    return 'in_progress';
  }
  if (
    trimmed === '可开发' ||
    lower === 'ready' ||
    lower === 'confirmed' ||
    lower === 'approved' ||
    normalized === 'ready'
  ) {
    return 'ready';
  }
  return 'other';
}

export function computeVersionProgress(reqs: Array<{ reviewStatus?: string | null; status?: string | null }>): VersionProgressSummary {
  const total = reqs.length;
  let done = 0;
  let inProgress = 0;
  let ready = 0;
  for (const r of reqs) {
    const rawStatus = r.reviewStatus || r.status;
    const bucket = classifyLiveRequirementStatus(rawStatus);
    if (bucket === 'done') done += 1;
    else if (bucket === 'in_progress') inProgress += 1;
    else if (bucket === 'ready') ready += 1;
  }
  const donePct = total > 0 ? Math.round((done / total) * 100) : 0;
  const inProgressPct = total > 0 ? Math.round((inProgress / total) * 100) : 0;
  return { total, done, inProgress, ready, todo: total - done - inProgress, donePct, inProgressPct };
}

export function normalizePageDedupeKey(pg: ReviewPage): string {
  const ep = pg.endpointId ?? '__none__';
  const ck = (pg.canonicalKey ?? '').trim().toLowerCase();
  if (ck) {
    return `${ep}::ck::${ck}`;
  }
  const code = (pg.code ?? '').trim().toLowerCase();
  const title = (pg.title ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (code && !/^pg-\d+$/.test(code)) {
    return `${ep}::code::${code}`;
  }
  return `${ep}::title::${title || pg.id}`;
}

export function comparePageVersionsDesc(
  a: ReviewPage,
  b: ReviewPage,
  requirementById: Map<string, ReviewRequirement>
): number {
  const aTime = new Date(a.updatedAt || a.confirmedAt || 0).getTime();
  const bTime = new Date(b.updatedAt || b.confirmedAt || 0).getTime();
  if (bTime !== aTime) return bTime - aTime;
  if (b.confirmedVersion !== a.confirmedVersion) return b.confirmedVersion - a.confirmedVersion;
  const aReqCode = requirementById.get(a.requirementId)?.code || '';
  const bReqCode = requirementById.get(b.requirementId)?.code || '';
  return bReqCode.localeCompare(aReqCode, 'en', { numeric: true });
}

function resolveFolderSegments(pg: ReviewPage): string[] {
  const raw = (pg.menuPath ?? '')
    .split('/')
    .map(s => s.trim())
    .filter(Boolean);
  if (raw.length === 0) return ['其他页面'];
  if (raw.length > 1 && raw[raw.length - 1] === (pg.title ?? '').trim()) {
    return raw.slice(0, -1);
  }
  return raw;
}

function buildMenuTreeForEndpoint(
  epKey: string,
  items: PageDirectoryItem[]
): PageMenuTreeNode[] {
  interface MutableNode {
    key: string;
    name: string;
    fullPath: string;
    childrenMap: Map<string, MutableNode>;
    items: PageDirectoryItem[];
  }

  const rootMap = new Map<string, MutableNode>();

  for (const item of items) {
    const segments = resolveFolderSegments(item.latest);
    let currentMap = rootMap;
    let currentPath = '';
    let targetNode: MutableNode | null = null;

    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let node = currentMap.get(seg);
      if (!node) {
        node = {
          key: `${epKey}::${currentPath}`,
          name: seg,
          fullPath: currentPath,
          childrenMap: new Map<string, MutableNode>(),
          items: [],
        };
        currentMap.set(seg, node);
      }
      targetNode = node;
      currentMap = node.childrenMap;
    }

    if (targetNode) {
      targetNode.items.push(item);
    }
  }

  const finalize = (map: Map<string, MutableNode>): PageMenuTreeNode[] => {
    const list: PageMenuTreeNode[] = [];
    for (const node of map.values()) {
      const children = finalize(node.childrenMap);
      const childTotal = children.reduce((sum, c) => sum + c.totalCount, 0);
      list.push({
        key: node.key,
        name: node.name,
        fullPath: node.fullPath,
        children,
        items: node.items,
        totalCount: node.items.length + childTotal,
      });
    }
    list.sort((a, b) => {
      if (a.name === '其他页面' && b.name !== '其他页面') return 1;
      if (b.name === '其他页面' && a.name !== '其他页面') return -1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });
    return list;
  };

  return finalize(rootMap);
}

/**
 * Pages shown on the review site. A release carries only confirmed content, so a confirmed prototype
 * can be published while its requirement's PRD is not. A requirement-scoped link narrows pages to its
 * requirements; pages whose requirement is not in the release were already scoped by the server.
 */
export function scopePagesToRequirements<P extends { requirementId: string }>(
  pages: P[],
  scopedRequirements: Array<{ id: string }>,
  allRequirements: Array<{ id: string }>
): P[] {
  if (scopedRequirements === allRequirements) return pages;
  const scoped = new Set(scopedRequirements.map(r => r.id));
  const published = new Set(allRequirements.map(r => r.id));
  return pages.filter(pg => scoped.has(pg.requirementId) || !published.has(pg.requirementId));
}

export function buildPageDirectory(
  pages: ReviewPage[],
  requirements: ReviewRequirement[],
  endpoints: ReviewEndpoint[],
  filters: SidebarFilters
): EndpointPageDirectoryGroup[] {
  const requirementById = indexById(requirements);
  const endpointById = indexById(endpoints);
  const q = filters.search.trim().toLowerCase();

  // Deduplicate by (endpointId, canonicalKey | code | title), keeping allInstances sorted newest first
  const groupedInstances = new Map<string, ReviewPage[]>();
  for (const pg of pages) {
    const key = normalizePageDedupeKey(pg);
    const list = groupedInstances.get(key);
    if (list) {
      list.push(pg);
    } else {
      groupedInstances.set(key, [pg]);
    }
  }

  const byEp = new Map<
    string,
    {
      endpointId: string;
      label: string;
      items: PageDirectoryItem[];
    }
  >();

  for (const instances of groupedInstances.values()) {
    const sorted = [...instances].sort((a, b) =>
      comparePageVersionsDesc(a, b, requirementById)
    );
    const latest = sorted[0];
    if (!latest) continue;

    const relatedReqCodes: string[] = [];
    for (const inst of sorted) {
      const reqCode = requirementById.get(inst.requirementId)?.code || '';
      if (reqCode && !relatedReqCodes.includes(reqCode)) {
        relatedReqCodes.push(reqCode);
      }
    }

    if (filters.endpointId !== 'all' && latest.endpointId !== filters.endpointId) continue;
    if (filters.status !== 'all' && normalizeReviewStatus(latest.status) !== filters.status) continue;
    if (
      q &&
      !latest.title.toLowerCase().includes(q) &&
      !(latest.code ?? '').toLowerCase().includes(q) &&
      !(latest.baseCode ?? '').toLowerCase().includes(q) &&
      !(latest.legacyCode ?? '').toLowerCase().includes(q) &&
      !(latest.menuPath ?? '').toLowerCase().includes(q) &&
      !sorted.some(page => {
        const r = requirementById.get(page.requirementId);
        return (
          r?.code.toLowerCase().includes(q) ||
          r?.title.toLowerCase().includes(q) ||
          (page.code ?? '').toLowerCase().includes(q) ||
          (page.legacyCode ?? '').toLowerCase().includes(q) ||
          (page.menuPath ?? '').toLowerCase().includes(q)
        );
      })
    ) {
      continue;
    }

    const entry: PageDirectoryItem = {
      latest,
      allInstances: instances,
      relatedReqCodes,
      versionCount: instances.length,
    };

    const epKey = latest.endpointId ?? '__none__';
    const label = getEndpointLabel(latest.endpointId, endpointById);
    const bucket = byEp.get(epKey);
    if (bucket) {
      bucket.items.push(entry);
    } else {
      byEp.set(epKey, { endpointId: epKey, label, items: [entry] });
    }
  }

  const endpointOrder = new Map(endpoints.map((ep, idx) => [ep.id, idx]));

  return Array.from(byEp.values())
    .sort((a, b) => (endpointOrder.get(a.endpointId) ?? 9999) - (endpointOrder.get(b.endpointId) ?? 9999))
    .map(group => ({
      endpointId: group.endpointId,
      label: group.label,
      items: group.items,
      tree: buildMenuTreeForEndpoint(group.endpointId, group.items),
    }));
}

export function groupPagesByRequirement(pages: ReviewPage[]) {
  const map = new Map<string, ReviewPage[]>();
  for (const page of pages) {
    const group = map.get(page.requirementId);
    if (group) group.push(page);
    else map.set(page.requirementId, [page]);
  }
  return map;
}
