import { ArrowRight, BookOpen, Check, CheckCircle2, Clock, Copy, FileCode2, GitBranch, Layers, ListChecks, MessageSquareQuote, ShieldAlert, Sparkles, Users } from 'lucide-react';
import { ReviewStatusBadge } from '../badges';
import { formatReviewDate } from '../statusConfig';
import { cleanBulletLine } from './parsePrdInsights';
import type { RequirementOverviewModel } from './useRequirementOverviewModel';

export function OverviewTab({ m }: { m: RequirementOverviewModel }) {
  const {
    requirement,
    activeTab,
    contracts,
    canViewContracts,
    canViewPrd,
    canChangeStatus,
    isGuest,
    hideStatus,
    onChangeTab,
    onSelect,
    onOpenContracts,
    reqPages,
    reqFlows,
    pagesByEndpoint,
    reqMilestones,
    insights,
    isQuickSpec,
    hasHeavyPrdHeadings,
    pagesWithSpec,
    totalSpecCopyCount,
    copiedSpecKey,
    handleCopySpecItem,
    pageStatusCounts,
    pageStatusItems,
    donePagesCount,
    totalSubViewsCount,
    openPageMenu,
  } = m;
  return (
    <>
      {/* =================================================================== */}
      {/* TAB 1: REQUIREMENT OVERVIEW (1.9 Compact Business-First Layout)     */}
      {/* =================================================================== */}
      {(isGuest || activeTab === 'overview') && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
          {/* Left Main Column (8 cols on desktop, 12 in guest mode) */}
          <div className={`space-y-4 ${isGuest ? 'lg:col-span-12' : 'lg:col-span-8'}`}>
            {/* 1. Prototype Pages Matrix Grouped by Endpoint (Top Priority for Reviewers!) */}
            <section className="border border-[#dfe5ea] bg-white p-5">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f5] pb-3">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-review-700" />
                  <h2 className="text-[15px] font-bold text-[#283743]">
                    原型页面与子视图导航
                  </h2>
                  <small className="text-xs font-normal text-[#87929a]">
                    {reqPages.length} 个页面包 · {totalSubViewsCount} 个子视图/子屏
                  </small>
                </div>
                <span className="text-xs text-[#788792]">
                  点击任意页面直接进入交互原型{canChangeStatus ? ' · 右键切换页面状态' : ''}
                </span>
              </div>

              {pagesByEndpoint.length === 0 ? (
                <div className="border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-8 text-center text-xs text-[#64748b]">
                  该需求暂未关联原型页面
                </div>
              ) : (
                <div className="grid gap-5 md:grid-cols-2">
                  {pagesByEndpoint.map(group => {
                    const epFlows = reqFlows.filter(f => (f.endpointId ?? '__none__') === group.endpointId);
                    return (
                      <div key={group.endpointId} className="min-w-0">
                        <div className="mb-2 flex items-center justify-between border-b border-[#f1f5f9] pb-1.5">
                          <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#52616b]">
                            <Layers className="h-3.5 w-3.5 text-review-700" />
                            <span>{group.endpointName}</span>
                          </h3>
                          <span className="font-mono text-[11px] text-[#89949f]">
                            {epFlows.length > 0 ? `${epFlows.length} 条主流程 · ${group.pages.length} 屏` : `${group.pages.length} 页`}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {epFlows.length > 0
                            ? epFlows.map((fl, fIdx) => {
                                const firstPageId = fl.nodes[0]?.pageId;
                                const totalScreens = fl.nodes.reduce((acc, n) => acc + 1 + n.branches.length, 0);
                                return (
                                  <button
                                    key={fl.id}
                                    type="button"
                                    disabled={!firstPageId}
                                    onClick={() => {
                                      if (firstPageId) onSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                                    }}
                                    className="group flex w-full items-center justify-between gap-2.5 rounded-[4px] border border-[#e6eaed] bg-[#fafbfc] px-3 py-2.5 text-left transition hover:border-[#eeab6f] hover:bg-[#fff8f0]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="inline-flex items-center gap-1 rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                          <GitBranch className="h-2.5 w-2.5" />
                                          {fl.projectFlowCode || `F${fIdx + 1}`}
                                        </span>
                                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                          {fl.nodes.length} 主步 · {totalScreens} 屏
                                        </span>
                                      </div>
                                      <div className="mt-1 truncate text-[13px] font-semibold text-[#304350] group-hover:text-[#b95400]">
                                        {fl.title}
                                      </div>
                                      {fl.description && (
                                        <div className="mt-0.5 truncate text-[11px] text-[#788792]">
                                          {fl.description}
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {!hideStatus && (
                                        <ReviewStatusBadge
                                          status={fl.reviewStatus || 'ready'}
                                          kind="page"
                                          compact
                                          interactive={canChangeStatus}
                                          onClick={e => {
                                            if (!canChangeStatus) return;
                                            e.preventDefault();
                                            e.stopPropagation();
                                            m.onOpenStatusMenu({
                                              x: e.clientX,
                                              y: e.clientY,
                                              kind: 'flow',
                                              id: fl.id,
                                              code: fl.projectFlowCode || undefined,
                                              title: fl.title,
                                              currentStatus: fl.reviewStatus || 'ready',
                                            });
                                          }}
                                        />
                                      )}
                                      <span
                                        aria-hidden="true"
                                        className="shrink-0 text-xs font-bold text-[#94a3b8] transition group-hover:translate-x-0.5 group-hover:text-[#c95d08]"
                                      >
                                        进入画板 →
                                      </span>
                                    </div>
                                  </button>
                                );
                              })
                            : group.pages.map(pg => {
                                const entryCount = pg.entries?.length ?? 0;
                                return (
                                  <button
                                    key={pg.id}
                                    type="button"
                                    onClick={() => onSelect({ type: 'page', id: pg.id })}
                                    onContextMenu={e => openPageMenu(e, pg)}
                                    className="group flex w-full items-center justify-between gap-2.5 rounded-[3px] border border-[#e6eaed] bg-[#fafbfc] px-3 py-2.5 text-left transition hover:border-[#eeab6f] hover:bg-[#fff8f0]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <small className="font-mono text-[10.5px] font-semibold text-[#89949f] group-hover:text-[#b95400]">
                                          {pg.code}
                                        </small>
                                        {entryCount > 1 && (
                                          <span className="rounded bg-[#eef2f6] px-1.5 py-0.2 text-[10px] font-medium text-[#64748b] group-hover:bg-review-100 group-hover:text-review-800">
                                            {entryCount} 子视图
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 truncate text-[13px] font-semibold text-[#304350] group-hover:text-[#b95400]">
                                        {pg.title}
                                      </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2">
                                      {!hideStatus && (
                                        <ReviewStatusBadge
                                          status={pg.status}
                                          kind="page"
                                          compact
                                          interactive={canChangeStatus}
                                          onClick={e => openPageMenu(e, pg)}
                                        />
                                      )}
                                      <span
                                        aria-hidden="true"
                                        className="text-xs font-bold text-[#94a3b8] transition group-hover:translate-x-0.5 group-hover:text-[#c95d08]"
                                      >
                                        →
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 1.5 Page Field Rules & Modal Copy Quick Digest (quick_spec or whenever pages carry specMd) */}
            {(isQuickSpec || pagesWithSpec.length > 0) && (
              <section className="border border-[#dfe5ea] border-t-[3px] border-t-review-500 bg-white p-5">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f5] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <MessageSquareQuote className="h-4 w-4 text-review-600" />
                    <h2 className="text-[15px] font-bold text-[#283743]">
                      本需求页面字段规则与弹窗文案速览
                    </h2>
                    <span className="rounded-full border border-review-200 bg-review-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-review-700">
                      {pagesWithSpec.length} 页已附旁注 · {totalSpecCopyCount} 条可复制文案
                    </span>
                  </div>
                  <span className="text-xs text-[#788792]">
                    点击文案胶囊即可一键复制，点击右侧按钮直达对应页面
                  </span>
                </div>

                {pagesWithSpec.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-emerald-200 bg-emerald-50/40 px-4 py-3.5 text-xs text-teal-900">
                    <span>
                      本需求采用页面旁注交付模式，打开具体页面即可在右侧说明面板查看或补充字段校验与弹窗提示文案。
                    </span>
                    {reqPages[0] && (
                      <button
                        type="button"
                        onClick={() => onSelect({ type: 'page', id: reqPages[0].id })}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-teal-800 transition hover:bg-emerald-50"
                      >
                        <span>进入首张页面查看</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pagesWithSpec.map(({ page: pg, parsed }) => {
                      const logicLines = parsed.logicMd
                        .split(/\r?\n/)
                        .map(l => l.trim())
                        .filter(l => l && !/^#{1,3}\s+/.test(l))
                        .map(cleanBulletLine)
                        .filter(Boolean)
                        .slice(0, 4);

                      return (
                        <div
                          key={pg.id}
                          className="rounded-lg border border-[#e6eaed] bg-[#fafbfc] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#334155]">
                                {pg.code}
                              </span>
                              <span className="truncate text-[13.5px] font-bold text-[#1e293b]">
                                {pg.title}
                              </span>
                              <span className="rounded-full bg-review-100/80 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-review-700">
                                {parsed.copyItems.length} 条文案
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => onSelect({ type: 'page', id: pg.id })}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#e1cbb7] bg-white px-2.5 py-1 text-xs font-semibold text-[#a64b00] transition hover:border-[var(--review-brand)] hover:bg-[#fff8f0]"
                            >
                              <span>直达该页面</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>

                          {parsed.copyItems.length > 0 && (
                            <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                              {parsed.copyItems.map((item, idx) => {
                                const copyKey = `${pg.id}-${idx}`;
                                const isCopied = copiedSpecKey === copyKey;
                                return (
                                  <button
                                    key={copyKey}
                                    type="button"
                                    onClick={() => void handleCopySpecItem(item.copyText, copyKey)}
                                    title="点击一键复制该提示/弹窗文案"
                                    className="group flex items-start justify-between gap-2 rounded border border-slate-200/90 bg-white px-2.5 py-2 text-left text-xs transition hover:border-review-300 hover:bg-review-50/40"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <span className="font-semibold text-slate-600">
                                        {item.trigger}：
                                      </span>
                                      <span className="font-medium text-slate-900">
                                        「{item.copyText}」
                                      </span>
                                    </div>
                                    <span className="mt-0.5 shrink-0 text-slate-400 group-hover:text-review-600">
                                      {isCopied ? (
                                        <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {logicLines.length > 0 && (
                            <ul className="mt-2.5 space-y-1 border-t border-slate-200/70 pt-2 text-xs leading-relaxed text-[#52616b]">
                              {logicLines.map((line, idx) => (
                                <li key={idx} className="flex items-start gap-1.5">
                                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-review-400" />
                                  <span>{line.replace(/\*\*/g, '')}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* 2. Background & Business Goal Card (noise-free in lightweight quick_spec mode) */}
            {(() => {
              const bgText = insights.background || requirement.summary?.trim() || '';
              const goalText = insights.goal || requirement.summary?.trim() || '';

              if (isQuickSpec && !hasHeavyPrdHeadings) {
                if (!bgText && !goalText) return null;
                const showDistinctGoal = Boolean(goalText && goalText !== bgText);
                return (
                  <section
                    className={`grid gap-5 border border-[#dfe5ea] border-t-[3px] border-t-emerald-500 bg-white p-5 ${
                      showDistinctGoal ? 'md:grid-cols-2' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#283743]">
                        <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                        <span>变更背景与摘要</span>
                      </h2>
                      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#52616b]">
                        {bgText}
                      </p>
                    </div>
                    {showDistinctGoal && (
                      <div className="min-w-0 border-t border-[#e5e9ed] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-5">
                        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#283743]">
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" />
                          <span>本次变更目标</span>
                        </h2>
                        <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#52616b]">
                          {goalText}
                        </p>
                      </div>
                    )}
                  </section>
                );
              }

              if (isGuest && !insights.background) return null;

              return (
                <section className="grid gap-5 border border-[#dfe5ea] border-t-[3px] border-t-[#e6a362] bg-white p-5 md:grid-cols-2">
                  <div className="min-w-0">
                    <h2 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#283743]">
                      <Sparkles className="h-3.5 w-3.5 text-[#d97706]" />
                      <span>需求背景与现状</span>
                    </h2>
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#52616b]">
                      {bgText ||
                        '尚未单独记录背景摘要，请点击右上角「阅读 PRD 全文」查看完整规格。'}
                    </p>
                  </div>

                  <div className="min-w-0 border-t border-[#e5e9ed] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-5">
                    <h2 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#283743]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" />
                      <span>业务目标与核心价值</span>
                    </h2>
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#52616b]">
                      {goalText || '围绕该需求提供闭环的页面交互与业务规则支撑。'}
                    </p>
                  </div>
                </section>
              );
            })()}

            {/* 3. Main Business Flow Steps (1.9 .req-flow style, shown when extracted from PRD) */}
            {!isGuest && insights.flowSteps.length > 0 && (
              <section className="border border-[#dfe5ea] bg-white p-5">
                <h2 className="mb-3 text-sm font-bold text-[#283743]">主业务链路与流程步骤</h2>
                <ol className="grid gap-2.5 sm:grid-cols-2">
                  {insights.flowSteps.map((step, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 border-l-2 border-[#f4bc82] bg-[#fff8ef] px-3 py-2.5 text-[12.5px] leading-relaxed text-[#334155]"
                    >
                      <span className="font-mono text-[11px] font-bold text-[#ba713a]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1">{step.replace(/\*\*/g, '')}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* 4. Core Business Rules & State Constraints (1.9 .req-rule style) */}
            {!isGuest && (insights.rules.length > 0 || insights.scopeItems.length > 0) && (
              <section className="border border-[#dfe5ea] bg-white p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#283743]">
                    核心业务规则与范围边界
                  </h2>
                  {canViewPrd && (
                    <button
                      type="button"
                      onClick={() => onChangeTab('prd')}
                      className="text-xs font-semibold text-[#b95400] hover:underline"
                    >
                      {isQuickSpec ? '查看变更单原文 →' : '查看完整 PRD 章节 →'}
                    </button>
                  )}
                </div>

                {insights.rules.length > 0 && (
                  <div className="divide-y divide-[#edf0f3]">
                    {insights.rules.slice(0, 6).map((rule, idx) => (
                      <div key={idx} className={idx === 0 ? 'pb-2.5' : 'py-2.5'}>
                        <h3 className="text-[12.5px] font-bold text-[#283743]">{rule.title}</h3>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#61717e]">
                          {rule.content.replace(/\*\*/g, '')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {insights.scopeItems.length > 0 && (
                  <div className={insights.rules.length > 0 ? 'mt-3 border-t border-[#edf0f3] pt-3' : ''}>
                    <h3 className="mb-1.5 text-xs font-bold text-[#52616b]">范围与边界约束</h3>
                    <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed text-[#61717e]">
                      {insights.scopeItems.slice(0, 5).map((item, idx) => (
                        <li key={idx}>{item.replace(/\*\*/g, '')}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Right Sidebar Column (4 cols on desktop, hidden in guest mode) */}
          {!isGuest && (
            <aside className="space-y-4 lg:col-span-4">
              {/* 1. Requirement & Page Dev Status Breakdown */}
              {!hideStatus && (
                <section className="border border-[#dfe5ea] bg-white p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#52616b]">
                      本需求页面研发进度
                    </h2>
                    <span className="font-mono text-xs font-bold text-[#283743]">
                      {donePagesCount} / {reqPages.length} 页已完成
                    </span>
                  </div>

                  <div className="mt-2.5 flex h-2 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                    {reqPages.length > 0 &&
                      pageStatusItems.map(st => {
                        const cnt = pageStatusCounts.get(st.key) ?? 0;
                        if (cnt === 0) return null;
                        return (
                          <div
                            key={st.key}
                            style={{
                              width: `${(cnt / reqPages.length) * 100}%`,
                              backgroundColor: st.barColor,
                            }}
                            title={`${st.label}: ${cnt}`}
                          />
                        );
                      })}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {pageStatusItems
                      .filter(st => (pageStatusCounts.get(st.key) ?? 0) > 0)
                      .map(st => (
                        <span
                          key={st.key}
                          className="inline-flex items-center gap-1 rounded border border-[#e6eaed] bg-[#f8fafc] px-2 py-0.5 text-[11px] font-medium text-[#475569]"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: st.barColor }}
                          />
                          {st.label} · {pageStatusCounts.get(st.key)}
                        </span>
                      ))}
                  </div>
                </section>
              )}

              {/* 2. Pending Questions Alert Card (1.9 .req-pending style) */}
              {insights.pending.length > 0 && (
                <section className="border border-[#eedac1] bg-[#fffbf5] p-4">
                  <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-review-800">
                    <ShieldAlert className="h-3.5 w-3.5 text-[#d97706]" />
                    <span>待明确事项与风险提示</span>
                  </h2>
                  <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#7c2d12]">
                    {insights.pending.map((item, idx) => (
                      <li key={idx}>{item.replace(/\*\*/g, '')}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 3. Roles & Responsibilities (1.9 .req-role style) */}
              {insights.roles.length > 0 && (
                <section className="border border-[#dfe5ea] bg-white p-4">
                  <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#283743]">
                    <Users className="h-3.5 w-3.5 text-[#0284c7]" />
                    <span>涉及角色与分工</span>
                  </h2>
                  <div className="divide-y divide-[#edf0f3]">
                    {insights.roles.map((role, idx) => (
                      <div key={idx} className={idx === 0 ? 'pb-2' : 'py-2'}>
                        <h3 className="text-xs font-bold text-[#283743]">{role.name}</h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#61717e]">
                          {role.responsibility}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* 4. Acceptance Criteria Checklist (1.9 .req-checks style) */}
              {insights.acceptance.length > 0 && (
                <section className="border border-[#dfe5ea] bg-white p-4">
                  <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#283743]">
                    <ListChecks className="h-3.5 w-3.5 text-[#059669]" />
                    <span>验收核对重点</span>
                  </h2>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-[#52616b]">
                    {insights.acceptance.slice(0, 6).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--review-brand)]" />
                        <span>{item.replace(/\*\*/g, '')}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 5. Current Specification Source & Milestones (1.9 .req-evidence style) */}
              <section className="border border-[#dfe5ea] bg-[#f9fafb] p-4">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold text-[#283743]">
                    <Clock className="h-3.5 w-3.5 text-review-700" />
                    <span>当前业务依据与版本记录</span>
                  </h2>
                  <span
                    className={
                      requirement.previewSource === 'draft'
                        ? 'rounded border border-[#f59e0b] bg-[#fef3c7] px-1.5 py-0.5 text-[10.5px] font-bold text-[#92400e]'
                        : 'rounded bg-[#fff4e8] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#b95400]'
                    }
                  >
                    {requirement.previewSource === 'milestone'
                      ? `定稿 v${requirement.confirmedVersion}`
                      : requirement.previewSource === 'snapshot'
                        ? '正式发布版本'
                        : requirement.previewSource === 'draft'
                          ? '未定稿 · 内部草稿'
                          : '暂无定稿'}
                  </span>
                </div>

                {reqMilestones.length > 0 ? (
                  <ul className="mt-2.5 space-y-2">
                    {reqMilestones.slice(0, 5).map(ms => (
                      <li
                        key={ms.id}
                        className="border border-[#e5e9ed] bg-white px-2.5 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#283743]">
                            v{ms.version} · {ms.label || ms.entityType}
                          </span>
                          <span className="text-[10.5px] text-[#94a3b8]">
                            {formatReviewDate(ms.confirmedAt)}
                          </span>
                        </div>
                        {ms.note && (
                          <p className="mt-0.5 text-[11px] text-[#64748b]">{ms.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-[#64748b]">
                    当前展示已同步的需求规格与原型基线。
                  </p>
                )}

                {canViewContracts && contracts.length > 0 && (
                  <div className="mt-3 border-t border-[#e5e9ed] pt-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1 font-semibold text-[#475569]">
                        <BookOpen className="h-3.5 w-3.5 text-[#8b5cf6]" />
                        关联 OpenAPI 契约 ({contracts.length})
                      </span>
                      <button
                        type="button"
                        onClick={onOpenContracts}
                        className="font-semibold text-[#b95400] hover:underline"
                      >
                        查看接口 →
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </aside>
          )}
        </div>
      )}
    </>
  );
}
