import type { FlowNodeView, ProjectFlowView, RequirementFlowView } from '@persim/shared';

type ReviewBlueprint = Pick<ProjectFlowView, 'id' | 'code' | 'title' | 'endpointId' | 'endpointName' | 'bindings'>;

export interface FlowCatalog {
  requirementFlows: RequirementFlowView[];
  projectFlows: ReviewBlueprint[];
}

/** Project a captured board without consulting live page titles, lineage or bindings. */
export function projectReviewFlows(
  catalog: FlowCatalog,
  requirements: ReadonlySet<string> | null,
  pages?: ReadonlySet<string>
): FlowCatalog {
  const allowed = (requirement: string, page?: string) =>
    (!requirements || requirements.has(requirement)) && (!page || !pages || pages.has(page));
  function visibleNodes(nodes: FlowNodeView[]): FlowNodeView[] {
    return nodes.filter(n => allowed(n.page.requirementId, n.pageId)).map(n => {
      const versionChain = n.versionChain.filter(v => allowed(v.requirementId, v.pageId));
      const current = versionChain.findIndex(v => v.pageId === n.pageId);
      const latest = versionChain.at(-1);
      return { ...n, versionChain, previousVersion: versionChain[current - 1] ?? null,
        latestVersion: latest && latest.pageId !== n.pageId && latest.versionNum >= n.page.versionNum ? latest : null,
        branches: visibleNodes(n.branches) };
    });
  }
  const kept = catalog.requirementFlows.filter(f => allowed(f.requirementId));
  // A reader only learns how many versions of a flow they can actually open.
  const versionsSeen = new Map<string, number>();
  for (const f of kept) if (f.projectFlowId) versionsSeen.set(f.projectFlowId, (versionsSeen.get(f.projectFlowId) ?? 0) + 1);
  const requirementFlows = kept.map(f => ({ ...f, nodes: visibleNodes(f.nodes),
    flowVersionCount: f.projectFlowId ? versionsSeen.get(f.projectFlowId) ?? 1 : 1 }));
  const counts = new Map(requirementFlows.map(f => [f.id, f.nodes.reduce((sum,n) => sum + 1 + n.branches.length, 0)]));
  const projectFlows = catalog.projectFlows.map(b => ({
    id: b.id, code: b.code, title: b.title, endpointId: b.endpointId, endpointName: b.endpointName,
    bindings: b.bindings.filter(link => counts.has(link.requirementFlowId))
      .map(link => ({ ...link, nodeCount: counts.get(link.requirementFlowId)! }))
  })).filter(b => b.bindings.length > 0);
  return { requirementFlows, projectFlows };
}
