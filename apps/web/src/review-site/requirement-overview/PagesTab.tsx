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
    getStatusDef,
    totalSubViewsCount,
    openPageMenu,
  } = m;
  return (
    <>
      {/* =================================================================== */}
      {/* TAB 2: LINKED PAGES MATRIX TABLE (1.9 .req-page-table style)        */}
      {/* =================================================================== */}
      {!isGuest && activeTab === 'pages' && (
        <section className="mt-4 border border-[#dfe5ea] bg-white">
          <div className="flex items-center justify-between border-b border-[#edf1f5] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-bold text-[#283743]">
                关联原型页面矩阵（共 {reqPages.length} 个页面包 · {totalSubViewsCount} 个子视图）
              </h2>
              <p className="mt-0.5 text-xs text-[#788792]">
                包含本需求新建或改版的全部原型页面，点击行即可直接打开交互原型舞台
              </p>
            </div>
          </div>

          {reqPages.length === 0 ? (
            <div className="p-12 text-center text-sm text-[#64748b]">
              该需求暂无关联原型页面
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
                  {reqPages.map(pg => {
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
                          <td
                            className="px-4 py-3.5"
                            onClick={e => {
                              if (canChangeStatus) {
                                e.stopPropagation();
                                openPageMenu(e, pg);
                              }
                            }}
                          >
                            <ReviewStatusBadge
                              status={pg.status}
                              kind="page"
                              interactive={canChangeStatus}
                              onClick={e => openPageMenu(e, pg)}
                              title={
                                canChangeStatus
                                  ? `${statusDef.label}（点击或右键修改状态）`
                                  : statusDef.label
                              }
                            />
                          </td>
                        )}
                        <td className="px-5 py-3.5 text-right font-semibold text-[#b95400]">
                          <button
                            type="button"
                            aria-label={`打开原型：${pg.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect({ type: 'page', id: pg.id });
                            }}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b95400]"
                          >
                            <span>打开原型</span>
                            <span aria-hidden="true">→</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
