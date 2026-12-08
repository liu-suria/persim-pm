import type { RequirementFlowView } from '@persim/shared';
import { indexById } from '../lib/collections';
import { groupPagesByRequirement } from './page-directory';

import { reviewStatusMenuOpener } from './status-menu-event';

import { useMemo, useRef, useState } from 'react';

import { useSlidingIndicator } from '../components/ui/motion';

import { Calendar, Check, ExternalLink, FileCode2, FileText, GitBranch, History, Layers, Link2, Tag } from 'lucide-react';

import { PriorityBadge, ReviewStatusBadge } from './badges';

import { useReviewStatusConfig } from './statusConfig';
import type { MainSelection, ReviewEndpoint, ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion, StatusContextMenuState } from './types';
import { formatDate, formatTimestamp } from '../lib/format';
import { copyText } from '../lib/clipboard';
import { useFlash } from '../hooks/useFlash';

interface VersionOverviewViewProps {
  version: ReviewVersion;
  endpoints: ReviewEndpoint[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementFlows?: RequirementFlowView[];
  milestones: ReviewMilestone[];
  canChangeStatus: boolean;
  isGuest?: boolean;
  hideStatus?: boolean;
  onSelect: (target: MainSelection) => void;
  onOpenStatusMenu: (menu: StatusContextMenuState) => void;
  onCopySuccess?: (msg: string) => void;
}

export function VersionOverviewView({
  version,
  endpoints,
  requirements,
  pages,
  requirementFlows = [],
  milestones,
  canChangeStatus,
  isGuest = false,
  hideStatus = false,
  onSelect,
  onOpenStatusMenu,
  onCopySuccess,
}: VersionOverviewViewProps) {
  const { requirementStatuses, pageStatuses, normalizeStatusKey, getStatusDef } =
    useReviewStatusConfig();
  const [activeTab, setActiveTab] = useState<'scope' | 'milestones'>('scope');
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabIndicator = useSlidingIndicator(tabsRef, activeTab);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [copiedLink, flashCopiedLink] = useFlash(false);

  const handleCopyVersionLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('req');
      url.searchParams.delete('requirement');
      url.searchParams.delete('page');
      url.searchParams.delete('tab');
      url.searchParams.delete('entry');
      url.searchParams.set('view', 'version');
      url.searchParams.set('ver', version.code || version.id);
      if (!(await copyText(url.toString()))) throw new Error('复制失败');
      flashCopiedLink(true);
      onCopySuccess?.(`已复制版本直达链接：${version.code} ${version.title}`);
    } catch {
      onCopySuccess?.('复制链接失败，请手动复制地址栏链接');
    }
  };

  const endpointById = useMemo(() => indexById(endpoints), [endpoints]);

  const boundReqSet = useMemo(() => new Set(version.requirementIds), [version.requirementIds]);

  const versionReqs = useMemo(
    () => requirements.filter(r => boundReqSet.has(r.id)),
    [boundReqSet, requirements]
  );

  const versionPages = useMemo(
    () => pages.filter(pg => boundReqSet.has(pg.requirementId)),
    [boundReqSet, pages]
  );

  const versionFlows = useMemo(
    () => requirementFlows.filter(f => boundReqSet.has(f.requirementId)),
    [boundReqSet, requirementFlows]
  );

  const versionNonFlowPages = useMemo(() => {
    if (versionFlows.length === 0) return versionPages;
    const flowEpIds = new Set(versionFlows.map(f => f.endpointId).filter(Boolean));
    return versionPages.filter(pg => !pg.endpointId || !flowEpIds.has(pg.endpointId));
  }, [versionFlows, versionPages]);
  const versionNonFlowPageCount = versionNonFlowPages.length;

  const pagesByReqId = useMemo(() => groupPagesByRequirement(versionPages), [versionPages]);
  const flowsByReqId = useMemo(() => {
    const map = new Map<string, RequirementFlowView[]>();
    for (const fl of versionFlows) {
      const list = map.get(fl.requirementId) ?? [];
      list.push(fl);
      map.set(fl.requirementId, list);
    }
    return map;
  }, [versionFlows]);

  // Unified delivery progress: flows (flow.reviewStatus) + non-flow PC pages (page.status), matching top KPI!
  const deliveryUnits = useMemo(() => {
    if (versionFlows.length > 0) {
      return [
        ...versionFlows.map(f => ({ status: f.reviewStatus || 'ready' })),
        ...versionNonFlowPages.map(p => ({ status: p.status })),
      ];
    }
    return versionPages.length > 0 ? versionPages : versionReqs;
  }, [versionFlows, versionNonFlowPages, versionPages, versionReqs]);

  const progressKind = versionFlows.length > 0 || versionPages.length > 0 ? 'page' : 'requirement';
  const progressItems = deliveryUnits;
  const activeStatusDefs = progressKind === 'page' ? pageStatuses : requirementStatuses;
  const statusStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of progressItems) {
      const k = normalizeStatusKey(progressKind, item.status);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const baseKeys = new Set(activeStatusDefs.map(st => st.key));
    const list = activeStatusDefs.map(st => ({
      ...st,
      count: counts.get(st.key) ?? 0,
    }));
    for (const [k, cnt] of counts.entries()) {
      if (!baseKeys.has(k) && cnt > 0) {
        list.push({ ...getStatusDef(progressKind, k), count: cnt });
      }
    }
    return list.filter(st => st.count > 0);
  }, [activeStatusDefs, getStatusDef, normalizeStatusKey, progressItems, progressKind]);

  const doneCount = progressItems.filter(
    i => normalizeStatusKey(progressKind, i.status) === 'done'
  ).length;
  const completionPct =
    progressItems.length > 0 ? Math.round((doneCount / progressItems.length) * 100) : 0;

  const filteredReqs = useMemo(() => {
    if (statusFilter === 'all') return versionReqs;
    return versionReqs.filter(r => {
      if (normalizeStatusKey('requirement', r.status) === statusFilter) return true;
      const rPages = pagesByReqId.get(r.id) ?? [];
      return rPages.some(pg => normalizeStatusKey('page', pg.status) === statusFilter);
    });
  }, [normalizeStatusKey, pagesByReqId, statusFilter, versionReqs]);

  const versionMilestones = useMemo(() => {
    const pageIdSet = new Set(versionPages.map(p => p.id));
    return milestones.filter(
      m => boundReqSet.has(m.entityId) || pageIdSet.has(m.entityId)
    );
  }, [boundReqSet, milestones, versionPages]);

  const openStatus = reviewStatusMenuOpener(canChangeStatus, onOpenStatusMenu);

  const getCalmBarColor = (statusKey: string, fallback?: string) => {
    switch (statusKey) {
      case 'done':
      case 'launched':
      case 'completed':
        return '#059669';
      case 'ready':
      case 'confirmed':
      case 'approved':
        return '#1c1917';
      case 'in_progress':
      case 'developing':
      case 'testing':
      case 'reviewing':
      case 'in_review':
        return '#3b6ea5';
      case 'draft':
      case 'pending':
      case 'todo':
      case 'unstarted':
        return '#d6d3cd';
      default:
        return fallback || '#a8a29e';
    }
  };

  return (
    <div className="min-h-full bg-[#f5f4f0] text-[#1c1917]">
      <div className="mx-auto max-w-6xl space-y-5 px-5 py-6 sm:px-8">
        {/* Version Header Card (Charcoal / Cool Slate Container Identity) */}
        <section
          onContextMenu={e => openStatus(e, 'version', version)}
          className="overflow-hidden rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]"
        >
          {/* Subtle charcoal-slate top identity bar */}
          <div className="h-[3px] w-full bg-[#1e293b]" aria-hidden="true" />

          <div className="p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1">
                {/* Row 1: Version Identity Badge + Status + Dates */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[#1e293b] px-2.5 py-1 font-mono text-xs font-semibold tracking-wide text-white">
                    <Tag className="h-3.5 w-3.5 text-[#94a3b8]" />
                    <span className="font-sans text-[11px] font-medium text-[#cbd5e1]">版本</span>
                    <span>{version.code}</span>
                  </span>

                  {!hideStatus && (
                    <ReviewStatusBadge
                      status={version.status}
                      kind="version"
                      interactive={canChangeStatus}
                      onClick={e => openStatus(e, 'version', version)}
                    />
                  )}

                  {version.plannedDate && (
                    <span className="inline-flex items-center gap-1 text-xs text-[#78716c]">
                      <Calendar className="h-3.5 w-3.5 text-[#a8a29e]" />
                      <span>计划上线：</span>
                      <span className="font-medium tabular-nums text-[#1c1917]">{version.plannedDate}</span>
                    </span>
                  )}

                  {version.launchedDate && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 text-xs font-medium tabular-nums text-emerald-700">
                      已上线：{version.launchedDate}
                    </span>
                  )}
                </div>

                {/* Row 2: Version Title */}
                <h1 className="mt-2.5 text-xl font-semibold leading-snug tracking-tight text-[#1c1917] sm:text-[22px]">
                  {version.title}
                </h1>

                {/* Row 3: Release Notes / Summary */}
                {version.notes && (
                  <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#44403c]">
                    {version.notes}
                  </p>
                )}

                {/* Row 4: Inline Metadata Strip */}
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#78716c]">
                  <span className="inline-flex items-center gap-1">
                    <b className="font-semibold tabular-nums text-[#1c1917]">{versionReqs.length}</b>
                    <span>项需求</span>
                  </span>
                  <span className="text-[#d6d3cd]" aria-hidden="true">·</span>
                  {versionFlows.length > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      <b className="font-semibold tabular-nums text-[#1c1917]">{versionFlows.length}</b>
                      <span>条业务流程</span>
                      {versionNonFlowPageCount > 0 && (
                        <>
                          <span className="text-[#d6d3cd]" aria-hidden="true">/</span>
                          <b className="font-semibold tabular-nums text-[#1c1917]">{versionNonFlowPageCount}</b>
                          <span>个独立页</span>
                        </>
                      )}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <b className="font-semibold tabular-nums text-[#1c1917]">{versionPages.length}</b>
                      <span>个涉及页面</span>
                    </span>
                  )}
                  {!hideStatus && (
                    <>
                      <span className="text-[#d6d3cd]" aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <span>交付完成率</span>
                        <b className="font-semibold tabular-nums text-[#059669]">{completionPct}%</b>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Right Actions: Neutral Secondary Action */}
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyVersionLink()}
                  title="复制本版本直达链接（他人点开自动定位并展开本版本）"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
                >
                  {copiedLink ? (
                    <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5 text-[#78716c]" />
                  )}
                  <span>{copiedLink ? '已复制链接' : '复制直达链接'}</span>
                </button>
              </div>
            </div>

            {/* Status Summary Cells */}
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[#ece9e2] bg-[#faf9f6] px-4 py-3">
                <div className="text-[11px] font-medium text-[#78716c]">包含需求</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[#1c1917]">
                  {versionReqs.length}
                </div>
              </div>
              <div className="rounded-lg border border-[#ece9e2] bg-[#faf9f6] px-4 py-3">
                <div className="text-[11px] font-medium text-[#78716c]">
                  {versionFlows.length > 0 ? '流程与页面' : '涉及页面'}
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[#1c1917]">
                  {versionFlows.length > 0
                    ? `${versionFlows.length} 流程${versionNonFlowPageCount > 0 ? ` · ${versionNonFlowPageCount} 页` : ''}`
                    : versionPages.length}
                </div>
              </div>
              {!hideStatus && (
                <div className="col-span-2 rounded-lg border border-[#ece9e2] bg-[#faf9f6] px-4 py-3 sm:col-span-1">
                  <div className="text-[11px] font-medium text-[#78716c]">交付完成率</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-lg font-semibold tabular-nums text-[#059669]">
                      {completionPct}%
                    </span>
                    <span className="text-xs tabular-nums text-[#78716c]">
                      {doneCount} / {progressItems.length} 项已完成
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Segmented Dev Progress Bar */}
            {!hideStatus && (
              <div className="mt-5 border-t border-[#efede8] pt-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#44403c]">研发与测试进度分布</span>
                  <span className="tabular-nums text-[#78716c]">
                    共 <b className="font-semibold text-[#1c1917]">{progressItems.length}</b> 项（已完成{' '}
                    <b className="font-semibold text-[#1c1917]">{doneCount}</b>）
                  </span>
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]">
                  {statusStats.map(st => (
                    <div
                      key={st.key}
                      title={`${st.label}：${st.count}`}
                      style={{
                        width: `${(st.count / Math.max(1, progressItems.length)) * 100}%`,
                        backgroundColor: getCalmBarColor(st.key, st.barColor),
                      }}
                      className="h-full ui-meter"
                    />
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                      statusFilter === 'all'
                        ? 'border-[#1c1917] bg-[#1c1917] text-white'
                        : 'border-[#e2dfd8] bg-white text-[#57534e] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                    }`}
                  >
                    全部 ({versionReqs.length})
                  </button>
                  {statusStats.map(st => {
                    const isSelected = statusFilter === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => setStatusFilter(isSelected ? 'all' : st.key)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                          isSelected
                            ? 'border-[#1c1917] bg-[#faf9f6] text-[#1c1917] ring-1 ring-[#1c1917]/15'
                            : 'border-[#ece9e2] bg-[#faf9f6] text-[#57534e] hover:border-[#d6d3cd] hover:bg-white hover:text-[#1c1917]'
                        }`}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: getCalmBarColor(st.key, st.dotColor) }}
                        />
                        <span>{st.label}</span>
                        <span className="text-[#78716c]">{st.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Tabs */}
        {!isGuest && (
          <div ref={tabsRef} className="relative flex items-center gap-6 border-b border-[#e7e5e0]">
            <span
              aria-hidden
              className="ui-tab-indicator bg-[#1e293b]"
              style={{ ...tabIndicator, height: 2 }}
            />
            <button
              type="button"
              data-tab-key="scope"
              onClick={() => setActiveTab('scope')}
              className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition ${
                activeTab === 'scope' ? 'text-[#1c1917]' : 'text-[#78716c] hover:text-[#1c1917]'
              }`}
            >
              <span>版本范围与页面</span>
              <span className="rounded-md bg-[#efede8] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#57534e]">
                {filteredReqs.length}
              </span>
            </button>
            <button
              type="button"
              data-tab-key="milestones"
              onClick={() => setActiveTab('milestones')}
              className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition ${
                activeTab === 'milestones' ? 'text-[#1c1917]' : 'text-[#78716c] hover:text-[#1c1917]'
              }`}
            >
              <span>里程碑快照记录</span>
              <span className="rounded-md bg-[#efede8] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#57534e]">
                {versionMilestones.length}
              </span>
            </button>
          </div>
        )}

        {/* Tab Content */}
        {isGuest || activeTab === 'scope' ? (
          filteredReqs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#d6d3cd] bg-white px-6 py-12 text-center text-sm text-[#78716c] shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
              {/* v2.13: tell "nothing matches the filter" apart from "nothing bound yet". */}
              {statusFilter !== 'all' && versionReqs.length > 0 ? (
                <>
                  当前筛选条件下没有匹配的需求
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="ml-2 font-medium text-[#1c1917] underline underline-offset-2 transition hover:text-[#92400e]"
                  >
                    查看全部需求
                  </button>
                </>
              ) : (
                '该版本暂未绑定需求，请联系产品经理在版本规划中关联需求'
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredReqs.map(r => {
                const rPages = pagesByReqId.get(r.id) ?? [];
                const rFlows = flowsByReqId.get(r.id) ?? [];
                const rFlowEpIds = new Set(rFlows.map(f => f.endpointId).filter(Boolean));
                const rStandalonePages =
                  rFlows.length > 0
                    ? rPages.filter(pg => !pg.endpointId || !rFlowEpIds.has(pg.endpointId))
                    : rPages;
                const epName = r.endpointId ? endpointById.get(r.endpointId)?.name : null;
                return (
                  <div
                    key={r.id}
                    onContextMenu={e => openStatus(e, 'requirement', r)}
                    className="rounded-xl border border-[#e7e5e0] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {/* Warm Amber Requirement Code Chip — contrasts against Charcoal/Slate Version header */}
                          <span className="inline-flex items-center rounded-md border border-[#ebe6dc] bg-[#faf9f6] px-2 py-0.5 font-mono text-[11.5px] font-semibold tracking-wide text-[#92400e]">
                            {r.code}
                          </span>
                          {!isGuest && <PriorityBadge priority={r.priority} />}
                          {!hideStatus && (
                            <ReviewStatusBadge
                              status={r.status}
                              interactive={canChangeStatus}
                              onClick={e => openStatus(e, 'requirement', r)}
                            />
                          )}
                          {epName && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[#ece9e2] bg-[#faf9f6] px-2 py-0.5 text-[11px] font-medium text-[#57534e]">
                              <Layers className="h-3 w-3 text-[#78716c]" />
                              {epName}
                            </span>
                          )}
                          {!isGuest && r.confirmedVersion > 0 && (
                            <span className="rounded-md border border-[#ebe6dc] bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#92400e]">
                              PRD v{r.confirmedVersion}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelect({ type: 'requirement', id: r.id, tab: 'overview' })}
                          className="mt-2 text-left text-[15px] font-semibold leading-snug text-[#1c1917] transition hover:text-[#92400e]"
                        >
                          {r.title}
                        </button>
                        {r.summary && (
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#57534e]">
                            {r.summary}
                          </p>
                        )}
                      </div>
                      {!isGuest && (
                        <button
                          type="button"
                          onClick={() => onSelect({ type: 'requirement', id: r.id, tab: 'prd' })}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
                        >
                          <FileText className="h-3.5 w-3.5 text-[#78716c]" />
                          <span>查看需求与 PRD</span>
                        </button>
                      )}
                    </div>

                    {(rFlows.length > 0 || rStandalonePages.length > 0) && (
                      <div className="mt-4 grid gap-2 border-t border-[#efede8] pt-3.5 sm:grid-cols-2 lg:grid-cols-3">
                        {rFlows.map(fl => {
                          const firstPageId = fl.nodes[0]?.pageId;
                          const flEp = fl.endpointName || (fl.endpointId ? endpointById.get(fl.endpointId)?.name : null);
                          const screens = fl.nodes.reduce(
                            (acc, n) => acc + 1 + n.branches.filter(b => !b.targetFlowId).length,
                            0
                          );
                          return (
                            <button
                              key={fl.id}
                              type="button"
                              disabled={!firstPageId}
                              onClick={() => {
                                if (firstPageId) onSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                              }}
                              onContextMenu={e => openStatus(e, 'flow', fl)}
                              className="group flex cursor-pointer items-center justify-between gap-2.5 rounded-md border border-[#e7e5e0] bg-[#faf9f6]/70 px-3 py-2 text-left transition hover:border-[#d6d3cd] hover:bg-white disabled:opacity-50"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-[#1c1917] group-hover:text-[#92400e]">
                                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#92400e]" />
                                  <span className="truncate">{fl.title}</span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-[#78716c]">
                                  <span className="font-mono font-medium">{fl.projectFlowCode || 'FLOW'}</span>
                                  {flEp && <span>· {flEp}</span>}
                                  <span>
                                    · {fl.nodes.length} 主步 · {screens} 屏
                                  </span>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {!hideStatus && (
                                  <ReviewStatusBadge
                                    status={fl.reviewStatus || 'ready'}
                                    kind="page"
                                    compact
                                    interactive={canChangeStatus}
                                    onClick={e => openStatus(e, 'flow', fl)}
                                  />
                                )}
                                <ExternalLink className="h-3 w-3 text-[#a8a29e] transition group-hover:text-[#1c1917]" />
                              </div>
                            </button>
                          );
                        })}
                        {rStandalonePages.map(pg => {
                          const pgEp = pg.endpointId ? endpointById.get(pg.endpointId)?.name : null;
                          return (
                            <button
                              key={pg.id}
                              type="button"
                              onClick={() => onSelect({ type: 'page', id: pg.id })}
                              onContextMenu={e => openStatus(e, 'page', pg)}
                              className="group flex cursor-pointer items-center justify-between gap-2.5 rounded-md border border-[#e7e5e0] bg-[#faf9f6]/70 px-3 py-2 text-left transition hover:border-[#d6d3cd] hover:bg-white"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-[#1c1917] group-hover:text-[#92400e]">
                                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#78716c]" />
                                  <span className="truncate">{pg.title}</span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-[#78716c]">
                                  <span className="font-mono">{pg.code}</span>
                                  {pgEp && <span>· {pgEp}</span>}
                                  {!isGuest && pg.confirmedVersion > 0 && <span>· v{pg.confirmedVersion}</span>}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {!hideStatus && (
                                  <ReviewStatusBadge
                                    status={pg.status}
                                    kind="page"
                                    compact
                                    interactive={canChangeStatus}
                                    onClick={e => openStatus(e, 'page', pg)}
                                  />
                                )}
                                <ExternalLink className="h-3 w-3 text-[#a8a29e] transition group-hover:text-[#1c1917]" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="rounded-xl border border-[#e7e5e0] bg-white px-5 py-2 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
            {versionMilestones.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#78716c]">暂无里程碑确认记录</div>
            ) : (
              <div className="divide-y divide-[#efede8]">
                {versionMilestones.slice(0, 40).map(ms => (
                  <div key={ms.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                    <div className="flex items-center gap-2.5">
                      <History className="h-4 w-4 text-[#78716c]" />
                      <span className="rounded-md border border-[#ece9e2] bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                        {ms.label || `v${ms.version}`}
                      </span>
                      <span className="font-medium text-[#1c1917]">
                        {ms.entityType === 'requirement_prd' ? 'PRD 里程碑' : '页面原型里程碑'}
                      </span>
                      {ms.note && <span className="text-[#44403c]">· {ms.note}</span>}
                    </div>
                    <div className="tabular-nums text-[#78716c]">
                      {ms.confirmedBy || '系统'} · {formatTimestamp(ms.confirmedAt) || formatDate(ms.confirmedAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
