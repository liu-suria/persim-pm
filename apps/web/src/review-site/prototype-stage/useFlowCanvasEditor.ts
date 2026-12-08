import type { RequirementFlowView } from '@persim/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorText, type FlowEdgeType, type FlowLayoutDirection, type RequirementFlowEdge } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { flattenFlowNodes } from './flow-links';
import { resolveFlowEdges } from './flow-dag-layout';

export type FlowNodeOverride = {
  posX?: number | null;
  posY?: number | null;
  isTerminal?: boolean;
  laneId?: string | null;
  laneLabel?: string | null;
  nodeLabel?: string;
};

type EdgePayload = {
  sourceNodeId: string;
  targetNodeId: string;
  edgeType: FlowEdgeType;
  conditionLabel?: string;
  triggerLabel?: string;
};

type CanvasPayload = {
  expectedUpdatedAt?: string;
  layoutDirection?: FlowLayoutDirection;
  createNodes?: Array<{ tempId?: string; nodeKind: 'entry' | 'decision'; nodeLabel: string; laneId?: string | null; laneLabel?: string | null; posX?: number | null; posY?: number | null }>;
  deleteNodeIds?: string[];
  nodes?: Array<{ id: string; nodeLabel?: string; laneId?: string | null; laneLabel?: string | null; posX?: number | null; posY?: number | null; isTerminal?: boolean }>;
  edges?: EdgePayload[];
  resetPositions?: boolean;
};

/** The canvas endpoint replaces the whole edge list, so every edge change sends all of them. */
const edgePayloads = (edges: RequirementFlowEdge[]): EdgePayload[] =>
  edges.map(e => ({
    sourceNodeId: e.sourceNodeId,
    targetNodeId: e.targetNodeId,
    edgeType: e.edgeType,
    conditionLabel: e.conditionLabel,
    triggerLabel: e.triggerLabel,
  }));

/** Edge saves replace the whole list and deletes cascade to edges, so both name the board they were based on. */
const versioned = (payload: CanvasPayload, updatedAt: string): CanvasPayload =>
  payload.edges !== undefined || payload.deleteNodeIds?.length ? { ...payload, expectedUpdatedAt: updatedAt } : payload;

/**
 * Flow Canvas 2.0 editing: shows changes at once (local edges and per-node overrides), saves them through
 * the canvas endpoint, and serves the saved flow back as `activeFlow` until the server copy catches up.
 * Switching flows, or a newer server copy, starts again from the server.
 */
export function useFlowCanvasEditor({ projectId, canEdit, serverFlow }: {
  projectId?: string;
  canEdit: boolean;
  serverFlow: RequirementFlowView | undefined;
}) {
  const [savedFlow, setSavedFlow] = useState<RequirementFlowView | null>(null);
  const [edges, setEdges] = useState<RequirementFlowEdge[]>([]);
  const [nodeOverrides, setNodeOverrides] = useState<Record<string, FlowNodeOverride>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // A save answered after the person switched flows must not touch the new flow's edges or overrides.
  const shownFlowId = useRef(serverFlow?.id);
  shownFlowId.current = serverFlow?.id;

  const activeFlow = useMemo(() => {
    if (savedFlow && serverFlow && savedFlow.id === serverFlow.id && savedFlow.updatedAt >= serverFlow.updatedAt) return savedFlow;
    return serverFlow;
  }, [savedFlow, serverFlow]);

  useEffect(() => {
    if (!serverFlow) return;
    setSavedFlow(null);
    const flat = flattenFlowNodes(serverFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
    setEdges(resolveFlowEdges(serverFlow, flat));
    setNodeOverrides({});
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart per flow and per server revision
  }, [serverFlow?.id, serverFlow?.updatedAt]);

  const persist = useCallback(
    async (payload: CanvasPayload) => {
      if (!projectId || !canEdit || !activeFlow) return null;
      setSaving(true);
      setError('');
      try {
        const res = await requestJson<{ flow: RequirementFlowView }>(
          `/api/projects/${encodeURIComponent(projectId)}/requirement-flows/${encodeURIComponent(activeFlow.id)}/canvas`,
          { method: 'PUT', body: JSON.stringify(versioned(payload, activeFlow.updatedAt)) },
        );
        if (shownFlowId.current !== activeFlow.id) return res.flow ?? null;
        if (res.flow) {
          setSavedFlow(res.flow);
          if (res.flow.edges) setEdges(res.flow.edges);
          setNodeOverrides({});
        }
        return res.flow ?? null;
      } catch (err) {
        if (shownFlowId.current === activeFlow.id) setError(errorText(err, '画布保存失败'));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [projectId, canEdit, activeFlow],
  );

  const patchNode = useCallback(
    (nodeId: string, patch: FlowNodeOverride & { nodeLabel?: string }) => {
      setNodeOverrides(prev => ({ ...prev, [nodeId]: { ...(prev[nodeId] ?? {}), ...patch } }));
      void persist({ nodes: [{ id: nodeId, ...patch }] });
    },
    [persist],
  );

  const resetPositions = (nodeIds: string[]) => {
    setNodeOverrides(prev => {
      const next = { ...prev };
      for (const id of nodeIds) next[id] = { ...(next[id] ?? {}), posX: null, posY: null };
      return next;
    });
    void persist({ resetPositions: true });
  };

  const deleteNode = useCallback(
    (nodeId: string) => {
      const remaining = edges.filter(e => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId);
      setEdges(remaining);
      void persist({ deleteNodeIds: [nodeId], edges: edgePayloads(remaining) });
    },
    [edges, persist],
  );

  /** Adds an entry or decision node, optionally linked to an existing node. Resolves true once saved. */
  const createSpecialNode = async (kind: 'entry' | 'decision', label: string, targetId: string) => {
    if (!activeFlow) return false;
    const tempId = `tmp:${Date.now()}`;
    const linked = targetId
      ? [...edgePayloads(edges), { sourceNodeId: tempId, targetNodeId: targetId, edgeType: 'main' as FlowEdgeType, conditionLabel: '', triggerLabel: '' }]
      : undefined;
    const updated = await persist({ createNodes: [{ tempId, nodeKind: kind, nodeLabel: label }], ...(linked ? { edges: linked } : {}) });
    return Boolean(updated);
  };

  const addEdge = useCallback(
    (input: { sourceNodeId: string; targetNodeId: string; edgeType: FlowEdgeType; conditionLabel: string; triggerLabel: string }) => {
      if (!activeFlow) return;
      const next = [
        ...edges,
        {
          id: `local:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
          flowId: activeFlow.id,
          ...input,
          sortOrder: edges.length,
        } satisfies RequirementFlowEdge,
      ];
      setEdges(next);
      void persist({ edges: edgePayloads(next) });
    },
    [activeFlow, edges, persist],
  );

  const deleteEdge = useCallback(
    (edgeId: string) => {
      const next = edges.filter(e => e.id !== edgeId);
      setEdges(next);
      void persist({ edges: edgePayloads(next) });
    },
    [edges, persist],
  );

  return {
    activeFlow, edges, nodeOverrides, saving, error, setError,
    commitPosition: useCallback((nodeId: string, posX: number, posY: number) => patchNode(nodeId, { posX, posY }), [patchNode]),
    toggleTerminal: useCallback((nodeId: string, isTerminal: boolean) => patchNode(nodeId, { isTerminal }), [patchNode]),
    renameLabel: useCallback((nodeId: string, nodeLabel: string) => patchNode(nodeId, { nodeLabel }), [patchNode]),
    resetPositions, deleteNode, createSpecialNode, addEdge, deleteEdge,
  };
}
