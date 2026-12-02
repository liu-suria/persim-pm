import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReviewEndpoint, ReviewPage, ReviewRequirement, ReviewRequirementFlow } from '../types';
import { isNewestFlowVersion, partitionPageBranches, resolveFlowGraphLinks } from './flow-links';
import type { StepNavItem, StoryboardZoom } from './FlowPortalCards';

export function useFlowStageState(params: {
  page: ReviewPage;
  requirement: ReviewRequirement | null;
  endpoint: ReviewEndpoint | null;
  requirementFlows: ReviewRequirementFlow[];
  preferredFlowId?: string;
  viewMode: 'requirements' | 'pages' | 'version' | 'home';
}) {
  const { page, requirement, endpoint, requirementFlows, preferredFlowId, viewMode } = params;

  const [storyboardZoom, setStoryboardZoomState] = useState<StoryboardZoom>(() => {
    try {
      const saved = localStorage.getItem('persim.storyboard.zoom');
      if (saved === 'lg' || saved === 'md' || saved === 'sm') return saved;
    } catch {
      // ignore
    }
    return 'lg';
  });

  const setStoryboardZoom = useCallback((next: StoryboardZoom) => {
    setStoryboardZoomState(next);
    try {
      localStorage.setItem('persim.storyboard.zoom', next);
    } catch {
      // ignore
    }
  }, []);

  const scrollToStepRef = useRef<((nodeId: string) => void) | null>(null);
  const registerScrollToStep = useCallback((fn: ((nodeId: string) => void) | null) => {
    scrollToStepRef.current = fn;
  }, []);
  const scrollToFlowStep = useCallback((nodeId: string) => {
    scrollToStepRef.current?.(nodeId);
  }, []);

  const matchingRequirementFlows = useMemo(() => {
    const preferred = preferredFlowId ? requirementFlows.find(f => f.id === preferredFlowId) : undefined;
    const targetReqId = preferred?.requirementId ?? requirement?.id ?? page.requirementId;
    if (!targetReqId) return [];
    const reqFlows = requirementFlows.filter(f => f.requirementId === targetReqId);
    const targetEpId = preferred?.endpointId ?? endpoint?.id ?? page.endpointId;
    if (!targetEpId) return reqFlows;
    return reqFlows.filter(f => !f.endpointId || f.endpointId === targetEpId);
  }, [requirementFlows, preferredFlowId, requirement, endpoint, page.requirementId, page.endpointId]);

  const [activeFlowId, setActiveFlowId] = useState<string>(() => {
    if (preferredFlowId && matchingRequirementFlows.some(f => f.id === preferredFlowId)) {
      return preferredFlowId;
    }
    const matched = matchingRequirementFlows.find(f =>
      f.nodes.some(n => n.pageId === page.id || n.branches.some(b => b.pageId === page.id))
    );
    return matched?.id ?? matchingRequirementFlows[0]?.id ?? '';
  });

  useEffect(() => {
    if (preferredFlowId && matchingRequirementFlows.some(f => f.id === preferredFlowId)) {
      setActiveFlowId(preferredFlowId);
    } else if (!matchingRequirementFlows.some(f => f.id === activeFlowId)) {
      const matched = matchingRequirementFlows.find(f =>
        f.nodes.some(n => n.pageId === page.id || n.branches.some(b => b.pageId === page.id))
      );
      setActiveFlowId(matched?.id ?? matchingRequirementFlows[0]?.id ?? '');
    }
  }, [preferredFlowId, matchingRequirementFlows, activeFlowId, page.id]);

  const activeRequirementFlow = useMemo(
    () => matchingRequirementFlows.find(f => f.id === activeFlowId) ?? matchingRequirementFlows[0] ?? null,
    [matchingRequirementFlows, activeFlowId]
  );

  const [flowRoleFilter, setFlowRoleFilter] = useState<'all' | 'new' | 'modified' | 'reused'>('all');
  const [flowViewLatest, setFlowViewLatest] = useState(() => viewMode === 'pages');

  useEffect(() => {
    setFlowRoleFilter('all');
    setFlowViewLatest(viewMode === 'pages');
  }, [activeRequirementFlow?.id, viewMode]);

  const activeFlowCounts = useMemo(() => {
    const out = { total: 0, new: 0, modified: 0, reused: 0, updatable: 0 };
    if (!activeRequirementFlow) return out;
    const visit = (n: (typeof activeRequirementFlow.nodes)[number]) => {
      if (n.targetFlowId) return;
      if (n.pageId && n.page) {
        out.total += 1;
        out[n.nodeRole] += 1;
        if (n.latestVersion && n.latestVersion.pageId !== n.pageId) out.updatable += 1;
      }
      for (const b of n.branches) visit(b);
    };
    for (const n of activeRequirementFlow.nodes) visit(n);
    return out;
  }, [activeRequirementFlow]);

  const flowLinearScreens = useMemo(() => {
    if (!activeRequirementFlow) return [] as Array<{ pageId: string; code: string; title: string }>;
    const list: Array<{ pageId: string; code: string; title: string }> = [];
    const seen = new Set<string>();
    const showNewer = flowViewLatest && isNewestFlowVersion(activeRequirementFlow, requirementFlows);
    const pushNode = (n: (typeof activeRequirementFlow.nodes)[number]) => {
      if (n.targetFlowId) return;
      if (n.pageId && n.page) {
        const targetId = showNewer && n.latestVersion ? n.latestVersion.pageId : n.pageId;
        const targetCode = showNewer && n.latestVersion ? n.latestVersion.code : n.page.code;
        const targetTitle = showNewer && n.latestVersion ? n.latestVersion.title : n.page.title;
        if (!seen.has(targetId)) {
          seen.add(targetId);
          list.push({ pageId: targetId, code: targetCode, title: targetTitle });
        }
      }
      for (const b of n.branches) pushNode(b);
    };
    for (const n of activeRequirementFlow.nodes) pushNode(n);
    return list;
  }, [activeRequirementFlow, flowViewLatest, requirementFlows]);

  const activeFlowScreenIdx = useMemo(
    () => flowLinearScreens.findIndex(s => s.pageId === page.id),
    [flowLinearScreens, page.id]
  );
  const prevFlowScreen = activeFlowScreenIdx > 0 ? flowLinearScreens[activeFlowScreenIdx - 1] : null;
  const nextFlowScreen =
    activeFlowScreenIdx >= 0 && activeFlowScreenIdx < flowLinearScreens.length - 1
      ? flowLinearScreens[activeFlowScreenIdx + 1]
      : null;

  const flowGraphLinks = useMemo(() => {
    if (!activeRequirementFlow) {
      return {
        upstreamLinks: [],
        jumpsByNodeId: new Map(),
        trailingNextFlows: [],
      };
    }
    return resolveFlowGraphLinks(activeRequirementFlow, requirementFlows);
  }, [activeRequirementFlow, requirementFlows]);

  const flowStepNavItems = useMemo<StepNavItem[]>(() => {
    if (!activeRequirementFlow) return [];
    const { jumpsByNodeId, trailingNextFlows } = flowGraphLinks;
    const pageNodes = activeRequirementFlow.nodes.filter(n => Boolean(n.pageId && n.page));
    return pageNodes.map((n, i) => ({
      id: n.id,
      code: n.page!.code,
      title: n.page!.title,
      nodeRole: n.nodeRole,
      hasBranches: partitionPageBranches(n).length > 0,
      hasJumps:
        (jumpsByNodeId.get(n.id)?.length ?? 0) > 0 ||
        (i === pageNodes.length - 1 && trailingNextFlows.length > 0),
    }));
  }, [activeRequirementFlow, flowGraphLinks]);

  return {
    matchingRequirementFlows,
    activeFlowId,
    setActiveFlowId,
    activeRequirementFlow,
    flowRoleFilter,
    setFlowRoleFilter,
    flowViewLatest,
    setFlowViewLatest,
    activeFlowCounts,
    flowLinearScreens,
    activeFlowScreenIdx,
    prevFlowScreen,
    nextFlowScreen,
    storyboardZoom,
    setStoryboardZoom,
    registerScrollToStep,
    scrollToFlowStep,
    flowGraphLinks,
    flowStepNavItems,
  };
}
