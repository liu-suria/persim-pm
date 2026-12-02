import type { PageGraphEdge, PageGraphNode } from '../../lib/api';

/** The page graph's display rules: which nodes a filter keeps, a node's neighbours, and its columns. */

export type HealthFilter = 'all' | 'orphan' | 'dead_end' | 'unfiled' | 'broken';

const UNGROUPED = '未分组页面';

/** Nodes passing the health filter and matching the query on code, title, menu, requirement or endpoint. */
export function filterGraphNodes(
  nodes: PageGraphNode[],
  query: string,
  health: HealthFilter,
  brokenSourceIds: ReadonlySet<string>
): PageGraphNode[] {
  const q = query.trim().toLowerCase();
  return nodes.filter((node) => {
    if (health === 'orphan' && !node.isOrphan) return false;
    if (health === 'dead_end' && !node.isDeadEnd) return false;
    if (health === 'unfiled' && !node.isUnfiled) return false;
    if (health === 'broken' && !brokenSourceIds.has(node.id)) return false;
    if (!q) return true;
    return [node.code, node.title, node.menuPath, node.requirementCode, node.endpointName]
      .some((field) => field.toLowerCase().includes(q));
  });
}

/**
 * Links into and out of `node`. An incoming link may still point at the page's canonical key
 * when its target page id is not resolved yet.
 */
export function graphNeighbours(edges: PageGraphEdge[], node: PageGraphNode | null) {
  if (!node) return { upstream: [], downstream: [], upstreamIds: new Set<string>(), downstreamIds: new Set<string>() };
  const upstream = edges.filter(
    (e) =>
      e.sourcePageId !== node.id &&
      (e.targetPageId === node.id || (!e.targetPageId && Boolean(e.targetCanonicalKey) && e.targetCanonicalKey === node.canonicalKey))
  );
  const downstream = edges.filter((e) => e.sourcePageId === node.id);
  return {
    upstream,
    downstream,
    upstreamIds: new Set(upstream.map((e) => e.sourcePageId)),
    downstreamIds: new Set(downstream.map((e) => e.targetPageId).filter((id): id is string => Boolean(id))),
  };
}

export interface GraphColumn {
  key: string;
  endpointId: string | null;
  endpointName: string;
  endpointKind: string;
  brandColor: string;
  totalCount: number;
  /** Menu directories in name order, ungrouped pages last. */
  sortedGroups: Array<[string, PageGraphNode[]]>;
}

/** One column per endpoint in the given endpoint order (unassigned last), grouped by menu directory. */
export function graphColumns(
  nodes: PageGraphNode[],
  endpoints: Array<{ id: string; name: string; kind?: string; brandColor?: string }>
): GraphColumn[] {
  const order = new Map(endpoints.map((ep, idx) => [ep.id, idx]));
  const columns = new Map<string, Omit<GraphColumn, 'sortedGroups'> & { groups: Map<string, PageGraphNode[]> }>();
  for (const node of nodes) {
    const key = node.endpointId ?? '__unassigned__';
    let col = columns.get(key);
    if (!col) {
      const meta = node.endpointId ? endpoints.find((e) => e.id === node.endpointId) : undefined;
      col = {
        key,
        endpointId: node.endpointId,
        endpointName: meta?.name || node.endpointName || '未分配产品端',
        endpointKind: meta?.kind || node.endpointKind || 'desktop',
        brandColor: meta?.brandColor || '#D95D39',
        groups: new Map(),
        totalCount: 0,
      };
      columns.set(key, col);
    }
    const dir = (node.menuPath || '').trim() || UNGROUPED;
    col.groups.set(dir, [...(col.groups.get(dir) ?? []), node]);
    col.totalCount += 1;
  }
  return [...columns.values()]
    .sort((a, b) => {
      if (a.endpointId === null) return 1;
      if (b.endpointId === null) return -1;
      return (order.get(a.endpointId) ?? 999) - (order.get(b.endpointId) ?? 999);
    })
    .map(({ groups, ...col }) => ({
      ...col,
      sortedGroups: [...groups.entries()].sort(([a], [b]) => {
        if (a === UNGROUPED) return 1;
        if (b === UNGROUPED) return -1;
        return a.localeCompare(b, 'zh-CN');
      }),
    }));
}
