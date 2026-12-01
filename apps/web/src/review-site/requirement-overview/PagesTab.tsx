import { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, GitBranch, Layers } from 'lucide-react';
import { ReviewStatusBadge } from '../badges';
import type { RequirementOverviewModel } from './useRequirementOverviewModel';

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
    getStatusDef,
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
        <section className="rounded-xl border border-[#dfe5ea] bg-white p-5">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#283743]">
                <GitBranch className="h-4 w-4 text-[#b95400]" />
                <span>本需求主流程画板（共 {reqFlows.length} 条）</span>
              </h2>
              <p className="mt-0.5 text-xs text-[#788792]">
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
                  className="group flex flex-col justify-between gap-2.5 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-4 text-left transition hover:border-[#d97706] hover:bg-[#fffbf5] cursor-pointer disabled:opacity-50"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {fl.projectFlowCode && (
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-white">
                            {fl.projectFlowCode}
                          </span>
                        )}
                        {epName && (
                          <span className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-[#475569] ring-1 ring-[#e2e8f0]">
                            <Layers className="h-2.5 w-2.5 text-[#b95400]" />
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
                    <div className="mt-2 text-sm font-bold text-[#202d3d] group-hover:text-[#b95400]">
                      {fl.title}
                    </div>
                    {fl.description && (
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#68768a]">
                        {fl.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-[#edf1f5] pt-2 text-[11px] text-[#68768a]">
                    <span className="font-mono">
                      {fl.nodes.length} 主步骤 · {totalScreens} 屏
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#b95400]">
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
      <section className="rounded-xl border border-[#dfe5ea] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f5] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-[#283743]">
              {reqFlows.length > 0 && !showAllPages
                ? `PC 端 / 独立原型页面（${standalonePages.length} 页）`
                : `关联原型页面矩阵（共 ${reqPages.length} 个页面包 · ${totalSubViewsCount} 个子视图）`}
            </h2>
            <p className="mt-0.5 text-xs text-[#788792]">
              {reqFlows.length > 0 && !showAllPages
                ? '移动端页面已归入上方主流程画板；此处展示独立单页，点击行直接打开原型舞台'
                : '包含本需求新建或改版的全部原型页面，点击行即可直接打开交互原型舞台'}
            </p>
          </div>
          {reqFlows.length > 0 && reqPages.length > standalonePages.length && (
            <button
              type="button"
              onClick={() => setShowAllPages(prev => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d5dde3] bg-white px-2.5 py-1 text-xs font-semibold text-[#34444e] transition hover:bg-[#f8fafc] cursor-pointer"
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
          <div className="p-10 text-center text-sm text-[#64748b]">
            {reqFlows.length > 0 ? '所有页面均已归入上方主流程画板' : '该需求暂无关联原型页面'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-xs font-semibold text-[#52616b]">
                  <th className="px-5 py-3">页面编号</th>
                  <th className="px-4 py-3">上线菜单 / 页面名称</th>
                  <th className="px-4 py-3">所属产品端</th>
                  <th className="px-4 py-3">包含子视图 / 子屏</th>
                  {!hideStatus && <th className="px-4 py-3">当前状态</th>}
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f3]">
                {displayedPages.map(pg => {
                  const epName = pg.endpointId
                    ? endpointById.get(pg.endpointId)?.name ?? '未分组'
                    : '通用端';
                  const statusDef = getStatusDef('page', pg.status);
                  const entries = pg.entries ?? [];

                  return (
                    <tr
                      key={pg.id}
                      onClick={() => onSelect({ type: 'page', id: pg.id })}
                      onContextMenu={e => openPageMenu(e, pg)}
                      className="cursor-pointer transition hover:bg-[#fff8f0]"
                    >
                      <td className="px-5 py-3.5 font-mono text-xs font-bold text-[#85919b]">
                        {pg.code}
                      </td>
                      <td className="px-4 py-3.5 font-bold text-[#283743]">
                        {pg.title}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#61717e]">
                        <span className="inline-flex items-center gap-1 rounded bg-[#f1f5f9] px-2 py-0.5 font-medium text-[#475569]">
                          {epName}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#61717e]">
                        {entries.length > 1 ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="rounded bg-[#fff4e8] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#b95400]">
                              {entries.length} 视图
                            </span>
                            <span className="max-w-[320px] truncate text-[#788792]">
                              {entries
                                .slice(0, 4)
                                .map(e => e.title.split('→').pop()?.trim() || e.title)
                                .join(' / ')}
                              {entries.length > 4 ? ' …' : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#94a3b8]">单视图</span>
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
                      <td className="px-5 py-3.5 text-right text-xs font-semibold text-[#b95400]">
                        <span style={{ color: statusDef.dotColor ? undefined : '#b95400' }}>
                          查看原型 →
                        </span>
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
