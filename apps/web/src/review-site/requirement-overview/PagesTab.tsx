import { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, GitBranch, Layers } from 'lucide-react';
import { ReviewStatusBadge } from '../badges';
import type { RequirementOverviewModel } from './useRequirementOverviewModel';

const CARD_CLS =
  'rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]';

export function PagesTab({ m }: { m: RequirementOverviewModel }) {
  const {
    activeTab,
    canChangeStatus,
    isGuest,
    hideStatus,
    onSelect,
    endpointById,
    reqPages,
    reqFlows,
    totalSubViewsCount,
    openPageMenu,
    openStatus,
  } = m;
  const [showAllPages, setShowAllPages] = useState(false);

  if (isGuest || activeTab !== 'pages') return null;

  const flowEpIds = new Set(reqFlows.map(f => f.endpointId).filter(Boolean));
  const standalonePages = reqFlows.length > 0
    ? reqPages.filter(pg => !pg.endpointId || !flowEpIds.has(pg.endpointId))
    : reqPages;
  const displayedPages = showAllPages || reqFlows.length === 0 ? reqPages : standalonePages;

  return (
    <div className="mt-4 space-y-4">
      {/* Primary Flow Storyboard Cards (Mobile Flow-First) */}
      {reqFlows.length > 0 && (
        <section className={`${CARD_CLS} p-5`}>
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#1c1917]">
                <GitBranch className="h-4 w-4 text-[#57534e]" />
                <span>本需求主流程画板（共 {reqFlows.length} 条）</span>
              </h2>
              <p className="mt-0.5 text-xs text-[#78716c]">
                移动端页面已按真实业务主流程编排，点击任意流程卡片直接进入交互画板评审
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {reqFlows.map(fl => {
              const firstPageId = fl.nodes[0]?.pageId;
              const totalScreens = fl.nodes.reduce(
                (acc, n) => acc + 1 + n.branches.filter(b => !b.targetFlowId).length,
                0
              );
              const epName = fl.endpointName || (fl.endpointId ? endpointById.get(fl.endpointId)?.name : '') || '';
              return (
                <button
                  key={fl.id}
                  type="button"
                  disabled={!firstPageId}
                  onClick={() => {
                    if (firstPageId) onSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                  }}
                  onContextMenu={e => openStatus(e, 'flow', fl)}
                  className="group flex cursor-pointer flex-col justify-between gap-2.5 rounded-lg border border-[#ebe8e2] bg-[#faf9f6]/60 p-4 text-left transition hover:border-[#d6d3cd] hover:bg-white hover:shadow-xs disabled:opacity-50"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {fl.projectFlowCode && (
                          <span className="rounded-md border border-[#e2dfd8] bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                            {fl.projectFlowCode}
                          </span>
                        )}
                        {epName && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#f5f4f0] px-1.5 py-0.5 text-[10.5px] font-medium text-[#57534e]">
                            <Layers className="h-2.5 w-2.5 text-[#78716c]" />
                            {epName}
                          </span>
                        )}
                      </div>
                      {!hideStatus && (
                        <ReviewStatusBadge
                          status={fl.reviewStatus || 'ready'}
                          kind="page"
                          compact
                          interactive={canChangeStatus}
                          onClick={e => openStatus(e, 'flow', fl)}
                        />
                      )}
                    </div>
                    <div className="mt-2 text-[13.5px] font-semibold text-[#1c1917]">
                      {fl.title}
                    </div>
                    {fl.description && (
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#78716c]">
                        {fl.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-[#efede8] pt-2 text-[11px] text-[#78716c]">
                    <span className="font-mono">
                      {fl.nodes.length} 主步骤 · {totalScreens} 屏
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-[#57534e] transition group-hover:text-[#1c1917]">
                      进入画板
                      <ExternalLink className="h-3 w-3" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Standalone / PC Pages Matrix (plus optional expand-all for full page inventory) */}
      <section className={CARD_CLS}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece9e2] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#1c1917]">
              {reqFlows.length > 0 && !showAllPages
                ? `PC 端 / 独立原型页面（${standalonePages.length} 页）`
                : `关联原型页面矩阵（共 ${reqPages.length} 个页面包 · ${totalSubViewsCount} 个子视图）`}
            </h2>
            <p className="mt-0.5 text-xs text-[#78716c]">
              {reqFlows.length > 0 && !showAllPages
                ? '移动端页面已归入上方主流程画板；此处展示独立单页，点击行直接打开原型舞台'
                : '包含本需求新建或改版的全部原型页面，点击行即可直接打开交互原型舞台'}
            </p>
          </div>
          {reqFlows.length > 0 && reqPages.length > standalonePages.length && (
            <button
              type="button"
              onClick={() => setShowAllPages(prev => !prev)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
            >
              {showAllPages ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>仅看独立页 ({standalonePages.length})</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>展开全部页面明细 ({reqPages.length})</span>
                </>
              )}
            </button>
          )}
        </div>

        {displayedPages.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#78716c]">
            {reqFlows.length > 0 ? '所有页面均已归入上方主流程画板' : '该需求暂无关联原型页面'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#ece9e2] bg-[#faf9f6] text-xs font-medium text-[#78716c]">
                  <th className="px-5 py-3">页面编号</th>
                  <th className="px-4 py-3">上线菜单 / 页面名称</th>
                  <th className="px-4 py-3">所属产品端</th>
                  <th className="px-4 py-3">包含子视图 / 子屏</th>
                  {!hideStatus && <th className="px-4 py-3">当前状态</th>}
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ece9e2]">
                {displayedPages.map(pg => {
                  const epName = pg.endpointId
                    ? endpointById.get(pg.endpointId)?.name ?? '未分组'
                    : '通用端';
                  const entries = pg.entries ?? [];

                  return (
                    <tr
                      key={pg.id}
                      onClick={() => onSelect({ type: 'page', id: pg.id })}
                      onContextMenu={e => openPageMenu(e, pg)}
                      className="group cursor-pointer transition hover:bg-[#faf9f6]"
                    >
                      <td className="px-5 py-3.5 font-mono text-xs font-medium text-[#78716c]">
                        {pg.code}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[#1c1917]">
                        {pg.title}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#57534e]">
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#f5f4f0] px-2 py-0.5 font-medium text-[#57534e]">
                          {epName}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#57534e]">
                        {entries.length > 1 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md border border-[#e2dfd8] bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#44403c]">
                              {entries.length} 视图
                            </span>
                            <span className="max-w-[320px] truncate text-[#78716c]">
                              {entries
                                .slice(0, 4)
                                .map(e => e.title.split('→').pop()?.trim() || e.title)
                                .join(' / ')}
                              {entries.length > 4 ? ' …' : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#a8a29e]">单视图</span>
                        )}
                      </td>
                      {!hideStatus && (
                        <td className="px-4 py-3.5" onClick={e => e.stopPropagation()}>
                          <ReviewStatusBadge
                            status={pg.status}
                            kind="page"
                            interactive={canChangeStatus}
                            onClick={e => openPageMenu(e, pg)}
                          />
                        </td>
                      )}
                      <td className="px-5 py-3.5 text-right text-xs font-medium text-[#57534e] transition group-hover:text-[#1c1917]">
                        查看原型 →
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
