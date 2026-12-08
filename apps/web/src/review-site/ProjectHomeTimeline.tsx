import type { RequirementFlowView } from '@persim/shared';
import { Search } from 'lucide-react';
import { PriorityBadge, ReviewStatusBadge } from './badges';
import { HomeRequirementDeliverables } from './HomeRequirementDeliverables';
import type { TimelineFilter } from './project-home-stats';
import type { MainSelection, ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion, ViewMode } from './types';
import { formatDate } from '../lib/format';

/** Requirement update records: status filter tabs, search, and one row per requirement with its versions, flows and pages. */
export function ProjectHomeTimeline({ projectId, records, requirementCount, pageCount, requirementFlows, requirementProgress, pagesByReqId, versionsByReqId, latestMilestoneByEntityId, timelineFilter, timelineSearch, hideStatus, onTimelineFilterChange, onTimelineSearchChange, onNavigateMode }: {
  projectId: string;
  records: ReviewRequirement[];
  requirementCount: number;
  pageCount: number;
  requirementFlows: RequirementFlowView[];
  requirementProgress: { done: number; active: number };
  pagesByReqId: Map<string, ReviewPage[]>;
  versionsByReqId: Map<string, ReviewVersion[]>;
  latestMilestoneByEntityId: Map<string, ReviewMilestone>;
  timelineFilter: TimelineFilter;
  timelineSearch: string;
  hideStatus: boolean;
  onTimelineFilterChange: (filter: TimelineFilter) => void;
  onTimelineSearchChange: (search: string) => void;
  onNavigateMode: (mode: ViewMode, selection?: MainSelection) => void;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
      {/* Timeline Header */}
      <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-3 border-b border-[#ece9e2] bg-[#faf9f6] px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold text-[#1c1917]">需求更新记录</h2>
          <span className="text-[12px] text-[#78716c]">
            展示 {records.length} 条，共 {requirementCount} 项需求
            {requirementFlows.length > 0 ? ` · ${requirementFlows.length} 条主流程` : ''} · {pageCount} 个关联页面
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Filter Tabs: by status, so hidden for viewers who cannot see statuses */}
          {!hideStatus && <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#efede8] p-0.5">
            <button
              type="button"
              onClick={() => onTimelineFilterChange('all')}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                timelineFilter === 'all'
                  ? 'bg-white text-[#1c1917] shadow-2xs'
                  : 'text-[#57534e] hover:text-[#1c1917]'
              }`}
            >
              全部需求 ({requirementCount})
            </button>
            <button
              type="button"
              onClick={() => onTimelineFilterChange('active')}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                timelineFilter === 'active'
                  ? 'bg-white text-[#1c1917] shadow-2xs'
                  : 'text-[#57534e] hover:text-[#1c1917]'
              }`}
            >
              进行中・梳理中 ({requirementProgress.active})
            </button>
            <button
              type="button"
              onClick={() => onTimelineFilterChange('done')}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                timelineFilter === 'done'
                  ? 'bg-white text-[#1c1917] shadow-2xs'
                  : 'text-[#57534e] hover:text-[#1c1917]'
              }`}
            >
              已完成 ({requirementProgress.done})
            </button>
          </div>}

          {/* Search box */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#a8a29e]" />
            <input
              type="search"
              value={timelineSearch}
              onChange={e => onTimelineSearchChange(e.target.value)}
              placeholder="搜索需求或页面..."
              className="h-8 w-44 rounded-md border border-[#e2dfd8] bg-[#faf9f6] pl-7 pr-2.5 text-xs text-[#1c1917] placeholder-[#a8a29e] transition focus:border-[#1c1917] focus:bg-white focus:outline-none sm:w-52"
            />
          </div>
        </div>
      </div>

      {/* Timeline List */}
      <div className="px-5">
        {records.length === 0 ? (
          <p className="py-10 text-center text-xs text-[#78716c]">
            暂无匹配的需求更新记录
          </p>
        ) : (
          <div className="divide-y divide-[#f0eeea]">
            {records.map(r => {
              const rPages = pagesByReqId.get(r.id) ?? [];
              const rFlows = requirementFlows
                .filter(f => f.requirementId === r.id)
                .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
              const rVersions = versionsByReqId.get(r.id) ?? [];
              const latestMs = latestMilestoneByEntityId.get(r.id);
              const dateText =
                formatDate(r.updatedAt || r.confirmedAt || latestMs?.confirmedAt) ||
                '最新定稿';
              const summaryText =
                r.summary?.trim() ||
                latestMs?.note?.trim() ||
                (rPages.length > 0
                  ? `包含 ${rPages.map(p => `${p.code} ${p.title}`).join('、')} 等 ${rPages.length} 个原型页面规格。`
                  : '已纳入项目正式评审需求基线。');

              return (
                <article
                  key={r.id}
                  className="grid grid-cols-1 items-start gap-2.5 py-3.5 text-[#292524] sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4"
                >
                  {/* Left column: Date & Version tag */}
                  <div className="flex flex-wrap items-center gap-1.5 pr-2 pt-0.5 sm:flex-col sm:items-start sm:gap-1.5">
                    <time className="font-mono text-[11px] text-[#78716c]">
                      {dateText}
                    </time>
                    <div className="flex flex-wrap items-center gap-1">
                      {rVersions.length > 0 ? (
                        rVersions.map(v => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() =>
                              onNavigateMode('version', {
                                type: 'version',
                                versionId: v.id,
                              })
                            }
                            className="cursor-pointer rounded-md border border-[#e2e8f0] bg-[#f1f5f9] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#334155] transition hover:border-[#cbd5e1] hover:bg-[#e2e8f0] hover:text-[#0f172a]"
                          >
                            {v.code}
                          </button>
                        ))
                      ) : (
                        <span className="rounded-md border border-[#e7e5e0] bg-[#f5f4f0] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#78716c]">
                          {r.confirmedVersion > 0 ? `v${r.confirmedVersion}` : '未定稿'}
                        </span>
                      )}
                      <PriorityBadge priority={r.priority} compact />
                    </div>
                  </div>

                  {/* Right column: Requirement badge + Page badges + Summary */}
                  <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 lg:grid-cols-[minmax(240px,0.85fr)_minmax(260px,1.15fr)]">
                    {/* Clickable requirement badge button */}
                    <div className="flex min-w-0 flex-wrap items-start gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateMode('requirements', {
                            type: 'requirement',
                            id: r.id,
                            tab: 'overview',
                          })
                        }
                        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-[#ebe6dc] bg-[#faf9f6] px-2.5 py-1 text-left text-[11.5px] leading-[1.35] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0]"
                      >
                        <span className="shrink-0 font-mono text-[11.5px] font-semibold text-[#92400e]">
                          {r.code}
                        </span>
                        <span className="truncate text-[12px] font-semibold text-[#1c1917]">
                          {r.title}
                        </span>
                        {!hideStatus && (
                          <ReviewStatusBadge
                            status={r.status}
                            kind="requirement"
                            compact
                          />
                        )}
                      </button>
                    </div>

                    {/* Clickable associated flow chips + standalone page pills */}
                    <HomeRequirementDeliverables
                      projectId={projectId}
                      flows={rFlows}
                      pages={rPages}
                      hideStatus={hideStatus}
                      onNavigateMode={onNavigateMode}
                    />

                    {/* Summary / milestone note spanning full width */}
                    <p className="col-span-full m-0 text-[12px] leading-[1.55] text-[#78716c]">
                      {summaryText}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
