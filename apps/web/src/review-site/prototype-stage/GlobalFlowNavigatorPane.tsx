import { useMemo } from 'react';
import { ArrowUpRight, Maximize2, PanelRightClose } from 'lucide-react';
import type { FlowEdgeType, RequirementFlowEdge } from '@persim/shared';
import type { ReviewFlowNode, ReviewRequirementFlow } from '../types';
import type { ResolvedFlowJump } from './flow-links';
import { getFlowNodeLabel, getFlowNodeShortRef, computeFlowchartTBLayout } from './flow-dag-layout';

/** The canvas's right-hand outline of the whole flow: where you are, branches, merges and jumps to other flows. */
interface NavTreeRow {
  node: ReviewFlowNode;
  kind: 'page' | 'entry' | 'decision';
  depth: number;
  stepTag: string;
  incomingCondition: string;
  incomingEdgeType: FlowEdgeType | null;
  mergeTargets: Array<{ targetRef: string; condition: string }>;
}

export function GlobalFlowNavigatorPane({
  navLayout,
  activeNodeId,
  visibleNodeIds,
  selectedPageNode,
  assetMapMode,
  previewNewerScreens,
  onJumpToNode,
  onOpenSingle,
  onCollapse,
  jumpsByNodeId,
  trailingNextFlows,
  onJumpToFlow,
}: {
  navLayout: ReturnType<typeof computeFlowchartTBLayout>;
  activeNodeId: string | null;
  visibleNodeIds: Set<string>;
  selectedPageNode: ReviewFlowNode | null;
  assetMapMode: boolean;
  previewNewerScreens: boolean;
  onJumpToNode: (nodeId: string) => void;
  onOpenSingle: (pageId: string) => void;
  onCollapse: () => void;
  jumpsByNodeId?: Map<string, ResolvedFlowJump[]>;
  trailingNextFlows?: ResolvedFlowJump[];
  onJumpToFlow?: (targetFlow: ReviewRequirementFlow, targetPageId?: string) => void;
}) {
  // Build a crisp, 1:1 native-scale vertical flow outline (zero horizontal clipping, zero tiny text!)
  const rows = useMemo<NavTreeRow[]>(() => {
    const outMain = new Map<string, RequirementFlowEdge[]>();
    const outBranch = new Map<string, RequirementFlowEdge[]>();
    const outMerge = new Map<string, RequirementFlowEdge[]>();
    const inMainOrBranch = new Set<string>();

    for (const e of navLayout.edges) {
      if (e.edgeType === 'main') {
        const l = outMain.get(e.sourceNodeId) ?? [];
        l.push(e);
        outMain.set(e.sourceNodeId, l);
        inMainOrBranch.add(e.targetNodeId);
      } else if (e.edgeType === 'branch') {
        const l = outBranch.get(e.sourceNodeId) ?? [];
        l.push(e);
        outBranch.set(e.sourceNodeId, l);
        inMainOrBranch.add(e.targetNodeId);
      } else {
        const l = outMerge.get(e.sourceNodeId) ?? [];
        l.push(e);
        outMerge.set(e.sourceNodeId, l);
      }
    }

    const result: NavTreeRow[] = [];
    const visited = new Set<string>();
    let mainStepCounter = 0;

    const visit = (
      nodeId: string,
      depth: number,
      parentStepTag: string,
      branchOrdinal: number,
      incomingCondition: string,
      incomingEdgeType: FlowEdgeType | null
    ) => {
      if (visited.has(nodeId)) return;
      const item = navLayout.nodeMap.get(nodeId);
      if (!item) return;
      visited.add(nodeId);

      let stepTag = '';
      if (item.kind === 'page') {
        if (depth === 0) {
          mainStepCounter += 1;
          stepTag = String(mainStepCounter);
        } else {
          const base = parentStepTag || String(Math.max(1, mainStepCounter));
          stepTag = `${base}.${branchOrdinal}`;
        }
      }

      const merges = (outMerge.get(nodeId) ?? []).map(me => {
        const tgt = navLayout.nodeMap.get(me.targetNodeId);
        return {
          targetRef: tgt ? getFlowNodeLabel(tgt.node) : me.targetNodeId,
          condition: [me.conditionLabel, me.triggerLabel].filter(Boolean).join(' · ') || '合流回主干',
        };
      });

      result.push({
        node: item.node,
        kind: item.kind,
        depth,
        stepTag,
        incomingCondition,
        incomingEdgeType,
        mergeTargets: merges,
      });

      // Side branches first (indented under current step)
      const branchBase = stepTag || parentStepTag || String(Math.max(1, mainStepCounter));
      (outBranch.get(nodeId) ?? []).forEach((be, idx) => {
        const cond = [be.conditionLabel, be.triggerLabel].filter(Boolean).join(' · ');
        visit(be.targetNodeId, Math.min(3, depth + 1), branchBase, idx + 1, cond, 'branch');
      });
      // Then continue down the main spine at same depth
      for (const me of outMain.get(nodeId) ?? []) {
        const cond = [me.conditionLabel, me.triggerLabel].filter(Boolean).join(' · ');
        visit(me.targetNodeId, depth, parentStepTag, branchOrdinal, cond, 'main');
      }
    };

    const roots = navLayout.nodes.filter(n => !inMainOrBranch.has(n.node.id));
    for (const r of roots.length > 0 ? roots : navLayout.nodes.slice(0, 1)) {
      visit(r.node.id, 0, '', 0, '', null);
    }
    for (const n of navLayout.nodes) {
      if (!visited.has(n.node.id)) visit(n.node.id, 0, '', 0, '', null);
    }
    return result;
  }, [navLayout]);

  const pageNodesTotal = navLayout.nodes.filter(n => n.kind === 'page').length;
  const visiblePageCount = navLayout.nodes.filter(n => n.kind === 'page' && visibleNodeIds.has(n.node.id)).length;

  const rules =
    selectedPageNode?.page?.specBullets && selectedPageNode.page.specBullets.length > 0
      ? selectedPageNode.page.specBullets.slice(0, 3)
      : selectedPageNode?.page?.changeNote
        ? [selectedPageNode.page.changeNote]
        : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Slim Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <h3 className="text-[12px] font-bold text-slate-900">全局流程导航</h3>
            <span className="rounded bg-sky-50 px-1.5 py-0.2 text-[10px] font-semibold text-sky-700">
              {visiblePageCount}/{pageNodesTotal}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          title="收起全局导航"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Crisp 1:1 Native-Scale Vertical Module Flow Outline */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#f8fafc] px-2.5 py-2.5">
        <div className="space-y-1.5">
          {rows.map(row => {
            const { node, kind, depth, stepTag, incomingCondition, incomingEdgeType, mergeTargets } = row;
            const isActive = node.id === activeNodeId;
            const isVisible = visibleNodeIds.has(node.id);
            const indentPx = depth * 14;

            return (
              <div key={node.id} style={{ paddingLeft: indentPx }}>
                {/* Edge condition tag above card when present */}
                {incomingCondition && (
                  <div className="mb-1 flex items-center gap-1 pl-1.5 text-[10px] font-semibold text-sky-700">
                    <span className="text-sky-400">{incomingEdgeType === 'branch' ? '↳' : '↓'}</span>
                    <span className="truncate rounded bg-sky-50 px-1.5 py-0.2 ring-1 ring-sky-200/80">
                      {incomingCondition}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onJumpToNode(node.id)}
                  title={`点击定位：${getFlowNodeShortRef(node)}`}
                  className={`group flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                    kind === 'entry'
                      ? isActive
                        ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-400/30'
                        : 'border-slate-300 bg-slate-200/75 hover:border-sky-400'
                      : kind === 'decision'
                        ? isActive
                          ? 'border-sky-600 bg-sky-50 ring-2 ring-sky-400/35'
                          : 'border-sky-300 bg-white hover:border-sky-500'
                        : isActive
                          ? 'border-sky-600 bg-sky-50/80 shadow-xs ring-2 ring-sky-400/35'
                          : isVisible
                            ? 'border-sky-300 bg-white shadow-2xs'
                            : 'border-slate-200/90 bg-white hover:border-sky-300'
                  }`}
                >
                  {/* Kind / Status Marker */}
                  {kind === 'entry' && (
                    <span className="shrink-0 rounded bg-slate-500 px-1 py-0.5 text-[9px] font-bold text-white">
                      入口
                    </span>
                  )}
                  {kind === 'decision' && (
                    <span className="shrink-0 text-[12px] font-bold leading-none text-sky-600">◇</span>
                  )}
                  {kind === 'page' && (
                    <span
                      title={depth === 0 ? `主流程第 ${stepTag} 步` : `第 ${depth + 1} 层分支 (${stepTag})`}
                      className={`inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded-md px-1 font-mono text-[10px] font-bold ${
                        depth === 0
                          ? 'bg-slate-800 text-white'
                          : depth === 1
                            ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-200'
                            : 'bg-indigo-100 text-indigo-800 ring-1 ring-indigo-200'
                      }`}
                    >
                      {stepTag || '•'}
                    </span>
                  )}

                  {/* Label + Code */}
                  <div className="min-w-0 flex-1">
                    {kind === 'page' && node.page ? (
                      <>
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-mono text-[10px] font-semibold text-slate-500">
                            {previewNewerScreens && node.latestVersion ? node.latestVersion.code : node.page.code}
                          </span>
                          {isActive ? (
                            <span className="shrink-0 rounded bg-sky-600 px-1.5 py-0.2 text-[9px] font-bold text-white">
                              当前
                            </span>
                          ) : isVisible ? (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" title="当前视野内" />
                          ) : null}
                        </div>
                        <div className="truncate text-[12px] font-bold text-slate-800 group-hover:text-sky-700">
                          {node.page.title}
                        </div>
                      </>
                    ) : (
                      <div className="truncate text-[11.5px] font-bold text-slate-800">
                        {getFlowNodeLabel(node)}
                      </div>
                    )}
                  </div>
                </button>

                {/* Merge-back hint chip */}
                {mergeTargets.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1 pl-2">
                    {mergeTargets.map((m, i) => (
                      <span
                        key={i}
                        className="inline-flex max-w-full items-center gap-0.5 truncate rounded bg-emerald-50 px-1.5 py-0.2 text-[9.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80"
                      >
                        ↪ {m.condition} → {m.targetRef}
                      </span>
                    ))}
                  </div>
                )}

                {/* Outgoing Cross-Flow Jump Chips in Navigator */}
                {onJumpToFlow && (jumpsByNodeId?.get(node.id)?.filter(j => j.source === 'explicit').length ?? 0) > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1 pl-2">
                    {(jumpsByNodeId?.get(node.id) ?? [])
                      .filter(j => j.source === 'explicit')
                      .map(jump => (
                      <button
                        key={jump.id}
                        type="button"
                        onClick={() => onJumpToFlow(jump.targetFlow)}
                        title={`跳转至 ${jump.targetFlow.projectFlowCode ?? ''} ${jump.targetFlow.title}`}
                        className="inline-flex max-w-full items-center gap-0.5 truncate rounded bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-indigo-700 ring-1 ring-indigo-200/80 transition hover:bg-indigo-600 hover:text-white"
                      >
                        <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">
                          {jump.targetFlow.projectFlowCode ? `${jump.targetFlow.projectFlowCode} ` : ''}
                          {jump.targetFlow.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Trailing Next-Flow Handoffs */}
          {onJumpToFlow && (trailingNextFlows?.filter(j => j.source === 'explicit').length ?? 0) > 0 && (
            <div className="mt-2 rounded-lg border border-indigo-200/80 bg-indigo-50/50 p-2">
              <div className="mb-1 text-[10px] font-bold text-indigo-700">下游衔接流程</div>
              <div className="space-y-1">
                {trailingNextFlows!
                  .filter(j => j.source === 'explicit')
                  .map(jump => (
                  <button
                    key={jump.id}
                    type="button"
                    onClick={() => onJumpToFlow(jump.targetFlow)}
                    className="flex w-full items-center justify-between gap-1.5 rounded-md border border-indigo-200/80 bg-white px-2 py-1 text-left text-[10.5px] font-semibold text-indigo-800 transition hover:bg-indigo-600 hover:text-white"
                  >
                    <span className="truncate">
                      {jump.targetFlow.projectFlowCode ? `${jump.targetFlow.projectFlowCode} · ` : ''}
                      {jump.targetFlow.title}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Compact Active Page Quick Card */}
      {selectedPageNode?.page && selectedPageNode.pageId && (
        <div className="shrink-0 border-t border-slate-200/80 bg-white px-3 py-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11.5px] font-bold text-slate-900">
              {selectedPageNode.page.code} · {selectedPageNode.page.title}
            </span>
            <button
              type="button"
              onClick={() => onOpenSingle(selectedPageNode.pageId!)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white hover:bg-slate-800"
            >
              <Maximize2 className="h-2.5 w-2.5" />
              <span>精审</span>
            </button>
          </div>
          {rules.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-500">
              {rules.map((r, i) => (
                <li key={i} className="truncate">· {r}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
