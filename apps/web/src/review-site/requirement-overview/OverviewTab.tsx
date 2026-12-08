import { ArrowRight, BookOpen, Check, CheckCircle2, Clock, Copy, FileCode2, GitBranch, Layers, ListChecks, MessageSquareQuote, ShieldAlert, Sparkles, Users } from 'lucide-react';

import { MarkdownRenderer, renderInline } from '../../components/MarkdownRenderer';

import { ReviewStatusBadge } from '../badges';

import { cleanBulletLine, excerptLines } from './parsePrdInsights';

import type { RequirementOverviewModel } from './useRequirementOverviewModel';
import { formatTimestamp } from '../../lib/format';

const CARD_CLS =
  'rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]';

function calmProgressColor(statusKey: string): string {
  switch (statusKey) {
    case 'done':
    case 'completed':
    case 'released':
      return '#059669';
    case 'developing':
    case 'in_progress':
    case 'testing':
    case 'reviewing':
      return '#1c1917';
    case 'ready':
      return '#78716c';
    case 'blocked':
    case 'rejected':
      return '#b45309';
    default:
      return '#d6d3cd';
  }
}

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
      {/* TAB 1: REQUIREMENT OVERVIEW (Warm Editorial A1 Layout)              */}
      {/* =================================================================== */}
      {(isGuest || activeTab === 'overview') && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
          {/* Left Main Column (8 cols on desktop, 12 in guest mode) */}
          <div className={`space-y-4 ${isGuest ? 'lg:col-span-12' : 'lg:col-span-8'}`}>
            {/* 1. Prototype Pages & Flows Matrix Grouped by Endpoint */}
            <section className={`${CARD_CLS} p-5`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#efede8] pb-3">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-[#57534e]" />
                  <h2 className="text-[15px] font-semibold text-[#1c1917]">
                    原型页面与子视图导航
                  </h2>
                  <small className="text-xs font-normal text-[#78716c]">
                    {reqPages.length} 个页面包 · {totalSubViewsCount} 个子视图/子屏
                  </small>
                </div>
              </div>

              {pagesByEndpoint.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#e2dfd8] bg-[#faf9f6] p-8 text-center text-xs text-[#78716c]">
                  该需求暂未关联原型页面
                </div>
              ) : (
                <div className="grid gap-5 md:grid-cols-2">
                  {pagesByEndpoint.map(group => {
                    const epFlows = reqFlows.filter(f => (f.endpointId ?? '__none__') === group.endpointId);
                    return (
                      <div key={group.endpointId} className="min-w-0">
                        <div className="mb-2.5 flex items-center justify-between border-b border-[#f0eeea] pb-1.5">
                          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#44403c]">
                            <Layers className="h-3.5 w-3.5 text-[#78716c]" />
                            <span>{group.endpointName}</span>
                          </h3>
                          <span className="font-mono text-[11px] text-[#a8a29e]">
                            {epFlows.length > 0 ? `${epFlows.length} 条主流程 · ${group.pages.length} 屏` : `${group.pages.length} 页`}
                          </span>
                        </div>
                        <div className="space-y-2">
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
                                    onContextMenu={e => m.openStatus(e, 'flow', fl)}
                                    className="group flex w-full flex-col gap-1.5 rounded-lg border border-[#ebe8e2] bg-[#faf9f6]/60 px-3.5 py-2.5 text-left transition hover:border-[#d6d3cd] hover:bg-white hover:shadow-xs disabled:opacity-50"
                                  >
                                    <div className="flex w-full items-center justify-between gap-2">
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                                          <GitBranch className="h-2.5 w-2.5 text-[#78716c]" />
                                          {fl.projectFlowCode || `F${fIdx + 1}`}
                                        </span>
                                        <span className="truncate font-mono text-[11px] text-[#78716c]">
                                          {fl.nodes.length} 主步 · {totalScreens} 屏
                                        </span>
                                      </div>
                                      <div className="flex shrink-0 items-center gap-2">
                                        {!hideStatus && canChangeStatus && (
                                          <ReviewStatusBadge
                                            status={fl.reviewStatus || 'ready'}
                                            kind="page"
                                            compact
                                            interactive
                                            onClick={e => m.openStatus(e, 'flow', fl)}
                                          />
                                        )}
                                        <span
                                          aria-hidden="true"
                                          className="text-xs font-medium text-[#a8a29e] transition group-hover:translate-x-0.5 group-hover:text-[#1c1917]"
                                        >
                                          →
                                        </span>
                                      </div>
                                    </div>
                                    <div className="truncate text-[13px] font-semibold text-[#1c1917]">
                                      {fl.title}
                                    </div>
                                    {fl.description && (
                                      <div className="truncate text-[11.5px] text-[#78716c]">
                                        {fl.description}
                                      </div>
                                    )}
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
                                    className="group flex w-full flex-col gap-1 rounded-lg border border-[#ebe8e2] bg-[#faf9f6]/60 px-3.5 py-2.5 text-left transition hover:border-[#d6d3cd] hover:bg-white hover:shadow-xs"
                                  >
                                    <div className="flex w-full items-center justify-between gap-2">
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span className="shrink-0 rounded-md border border-[#e2dfd8] bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                                          {pg.code}
                                        </span>
                                        {entryCount > 1 && (
                                          <span className="truncate font-mono text-[11px] text-[#78716c]">
                                            {entryCount} 子视图
                                          </span>
                                        )}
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
                                          className="text-xs font-medium text-[#a8a29e] transition group-hover:translate-x-0.5 group-hover:text-[#1c1917]"
                                        >
                                          →
                                        </span>
                                      </div>
                                    </div>
                                    <div className="truncate text-[13px] font-semibold text-[#1c1917]">
                                      {pg.title}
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
              <section className={`${CARD_CLS} p-5`}>
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#efede8] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <MessageSquareQuote className="h-4 w-4 text-[#57534e]" />
                    <h2 className="text-[15px] font-semibold text-[#1c1917]">
                      本需求页面字段规则与弹窗文案速览
                    </h2>
                    <span className="rounded-md bg-[#f5f4f0] px-2 py-0.5 font-mono text-[11px] font-medium text-[#57534e]">
                      {pagesWithSpec.length} 页已附旁注 · {totalSpecCopyCount} 条可复制文案
                    </span>
                  </div>
                </div>

                {pagesWithSpec.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[#e2dfd8] bg-[#faf9f6] px-4 py-3.5 text-xs text-[#57534e]">
                    <span>
                      本需求采用页面旁注交付模式，打开具体页面即可在右侧说明面板查看或补充字段校验与弹窗提示文案。
                    </span>
                    {reqPages[0] && (
                      <button
                        type="button"
                        onClick={() => onSelect({ type: 'page', id: reqPages[0].id })}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
                      >
                        <span>进入首张页面查看</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pagesWithSpec.map(({ page: pg, parsed }) => {
                      const logicLines = excerptLines(parsed.logicMd)
                        .map(l => l.trim())
                        .filter(l => l && !/^#{1,3}\s+/.test(l))
                        .map(cleanBulletLine)
                        .filter(Boolean)
                        .slice(0, 4);

                      return (
                        <div
                          key={pg.id}
                          className="rounded-lg border border-[#ebe8e2] bg-[#faf9f6]/70 p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="rounded-md border border-[#e2dfd8] bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                                {pg.code}
                              </span>
                              <span className="truncate text-[13.5px] font-semibold text-[#1c1917]">
                                {pg.title}
                              </span>
                              <span className="rounded-md bg-[#efede8] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#57534e]">
                                {parsed.copyItems.length} 条文案
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => onSelect({ type: 'page', id: pg.id })}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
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
                                    className="group flex items-start justify-between gap-2 rounded-md border border-[#e7e5e0] bg-white px-2.5 py-2 text-left text-xs transition hover:border-[#d6d3cd] hover:bg-[#faf9f6]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <span className="font-medium text-[#78716c]">
                                        {item.trigger}：
                                      </span>
                                      <span className="font-medium text-[#1c1917]">
                                        「{item.copyText}」
                                      </span>
                                    </div>
                                    <span className="mt-0.5 shrink-0 text-[#a8a29e] group-hover:text-[#1c1917]">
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
                            <ul className="mt-2.5 space-y-1 border-t border-[#efede8] pt-2 text-xs leading-relaxed text-[#57534e]">
                              {logicLines.map((line, idx) => (
                                <li key={idx} className="flex items-start gap-1.5">
                                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#a8a29e]" />
                                  {line.startsWith('```')
                                    ? <MarkdownRenderer fontSize="sm" content={line} />
                                    : <span>{renderInline(line)}</span>}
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
                    className={`${CARD_CLS} grid gap-5 p-5 ${
                      showDistinctGoal ? 'md:grid-cols-2' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#1c1917]">
                        <Sparkles className="h-3.5 w-3.5 text-[#78716c]" />
                        <span>变更背景与摘要</span>
                      </h2>
                      <MarkdownRenderer fontSize="sm" content={bgText} />
                    </div>
                    {showDistinctGoal && (
                      <div className="min-w-0 border-t border-[#efede8] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-5">
                        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#1c1917]">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          <span>本次变更目标</span>
                        </h2>
                        <MarkdownRenderer fontSize="sm" content={goalText} />
                      </div>
                    )}
                  </section>
                );
              }

              if (isGuest && !insights.background) return null;

              return (
                <section className={`${CARD_CLS} grid gap-5 p-5 md:grid-cols-2`}>
                  <div className="min-w-0">
                    <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#1c1917]">
                      <Sparkles className="h-3.5 w-3.5 text-[#78716c]" />
                      <span>需求背景与现状</span>
                    </h2>
                    <MarkdownRenderer fontSize="sm" content={bgText || '尚未单独记录背景摘要，请点击右上角「阅读 PRD 全文」查看完整规格。'} />
                  </div>

                  <div className="min-w-0 border-t border-[#efede8] pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-5">
                    <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[#1c1917]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>业务目标与核心价值</span>
                    </h2>
                    <MarkdownRenderer fontSize="sm" content={goalText || '围绕该需求提供闭环的页面交互与业务规则支撑。'} />
                  </div>
                </section>
              );
            })()}

            {/* 3. Main Business Flow Steps */}
            {!isGuest && insights.flowSteps.length > 0 && (
              <section className={`${CARD_CLS} p-5`}>
                <h2 className="mb-3 text-sm font-semibold text-[#1c1917]">主业务链路与流程步骤</h2>
                <ol className="grid gap-2.5 sm:grid-cols-2">
                  {insights.flowSteps.map((step, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 rounded-lg border border-[#ebe8e2] bg-[#faf9f6] px-3 py-2.5 text-[12.5px] leading-relaxed text-[#44403c]"
                    >
                      <span className="font-mono text-[11px] font-semibold text-[#78716c]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1">{renderInline(step)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* 4. Core Business Rules & State Constraints */}
            {!isGuest && (insights.rules.length > 0 || insights.scopeItems.length > 0) && (
              <section className={`${CARD_CLS} p-5`}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[#1c1917]">
                    核心业务规则与范围边界
                  </h2>
                  {canViewPrd && (
                    <button
                      type="button"
                      onClick={() => onChangeTab('prd')}
                      className="text-xs font-medium text-[#57534e] transition hover:text-[#1c1917] hover:underline"
                    >
                      {isQuickSpec ? '查看变更单原文 →' : '查看完整 PRD 章节 →'}
                    </button>
                  )}
                </div>

                {insights.rules.length > 0 && (
                  <div className="divide-y divide-[#efede8]">
                    {insights.rules.slice(0, 6).map((rule, idx) => (
                      <div key={idx} className={idx === 0 ? 'pb-2.5' : 'py-2.5'}>
                        <h3 className="text-[12.5px] font-semibold text-[#1c1917]">{renderInline(rule.title)}</h3>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#57534e]">
                          {renderInline(rule.content)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {insights.scopeItems.length > 0 && (
                  <div className={insights.rules.length > 0 ? 'mt-3 border-t border-[#efede8] pt-3' : ''}>
                    <h3 className="mb-1.5 text-xs font-semibold text-[#44403c]">范围与边界约束</h3>
                    <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed text-[#57534e]">
                      {insights.scopeItems.slice(0, 5).map((item, idx) => (
                        <li key={idx}>{renderInline(item)}</li>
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
                <section className={`${CARD_CLS} p-4`}>
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-[#57534e]">
                      本需求页面研发进度
                    </h2>
                    <span className="font-mono text-xs font-semibold text-[#1c1917]">
                      {donePagesCount} / {reqPages.length} 页已完成
                    </span>
                  </div>

                  <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]">
                    {reqPages.length > 0 &&
                      pageStatusItems.map(st => {
                        const cnt = pageStatusCounts.get(st.key) ?? 0;
                        if (cnt === 0) return null;
                        return (
                          <div
                            key={st.key}
                            style={{
                              width: `${(cnt / reqPages.length) * 100}%`,
                              backgroundColor: calmProgressColor(st.key),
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
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#ebe8e2] bg-[#faf9f6] px-2 py-0.5 text-[11px] font-medium text-[#57534e]"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: calmProgressColor(st.key) }}
                          />
                          {st.label} · {pageStatusCounts.get(st.key)}
                        </span>
                      ))}
                  </div>
                </section>
              )}

              {/* 2. Pending Questions & Risk Alert Card */}
              {insights.pending.length > 0 && (
                <section className="rounded-xl border border-[#e7e2d5] border-l-[3px] border-l-[#c4a875] bg-[#faf8f3] p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
                  <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#1c1917]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[#a16207]" />
                    <span>待明确事项与风险提示</span>
                  </h2>
                  <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#57534e]">
                    {insights.pending.map((item, idx) => (
                      <li key={idx}>{renderInline(item)}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 3. Roles & Responsibilities */}
              {insights.roles.length > 0 && (
                <section className={`${CARD_CLS} p-4`}>
                  <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#1c1917]">
                    <Users className="h-3.5 w-3.5 text-[#78716c]" />
                    <span>涉及角色与分工</span>
                  </h2>
                  <div className="divide-y divide-[#efede8]">
                    {insights.roles.map((role, idx) => (
                      <div key={idx} className={idx === 0 ? 'pb-2' : 'py-2'}>
                        <h3 className="text-xs font-semibold text-[#1c1917]">{renderInline(role.name)}</h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#57534e]">
                          {renderInline(role.responsibility)}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* 4. Acceptance Criteria Checklist */}
              {insights.acceptance.length > 0 && (
                <section className={`${CARD_CLS} p-4`}>
                  <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#1c1917]">
                    <ListChecks className="h-3.5 w-3.5 text-emerald-600" />
                    <span>验收核对重点</span>
                  </h2>
                  <ul className="space-y-2 text-xs leading-relaxed text-[#44403c]">
                    {insights.acceptance.slice(0, 6).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3 w-3 shrink-0 text-[#a8a29e]" />
                        <span>{renderInline(item)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 5. Current Specification Source & Milestones */}
              <section className={`${CARD_CLS} p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#1c1917]">
                    <Clock className="h-3.5 w-3.5 text-[#78716c]" />
                    <span>当前业务依据与版本记录</span>
                  </h2>
                  <span
                    className={
                      requirement.previewSource === 'draft'
                        ? 'rounded-md border border-[#e7e2d5] bg-[#faf8f3] px-2 py-0.5 text-[10.5px] font-medium text-[#78716c]'
                        : 'rounded-md bg-[#f5f4f0] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#57534e]'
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
                        className="rounded-lg border border-[#ebe8e2] bg-[#faf9f6] px-2.5 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#1c1917]">
                            v{ms.version} · {ms.label || ms.entityType}
                          </span>
                          <span className="text-[10.5px] text-[#a8a29e]">
                            {formatTimestamp(ms.confirmedAt)}
                          </span>
                        </div>
                        {ms.note && (
                          <p className="mt-0.5 text-[11px] text-[#78716c]">{ms.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-[#78716c]">
                    当前展示已同步的需求规格与原型基线。
                  </p>
                )}

                {canViewContracts && contracts.length > 0 && (
                  <div className="mt-3 border-t border-[#efede8] pt-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-medium text-[#57534e]">
                        <BookOpen className="h-3.5 w-3.5 text-[#78716c]" />
                        关联 OpenAPI 契约 ({contracts.length})
                      </span>
                      <button
                        type="button"
                        onClick={onOpenContracts}
                        className="font-medium text-[#44403c] transition hover:text-[#1c1917] hover:underline"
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
