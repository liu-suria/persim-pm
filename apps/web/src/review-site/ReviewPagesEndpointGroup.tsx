import type { RequirementFlowView } from '@persim/shared';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { ChevronDown, ChevronRight, GitBranch, Layers } from 'lucide-react';
import type { MainSelection } from './types';
import type { EndpointPageDirectoryGroup, PageMenuTreeNode } from './page-directory';
import { flattenFlowNodes, flowScreens } from './prototype-stage/flow-links';

/** One endpoint card of the sidebar's page directory: its latest main flows, then pages no flow covers. */
export function ReviewPagesEndpointGroup({ group, requirementFlows, q, selection, collapsedFolders, setCollapsedFolders, handleSelect, renderMenuTreeNode }: {
  group: EndpointPageDirectoryGroup;
  requirementFlows: RequirementFlowView[];
  q: string;
  selection: MainSelection;
  collapsedFolders: Record<string, boolean>;
  setCollapsedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
  handleSelect: (target: MainSelection) => void;
  renderMenuTreeNode: (node: PageMenuTreeNode, depth?: number) => ReactNode;
}) {
    const epFlows = requirementFlows.filter(
      f => f.endpointId === group.endpointId && f.projectFlowStatus !== 'archived'
    );
    // Deduplicate by projectFlowId: always pick the highest flowVersionNum (falling back to updatedAt)
    const latestByKey = new Map<string, RequirementFlowView>();
    for (const fl of epFlows) {
      const key = fl.projectFlowId || `${fl.endpointId || ''}:${fl.title}`;
      const prev = latestByKey.get(key);
      const flVer = fl.flowVersionNum ?? 0;
      const prevVer = prev?.flowVersionNum ?? 0;
      if (
        !prev ||
        flVer > prevVer ||
        (flVer === prevVer && (fl.updatedAt || fl.createdAt || '') >= (prev.updatedAt || prev.createdAt || ''))
      ) {
        latestByKey.set(key, fl);
      }
    }
    const uniqueFlows = Array.from(latestByKey.values())
      .filter(fl => {
        if (!q) return true;
        const matchFlow =
          fl.title.toLowerCase().includes(q) ||
          (fl.projectFlowTitle || '').toLowerCase().includes(q) ||
          (fl.projectFlowCode || '').toLowerCase().includes(q) ||
          (fl.flowVersionCode || '').toLowerCase().includes(q) ||
          (fl.description || '').toLowerCase().includes(q);
        if (matchFlow) return true;
        // Every depth; a branch that jumps into another flow is that flow's content.
        const roots = new Set(fl.nodes);
        return flattenFlowNodes(fl.nodes).some(
          n =>
            (roots.has(n) || !n.targetFlowId) &&
            ((n.page?.code ?? '').toLowerCase().includes(q) ||
              (n.page?.title ?? n.nodeLabel ?? '').toLowerCase().includes(q))
        );
      })
      .sort(
        (a, b) =>
          (a.projectFlowCode || '').localeCompare(b.projectFlowCode || '', undefined, { numeric: true }) ||
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      );

    const flowCoveredPageIds = new Set<string>();
    for (const fl of uniqueFlows) {
      for (const pid of flowScreens(fl.nodes).pageIds) flowCoveredPageIds.add(pid);
    }
    const standaloneItems =
      uniqueFlows.length > 0
        ? group.items.filter(item => !item.allInstances.some(p => flowCoveredPageIds.has(p.id)))
        : [];
    const standaloneKey = `standalone:${group.endpointId}`;
    const standaloneExpanded = Boolean(q) || collapsedFolders[standaloneKey] === false;

    return (
      <div key={group.endpointId} className="mx-2.5 my-2 overflow-hidden rounded-[11px] border border-[#e5e2dc] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
        <div className="flex items-center justify-between border-b border-[#e7e5e0] bg-[#faf9f6] px-3 py-2 text-[11.5px] font-bold text-[#1c1917]">
          <span className="flex items-center gap-1.5 truncate">
            <Layers className="h-3.5 w-3.5 text-[#b45309]" />
            {group.label}
          </span>
          <span className="font-mono text-[10px] font-semibold text-[#78716c]">
            {uniqueFlows.length > 0
              ? `${uniqueFlows.length} 条主流程${standaloneItems.length > 0 ? ` · ${standaloneItems.length} 独立页` : ''}`
              : `${group.items.length} 页`}
          </span>
        </div>
        <div className="p-1">
          {uniqueFlows.length > 0 ? (
            <>
              {uniqueFlows.map((fl) => {
                const screens = flowScreens(fl.nodes);
                const firstPageId = screens.first?.pageId;
                const totalScreens = screens.count;
                const isSelectedFlow =
                  selection.type === 'page' &&
                  (selection.flowId ? selection.flowId === fl.id : screens.pageIds.has(selection.id));
                return (
                  <button
                    key={fl.id}
                    type="button"
                    disabled={!firstPageId}
                    data-review-active={isSelectedFlow ? 'true' : undefined}
                    onClick={() => {
                      if (firstPageId) {
                        handleSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                      }
                    }}
                    title={fl.description || fl.title}
                    className={`group/row flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      isSelectedFlow
                        ? 'bg-[#fef3c7] text-[#92400e] shadow-[inset_2.5px_0_0_#b45309]'
                        : 'text-[#44403c] hover:bg-[#f5f5f4] hover:text-[#1c1917]'
                    }`}
                  >
                    <GitBranch
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        isSelectedFlow ? 'text-[#b45309]' : 'text-[#a8a29e] group-hover/row:text-[#57534e]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5">
                        <span className={`whitespace-normal break-words leading-snug ${isSelectedFlow ? 'font-semibold' : 'font-medium'}`}>
                          {fl.projectFlowTitle || fl.title}
                        </span>
                        {(fl.flowVersionCount ?? 1) > 1 && (
                          <span
                            title={`共 ${fl.flowVersionCount} 个流程版本，当前为最新 ${fl.flowVersionCode || `v${fl.flowVersionNum}`}`}
                            className="shrink-0 rounded border border-[#fed7aa] bg-[#fff7ed] px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-[#c2410c]"
                          >
                            v{fl.flowVersionNum ?? 1}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#78716c]">
                        {fl.projectFlowCode ? `${fl.projectFlowCode} · ` : ''}{totalScreens} 屏 · {fl.requirementCode}
                      </div>
                    </div>
                  </button>
                );
              })}
              {standaloneItems.length > 0 && (
                <div className="mt-1 border-t border-[#f0eeea] pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedFolders(prev => ({
                        ...prev,
                        [standaloneKey]: prev[standaloneKey] === false ? true : false
                      }))
                    }
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#78716c] hover:bg-[#f5f5f4] hover:text-[#1c1917] cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      {standaloneExpanded ? (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      )}
                      其他独立页面
                    </span>
                    <span className="font-mono text-[10px] text-[#78716c]">{standaloneItems.length}</span>
                  </button>
                  {standaloneExpanded && (
                    <div className="pb-1">
                      {standaloneItems.map(item => {
                        const active = selection.type === 'page' && !selection.flowId && selection.id === item.latest.id;
                        return (
                          <button
                            key={item.latest.id}
                            type="button"
                            data-review-active={active ? 'true' : undefined}
                            onClick={() => handleSelect({ type: 'page', id: item.latest.id })}
                            className={`flex w-full items-center justify-between gap-2 py-1.5 pl-7 pr-3 text-left text-[11.5px] transition-colors ${
                              active
                                ? 'bg-[#2f3f4e] text-white shadow-[inset_2px_0_0_#f5aa5c]'
                                : 'text-[#b8c8d8] hover:bg-white/[0.04] hover:text-white'
                            }`}
                          >
                            <span className="truncate">{item.latest.title}</span>
                            <span className="shrink-0 font-mono text-[10px] text-[#7f95a8]">{item.latest.code}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            group.tree.map(node => renderMenuTreeNode(node, 0))
          )}
        </div>
      </div>
    );
}
