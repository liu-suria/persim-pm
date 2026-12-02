import { groupPagesByRequirement } from './page-directory';

import { reviewStatusMenuOpener } from './status-menu-event';

import { useMemo, useRef, useState } from 'react';

import { useSlidingIndicator } from '../components/ui/motion';

import { Calendar, Check, ExternalLink, FileCode2, FileText, GitBranch, History, Layers, Link2, Tag } from 'lucide-react';

import { PriorityBadge, ReviewStatusBadge } from './badges';

import { useReviewStatusConfig } from './statusConfig';
import type {
  MainSelection,
  ReviewEndpoint,
  ReviewMilestone,
  ReviewPage,
  ReviewRequirement,
  ReviewRequirementFlow,
  ReviewVersion,
  StatusContextMenuState,
} from './types';
import { formatDate, formatTimestamp } from '../lib/format';
import { copyText } from '../lib/clipboard';
import { useFlash } from '../hooks/useFlash';

interface VersionOverviewViewProps {
  version: ReviewVersion;
  endpoints: ReviewEndpoint[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementFlows?: ReviewRequirementFlow[];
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
  const [copiedLink, flashCopiedLink, setCopiedLink] = useFlash(false);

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

  const endpointById = useMemo(() => {
    const map = new Map<string, ReviewEndpoint>();
    for (const ep of endpoints) map.set(ep.id, ep);
    return map;
  }, [endpoints]);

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
    const map = new Map<string, ReviewRequirementFlow[]>();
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

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-5 py-6 sm:px-8">
      {/* Header Card */}
      <div className="rounded-2xl border border-[#dfe5ed] bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#202d3d] px-3 py-1 font-mono text-sm font-bold text-white">
                <Tag className="h-3.5 w-3.5 text-[#f5aa5c]" />
                {version.code}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyVersionLink()}
                title="复制本版本直达链接（他人点开自动定位并展开本版本）"
                className="inline-flex items-center gap-1 rounded-lg border border-[#d5dde3] bg-white px-2.5 py-1 text-xs font-medium text-[#34444e] transition hover:border-[var(--review-brand)] hover:text-review-700"
              >
                {copiedLink ? (
                  <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                <span>{copiedLink ? '已复制链接' : '复制直达链接'}</span>
              </button>
              {!hideStatus && (
                <ReviewStatusBadge
                  status={version.status}
                  kind="version"
                  interactive={canChangeStatus}
                  onClick={e => openStatus(e, 'version', version)}
                />
              )}
              {version.plannedDate && (
                <span className="inline-flex items-center gap-1 text-xs text-[#68768a]">
                  <Calendar className="h-3.5 w-3.5" />
                  计划上线：{version.plannedDate}
                </span>
              )}
              {version.launchedDate && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  已上线：{version.launchedDate}
                </span>
              )}
            </div>
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-[#202d3d]">
              {version.title}
            </h1>
            {version.notes && (
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#68768a]">
                {version.notes}
              </p>
            )}
          </div>

          {/* Compact KPI Chips */}
          <div className="flex shrink-0 flex-wrap gap-3">
            <div className="rounded-xl border border-[#e6ecf2] bg-[#f8fafc] px-4 py-2.5 text-center">
              <div className="text-[11px] font-medium text-[#68768a]">包含需求</div>
              <div className="mt-0.5 text-xl font-bold text-[#202d3d]">{versionReqs.length}</div>
            </div>
            <div className="rounded-xl border border-[#e6ecf2] bg-[#f8fafc] px-4 py-2.5 text-center">
              <div className="text-[11px] font-medium text-[#68768a]">
                {versionFlows.length > 0 ? '流程与页面' : '涉及页面'}
              </div>
              <div className="mt-0.5 text-xl font-bold text-[#202d3d]">
                {versionFlows.length > 0
                  ? `${versionFlows.length} 流程${versionNonFlowPageCount > 0 ? ` · ${versionNonFlowPageCount} 页` : ''}`
                  : versionPages.length}
              </div>
            </div>
            {!hideStatus && (
              <div className="rounded-xl border border-[#e6ecf2] bg-[#f8fafc] px-4 py-2.5 text-center">
                <div className="text-[11px] font-medium text-[#68768a]">交付完成率</div>
                <div className="mt-0.5 text-xl font-bold text-emerald-600">{completionPct}%</div>
              </div>
            )}
          </div>
        </div>

        {/* Segmented Dev Progress Bar */}
        {!hideStatus && (
          <div className="mt-5 border-t border-[#edf1f5] pt-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#202d3d]">研发与测试进度分布</span>
              <span className="text-[#68768a]">
                共 {progressItems.length} 项（已完成 {doneCount}）
              </span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#edf1f5]">
              {statusStats.map(st => (
                <div
                  key={st.key}
                  title={`${st.label}：${st.count}`}
                  style={{
                    width: `${(st.count / Math.max(1, progressItems.length)) * 100}%`,
                    backgroundColor: st.barColor,
                  }}
                  className="h-full ui-meter"
                />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  statusFilter === 'all'
                    ? 'border-[#202d3d] bg-[#202d3d] text-white'
                    : 'border-[#dfe5ed] bg-white text-[#475569] hover:bg-[#f8fafc]'
                }`}
              >
                全部 ({versionReqs.length})
              </button>
              {statusStats.map(st => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setStatusFilter(statusFilter === st.key ? 'all' : st.key)}
                  style={{
                    backgroundColor: st.bgColor,
                    color: st.textColor,
                    borderColor: st.borderColor,
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                    statusFilter === st.key
                      ? 'ring-2 ring-[var(--review-brand)]/40 ' + st.lightBadgeClass
                      : st.lightBadgeClass + ' opacity-90 hover:opacity-100'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: st.dotColor }} />
                  {st.label} · {st.count}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      {!isGuest && (
        <div ref={tabsRef} className="relative flex items-center gap-6 border-b border-[#dfe5ed]">
          <span aria-hidden className="ui-tab-indicator bg-[var(--review-brand)]" style={{ ...tabIndicator, height: 2.5 }} />
          <button
            type="button"
            data-tab-key="scope"
            onClick={() => setActiveTab('scope')}
            className={`relative pb-3 text-sm font-semibold transition ${
              activeTab === 'scope' ? 'text-[#c95d08]' : 'text-[#68768a] hover:text-[#202d3d]'
            }`}
          >
            版本范围与页面（{filteredReqs.length}）
          </button>
          <button
            type="button"
            data-tab-key="milestones"
            onClick={() => setActiveTab('milestones')}
            className={`relative pb-3 text-sm font-semibold transition ${
              activeTab === 'milestones' ? 'text-[#c95d08]' : 'text-[#68768a] hover:text-[#202d3d]'
            }`}
          >
            里程碑快照记录（{versionMilestones.length}）
          </button>
        </div>
      )}

      {/* Tab Content */}
      {isGuest || activeTab === 'scope' ? (
        filteredReqs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white p-12 text-center text-sm text-[#68768a]">
            {/* v2.13: tell "nothing matches the filter" apart from "nothing bound yet". */}
            {statusFilter !== 'all' && versionReqs.length > 0 ? (
              <>
                当前筛选条件下没有匹配的需求
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className="ml-2 font-semibold text-review-700 hover:underline"
                >
                  查看全部需求
                </button>
              </>
            ) : (
              '该版本暂未绑定需求，请联系产品经理在版本规划中关联需求'
            )}
          </div>
        ) : (
          <div className="space-y-4">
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
                  className="rounded-2xl border border-[#dfe5ed] bg-white p-5 shadow-2xs transition hover:border-[#cbd5e1]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#b95400]">{r.code}</span>
                        {!isGuest && <PriorityBadge priority={r.priority} />}
                        {!hideStatus && (
                          <ReviewStatusBadge
                            status={r.status}
                            interactive={canChangeStatus}
                            onClick={e => openStatus(e, 'requirement', r)}
                          />
                        )}
                        {epName && (
                          <span className="inline-flex items-center gap-1 rounded bg-[#f1f5f9] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                            <Layers className="h-3 w-3" />
                            {epName}
                          </span>
                        )}
                        {!isGuest && r.confirmedVersion > 0 && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-700">
                            PRD v{r.confirmedVersion}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelect({ type: 'requirement', id: r.id, tab: 'overview' })}
                        className="mt-1.5 text-left text-base font-bold text-[#202d3d] hover:text-[#b95400]"
                      >
                        {r.title}
                      </button>
                      {r.summary && (
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#68768a]">
                          {r.summary}
                        </p>
                      )}
                    </div>
                    {!isGuest && (
                      <button
                        type="button"
                        onClick={() => onSelect({ type: 'requirement', id: r.id, tab: 'prd' })}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#cbd3da] bg-white px-3 py-1.5 text-xs font-semibold text-[#202d3d] hover:border-[var(--review-brand)] hover:text-[#b95400]"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        查看需求与 PRD
                      </button>
                    )}
                  </div>

                  {(rFlows.length > 0 || rStandalonePages.length > 0) && (
                    <div className="mt-4 grid gap-2 border-t border-[#edf1f5] pt-3 sm:grid-cols-2 lg:grid-cols-3">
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
                            className="group flex items-center justify-between gap-2 rounded-xl border border-[#e6ecf2] bg-[#f8fafc] px-3 py-2 text-left transition hover:border-[var(--review-brand)] hover:bg-review-50/60 cursor-pointer disabled:opacity-50"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#202d3d] group-hover:text-[#b95400]">
                                <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#b95400]" />
                                <span className="truncate">{fl.title}</span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#68768a]">
                                <span className="font-mono font-semibold">{fl.projectFlowCode || 'FLOW'}</span>
                                {flEp && <span>· {flEp}</span>}
                                <span>· {fl.nodes.length} 主步 / {screens} 屏</span>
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
                              <ExternalLink className="h-3 w-3 text-[#94a3b8] group-hover:text-[#b95400]" />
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
                            className="group flex items-center justify-between gap-2 rounded-xl border border-[#e6ecf2] bg-[#f8fafc] px-3 py-2 text-left transition hover:border-[var(--review-brand)] hover:bg-review-50/60 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#202d3d] group-hover:text-[#b95400]">
                                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#68768a]" />
                                <span className="truncate">{pg.title}</span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#68768a]">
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
                              <ExternalLink className="h-3 w-3 text-[#94a3b8] group-hover:text-[#b95400]" />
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
        <div className="rounded-2xl border border-[#dfe5ed] bg-white p-5">
          {versionMilestones.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#68768a]">暂无里程碑确认记录</div>
          ) : (
            <div className="divide-y divide-[#edf1f5]">
              {versionMilestones.slice(0, 40).map(ms => (
                <div key={ms.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <History className="h-4 w-4 text-review-700" />
                    <span className="rounded bg-[#f1f5f9] px-1.5 py-0.5 font-mono font-semibold text-[#202d3d]">
                      {ms.label || `v${ms.version}`}
                    </span>
                    <span className="font-medium text-[#202d3d]">
                      {ms.entityType === 'requirement_prd' ? 'PRD 里程碑' : '页面原型里程碑'}
                    </span>
                    {ms.note && <span className="text-[#68768a]">· {ms.note}</span>}
                  </div>
                  <div className="text-[#68768a]">
                    {ms.confirmedBy || '系统'} · {formatTimestamp(ms.confirmedAt) || formatDate(ms.confirmedAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
