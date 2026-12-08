import type { FlowNodeView, RequirementFlowView } from '@persim/shared';
import { indexById } from '../../lib/collections';

export interface ResolvedFlowJump {
  id: string;
  targetFlow: RequirementFlowView;
  triggerLabel: string;
  source: 'explicit' | 'auto';
  crossEndpoint: boolean;
}

export interface FlowUpstreamLink {
  sourceFlow: RequirementFlowView;
  sourceNodeId: string;
  sourcePageId: string;
  sourceStepIndex: number;
  sourcePageTitle: string;
  sourcePageCode: string;
  triggerLabel: string;
  crossEndpoint: boolean;
  source: 'explicit' | 'auto';
}

/**
 * Pure flow-to-flow link resolver:
 * 1. Explicit jumps configured on branch nodes (`branch.targetFlowId`)
 * 2. Auto-discovered shared-page handoffs (another flow whose first step starts on this page)
 * 3. Upstream flows that lead into `activeFlow`
 */
export function resolveFlowGraphLinks(
  activeFlow: RequirementFlowView,
  allFlows: RequirementFlowView[]
): {
  upstreamLinks: FlowUpstreamLink[];
  jumpsByNodeId: Map<string, ResolvedFlowJump[]>;
  trailingNextFlows: ResolvedFlowJump[];
} {
  // Flow-to-flow jumps are strictly scoped to the same endpoint (different apps do not navigate to each other).
  const sameEndpointFlows = allFlows.filter(
    f => !activeFlow.endpointId || !f.endpointId || f.endpointId === activeFlow.endpointId
  );
  const flowById = indexById(sameEndpointFlows);
  const jumpsByNodeId = new Map<string, ResolvedFlowJump[]>();
  const flatActiveNodes = flattenFlowNodes(activeFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
  const firstPageNode = flatActiveNodes.find(n => Boolean(n.pageId && n.page)) ?? null;
  const firstPageId = firstPageNode?.pageId ?? null;
  const pageNodes = flatActiveNodes.filter(n => Boolean(n.pageId && n.page));
  const lastNode = pageNodes[pageNodes.length - 1] ?? null;

  // 1. Outgoing jumps per step (both main spine and branch pages; explicit + auto-discovered shared-page starts)
  for (const node of flatActiveNodes) {
    const list: ResolvedFlowJump[] = [];
    const seenTargetIds = new Set<string>();

    // Explicit jumps on branch rows (branch.targetFlowId)
    for (const br of node.branches) {
      if (!br.targetFlowId || br.targetFlowId === activeFlow.id) continue;
      const target = flowById.get(br.targetFlowId);
      if (!target || seenTargetIds.has(target.id)) continue;
      seenTargetIds.add(target.id);
      list.push({
        id: `exp:${br.id}`,
        targetFlow: target,
        triggerLabel: br.triggerLabel || '跳转流程',
        source: 'explicit',
        crossEndpoint: Boolean(
          activeFlow.endpointId && target.endpointId && activeFlow.endpointId !== target.endpointId
        ),
      });
    }

    // Explicit jump directly on main node if present
    if (node.targetFlowId && node.targetFlowId !== activeFlow.id) {
      const target = flowById.get(node.targetFlowId);
      if (target && !seenTargetIds.has(target.id)) {
        seenTargetIds.add(target.id);
        list.push({
          id: `exp:${node.id}`,
          targetFlow: target,
          triggerLabel: '接续流程',
          source: 'explicit',
          crossEndpoint: Boolean(
            activeFlow.endpointId && target.endpointId && activeFlow.endpointId !== target.endpointId
          ),
        });
      }
    }

    // Auto-discovered shared-page handoff: any other same-endpoint flow starting on this step's page
    if (node.pageId) {
      for (const other of sameEndpointFlows) {
        if (other.id === activeFlow.id || seenTargetIds.has(other.id)) continue;
        const otherFirst = other.nodes.find(n => Boolean(n.pageId));
        if (!otherFirst || otherFirst.pageId !== node.pageId) continue;
        seenTargetIds.add(other.id);
        list.push({
          id: `auto:${node.id}:${other.id}`,
          targetFlow: other,
          triggerLabel: other.nodes[1]?.triggerLabel || '同页进入',
          source: 'auto',
          crossEndpoint: Boolean(
            activeFlow.endpointId && other.endpointId && activeFlow.endpointId !== other.endpointId
          ),
        });
      }
    }

    if (list.length > 0) {
      jumpsByNodeId.set(node.id, list);
    }
  }

  // Promote ALL outgoing jumps on the LAST step into right-side dashed branch portals
  // so they sit right beside the last phone frame, immediately visible above the fold!
  let trailingNextFlows: ResolvedFlowJump[] = [];
  if (lastNode) {
    const lastJumps = jumpsByNodeId.get(lastNode.id) ?? [];
    if (lastJumps.length > 0) {
      trailingNextFlows = lastJumps;
      jumpsByNodeId.delete(lastNode.id);
    }
  }

  // 2. Upstream flows pointing into activeFlow (explicit or ending on activeFlow's first page)
  // Deduplicate by projectFlowId (preferring newest version) so e.g. `← F-C-01 #2` never appears twice.
  const upstreamByKey = new Map<string, FlowUpstreamLink>();
  const sortedCandidates = [...sameEndpointFlows].sort(
    (a, b) => (b.flowVersionNum ?? 1) - (a.flowVersionNum ?? 1) || b.createdAt.localeCompare(a.createdAt)
  );
  for (const other of sortedCandidates) {
    if (other.id === activeFlow.id) continue;
    const dedupKey = other.projectFlowId ? `pf:${other.projectFlowId}` : `rf:${other.id}`;
    if (upstreamByKey.has(dedupKey)) continue;
    const crossEndpoint = Boolean(
      activeFlow.endpointId && other.endpointId && activeFlow.endpointId !== other.endpointId
    );
    let explicitHit: { node: FlowNodeView; index: number; triggerLabel: string } | null = null;
    for (let i = 0; i < other.nodes.length; i++) {
      const n = other.nodes[i];
      if (n.targetFlowId === activeFlow.id) {
        explicitHit = { node: n, index: i, triggerLabel: n.triggerLabel || '接续进入' };
        break;
      }
      const hitBr = n.branches.find(b => b.targetFlowId === activeFlow.id);
      if (hitBr) {
        explicitHit = { node: n, index: i, triggerLabel: hitBr.triggerLabel || '跳转进入' };
        break;
      }
    }
    if (explicitHit && explicitHit.node.pageId && explicitHit.node.page) {
      upstreamByKey.set(dedupKey, {
        sourceFlow: other,
        sourceNodeId: explicitHit.node.id,
        sourcePageId: explicitHit.node.pageId,
        sourceStepIndex: explicitHit.index,
        sourcePageTitle: explicitHit.node.page.title,
        sourcePageCode: explicitHit.node.page.code,
        triggerLabel: explicitHit.triggerLabel,
        crossEndpoint,
        source: 'explicit',
      });
      continue;
    }
    if (firstPageId) {
      const otherPageNodes = other.nodes.filter(n => Boolean(n.pageId && n.page));
      const lastIdx = otherPageNodes.length - 1;
      const otherLast = otherPageNodes[lastIdx];
      if (otherLast && otherLast.pageId && otherLast.page && otherLast.pageId === firstPageId && otherPageNodes.length > 1) {
        upstreamByKey.set(dedupKey, {
          sourceFlow: other,
          sourceNodeId: otherLast.id,
          sourcePageId: otherLast.pageId,
          sourceStepIndex: lastIdx,
          sourcePageTitle: otherLast.page.title,
          sourcePageCode: otherLast.page.code,
          triggerLabel: '同页衔接',
          crossEndpoint,
          source: 'auto',
        });
      }
    }
  }
  const upstreamLinks = Array.from(upstreamByKey.values());

  return { upstreamLinks, jumpsByNodeId, trailingNextFlows };
}

/** Recursively flattens a flow's node tree (root steps + arbitrary-depth branches). */
/**
 * What a flow offers as screens, at every branch depth: its page ids, how many screens it has,
 * and the screen to open first (the first top-level page, else the first page found deeper).
 * Entry and decision nodes have no page and are skipped.
 */
export function flowScreens(nodes: FlowNodeView[]) {
  const pages = flattenFlowNodes(nodes).filter((n) => Boolean(n.pageId));
  return {
    pageIds: new Set(pages.map((n) => n.pageId as string)),
    count: pages.length,
    first: nodes.find((n) => Boolean(n.pageId)) ?? pages[0] ?? null,
  };
}

export function flattenFlowNodes(nodes: FlowNodeView[]): FlowNodeView[] {
  const result: FlowNodeView[] = [];
  const seen = new Set<string>();
  const walk = (list: FlowNodeView[]) => {
    for (const n of list) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      result.push(n);
      if (n.branches && n.branches.length > 0) {
        walk(n.branches);
      }
    }
  };
  walk(nodes);
  return result;
}

/** Splits a step's branches into page-screen branches vs explicit flow-jump rows. */
export function partitionPageBranches(node: FlowNodeView): FlowNodeView[] {
  return node.branches.filter(b => !b.targetFlowId);
}

/** Every version of the main flow `flow` belongs to, oldest first. */
function flowVersionChain(flow: RequirementFlowView, pool: RequirementFlowView[]): RequirementFlowView[] {
  if (!flow.projectFlowId) return [];
  return pool
    .filter(f => f.projectFlowId === flow.projectFlowId)
    .sort((a, b) => (a.flowVersionNum ?? 1) - (b.flowVersionNum ?? 1) || a.createdAt.localeCompare(b.createdAt));
}

/**
 * "Show newer screens" only applies to the newest version of a main flow: an older version keeps
 * its own screens so the picture matches its version code. Without a main flow it always applies.
 */
export function isNewestFlowVersion(flow: RequirementFlowView | null | undefined, pool: RequirementFlowView[]): boolean {
  if (!flow?.projectFlowId) return true;
  return flowVersionChain(flow, pool).at(-1)?.id === flow.id;
}

/** Whether a flow shows this page on its main line or one of its branches. */
export function flowContainsPage(flow: RequirementFlowView, pageId?: string): boolean {
  if (!pageId) return false;
  return flow.nodes.some(
    n => n.pageId === pageId || n.branches.some(b => b.pageId === pageId)
  );
}
