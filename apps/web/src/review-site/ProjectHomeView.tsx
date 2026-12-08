import type { RequirementFlowView } from '@persim/shared';
import { groupPagesByRequirement } from './page-directory';

import { brandBadgeStyle } from '../lib/brand';

import { useMemo, useState } from 'react';

import {
  ArrowRight,
  BookOpen,
  Calendar,
  FileCode2,
  FileText,
  GitBranch,
  History,
  MessageSquareCode,
  Search,
  Tag,
} from 'lucide-react';

import { PriorityBadge, ReviewStatusBadge } from './badges';

import { HomeRequirementDeliverables } from './HomeRequirementDeliverables';

import { computeHomeFlowStats, computeUniqueLogicalPages } from './project-home-stats';

import { REVIEW_STATUSES, useReviewStatusConfig } from './statusConfig';
import type { MainSelection, ReviewContract, ReviewEndpoint, ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion, ViewMode } from './types';
import { formatDate } from '../lib/format';
import { byNewestConfirmation } from '../lib/milestones';

interface ProjectHomeViewProps {
  project: {
    id: string;
    name: string;
    description?: string | null;
    brandColor: string;
    brandLogoUrl?: string | null;
  };
  endpoints?: ReviewEndpoint[];
  versions: ReviewVersion[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementFlows?: RequirementFlowView[];
  milestones: ReviewMilestone[];
  contracts: ReviewContract[];
  hideStatus?: boolean;
  canViewContracts?: boolean;
  canViewDevIssues?: boolean;
  onNavigateMode: (mode: ViewMode, selection?: MainSelection) => void;
  onSelectEndpointPages?: (endpointId: string) => void;
  onOpenContracts: () => void;
  onOpenDevCollab: () => void;
}

type TimelineFilter = 'all' | 'active' | 'done';

export function ProjectHomeView({
  project,
  versions,
  requirements,
  pages,
  requirementFlows = [],
  milestones,
  contracts,
  hideStatus = false,
  canViewContracts = true,
  canViewDevIssues = true,
  onNavigateMode,
  onOpenContracts,
  onOpenDevCollab,
}: ProjectHomeViewProps) {
  const monogram = ([...(project.name.trim() || 'P')][0] ?? 'P').toUpperCase();
  const { requirementStatuses, normalizeStatusKey, getStatusDef } = useReviewStatusConfig();

  // Preferred default active version: in_progress -> planning -> first available
  const defaultActiveVersion = useMemo(() => {
    return (
      versions.find(v => v.status === 'in_progress') ??
      versions.find(v => v.status === 'planning') ??
      versions[0] ??
      null
    );
  }, [versions]);

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');
  const [timelineSearch, setTimelineSearch] = useState<string>('');

  const activeVersion = useMemo(() => {
    if (selectedVersionId) {
      const found = versions.find(v => v.id === selectedVersionId);
      if (found) return found;
    }
    return defaultActiveVersion;
  }, [defaultActiveVersion, selectedVersionId, versions]);

  const uniqueLogicalPages = useMemo(() => computeUniqueLogicalPages(pages), [pages]);
  const flowStats = useMemo(
    () => computeHomeFlowStats(requirementFlows, uniqueLogicalPages),
    [requirementFlows, uniqueLogicalPages]
  );

  // Global requirement stats for health strip
  const globalReqStats = useMemo(() => {
    let done = 0;
    let active = 0;
    for (const r of requirements) {
      const st = normalizeStatusKey('requirement', r.status);
      const def = getStatusDef('requirement', st);
      if (st === 'done') done += 1;
      else if (st !== 'deprecated' && !def.isStrikethrough) active += 1;
    }
    return { done, active };
  }, [getStatusDef, normalizeStatusKey, requirements]);

  // Pages grouped by requirementId
  const pagesByReqId = useMemo(() => groupPagesByRequirement(pages), [pages]);

  // Version mapping by requirementId
  const versionsByReqId = useMemo(() => {
    const map = new Map<string, ReviewVersion[]>();
    for (const v of versions) {
      for (const reqId of v.requirementIds ?? []) {
        const list = map.get(reqId) ?? [];
        list.push(v);
        map.set(reqId, list);
      }
    }
    return map;
  }, [versions]);

  // Latest milestone note by entityId
  const latestMilestoneByEntityId = useMemo(() => {
    const map = new Map<string, ReviewMilestone>();
    const sorted = [...milestones].sort(byNewestConfirmation);
    for (const ms of sorted) {
      if (!map.has(ms.entityId)) {
        map.set(ms.entityId, ms);
      }
    }
    return map;
  }, [milestones]);

  // Compute active version summary
  const versionStats = useMemo(() => {
    const boundIds = new Set(activeVersion?.requirementIds ?? []);
    const latestReqs = activeVersion
      ? requirements.filter(r => boundIds.has(r.id))
      : requirements;
    const latestReqIds = new Set(latestReqs.map(r => r.id));
    const latestPages = pages.filter(p => latestReqIds.has(p.requirementId));

    const statusCounts = new Map<string, number>();
    for (const r of latestReqs) {
      const key = normalizeStatusKey('requirement', r.status);
      statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
    }

    const baseKeys = new Set(requirementStatuses.map(st => st.key));
    const barSegments = [...requirementStatuses];
    for (const [k, cnt] of statusCounts.entries()) {
      if (!baseKeys.has(k) && cnt > 0) {
        barSegments.push(getStatusDef('requirement', k));
      }
    }

    const builtinKeysStr = REVIEW_STATUSES.map(s => s.key).join(',');
    const currentKeysStr = requirementStatuses.map(s => s.key).join(',');
    const isCustomKeySet = currentKeysStr !== builtinKeysStr;

    const doneCount = statusCounts.get('done') ?? 0;
    const inDevCount = statusCounts.get('in_progress') ?? 0;
    const readyCount = statusCounts.get('ready') ?? 0;
    const testingCount =
      (statusCounts.get('queued') ?? 0) +
      (statusCounts.get('testing') ?? 0) +
      (statusCounts.get('retest') ?? 0) +
      (statusCounts.get('regression') ?? 0);
    const defectCount = statusCounts.get('defect') ?? 0;

    const summaryCards = isCustomKeySet
      ? requirementStatuses
          .filter(st => !st.isStrikethrough || (statusCounts.get(st.key) ?? 0) > 0)
          .slice(0, 6)
          .map(st => ({
            key: st.key,
            label: st.label,
            count: statusCounts.get(st.key) ?? 0,
            color: st.isFilled ? st.bgColor : st.textColor,
          }))
      : [
          {
            key: 'ready',
            label: getStatusDef('requirement', 'ready').label,
            count: readyCount,
            color: getStatusDef('requirement', 'ready').textColor,
          },
          {
            key: 'in_progress',
            label: getStatusDef('requirement', 'in_progress').label,
            count: inDevCount,
            color: getStatusDef('requirement', 'in_progress').bgColor,
          },
          {
            key: 'testing',
            label: '测试/回归',
            count: testingCount,
            color: getStatusDef('requirement', 'testing').bgColor,
          },
          {
            key: 'defect',
            label: getStatusDef('requirement', 'defect').label,
            count: defectCount,
            color: getStatusDef('requirement', 'defect').textColor,
          },
          {
            key: 'done',
            label: getStatusDef('requirement', 'done').label,
            count: doneCount,
            color: getStatusDef('requirement', 'done').textColor,
          },
        ];

    return {
      latestReqs,
      latestPages,
      statusCounts,
      barSegments,
      summaryCards,
      doneCount,
      inDevCount,
      readyCount,
      testingCount,
      defectCount,
    };
  }, [activeVersion, getStatusDef, normalizeStatusKey, pages, requirementStatuses, requirements]);

  // Timeline records sorted by latest updatedAt / confirmedAt
  const timelineRecords = useMemo(() => {
    const q = timelineSearch.trim().toLowerCase();

    return [...requirements]
      .filter(r => {
        const st = normalizeStatusKey('requirement', r.status);
        const def = getStatusDef('requirement', st);
        if (timelineFilter === 'done' && st !== 'done') return false;
        if (timelineFilter === 'active' && (st === 'done' || st === 'deprecated' || def.isStrikethrough))
          return false;

        if (!q) return true;
        const rPages = pagesByReqId.get(r.id) ?? [];
        const matchReq =
          (r.code ?? '').toLowerCase().includes(q) ||
          (r.title ?? '').toLowerCase().includes(q) ||
          (r.summary ?? '').toLowerCase().includes(q);
        const matchPage = rPages.some(
          p =>
            (p.code ?? '').toLowerCase().includes(q) ||
            (p.title ?? '').toLowerCase().includes(q)
        );
        return matchReq || matchPage;
      })
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.confirmedAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.confirmedAt || 0).getTime();
        if (tb !== ta) return tb - ta;
        return (b.code || '').localeCompare(a.code || '');
      });
  }, [getStatusDef, normalizeStatusKey, pagesByReqId, requirements, timelineFilter, timelineSearch]);

  const hasReviewContent = Boolean(activeVersion || requirements.length || pages.length);
  const browseMode = activeVersion ? 'version' : requirements.length ? 'requirements' : 'pages';
  const browseLabel = { version: '按版本浏览', requirements: '按需求浏览', pages: '按页面浏览' }[browseMode];
  const BrowseIcon = { version: GitBranch, requirements: FileText, pages: FileCode2 }[browseMode];

  const totalLatest = Math.max(versionStats.latestReqs.length, 1);

  return (
    <div className="min-h-full flex-1 overflow-y-auto bg-[#f5f4f0] px-4 pt-5 pb-12 sm:px-7">
      <div className="mx-auto max-w-6xl space-y-4">
        {/* Compact Project Title & Quick Action Header */}
        <section className="flex flex-col justify-between gap-3 rounded-xl border border-[#e7e5e0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)] sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-3">
            {project.brandLogoUrl ? (
              <img
                src={project.brandLogoUrl}
                alt={project.name}
                className="h-10 w-10 shrink-0 rounded-lg border border-[#e7e5e0] bg-white object-cover"
              />
            ) : (
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-base font-bold"
                style={brandBadgeStyle(project.brandColor)}
              >
                {monogram}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-bold text-[#1c1917] sm:text-lg">
                  {project.name}
                </h1>
                <span className="inline-flex items-center rounded-full border border-[#e7e5e0] bg-[#f5f4f0] px-2.5 py-0.5 text-[11px] font-medium text-[#57534e]">
                  评审站
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[#78716c]">
                {project.description?.trim() ||
                  '按版本、需求与原型页面多维查阅定稿规格，支持研发状态流转、原型评论与接口契约联调。'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {hasReviewContent && (
              <button
                type="button"
                onClick={() =>
                  activeVersion
                    ? onNavigateMode('version', {
                        type: 'version',
                        versionId: activeVersion.id,
                      })
                    : onNavigateMode(browseMode)
                }
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#1c1917] bg-[#1c1917] px-3 text-xs font-medium text-white transition hover:bg-[#292524]"
              >
                <BrowseIcon className="h-3.5 w-3.5" />
                <span>{browseLabel}</span>
              </button>
            )}
            {canViewContracts && (
              <button
                type="button"
                onClick={onOpenContracts}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#78716c]" />
                <span>接口文档</span>
              </button>
            )}
            {canViewDevIssues && (
              <button
                type="button"
                onClick={onOpenDevCollab}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
              >
                <MessageSquareCode className="h-3.5 w-3.5 text-[#78716c]" />
                <span>研发协同</span>
              </button>
            )}
          </div>
        </section>

        {!hasReviewContent ? (
          <section className="rounded-xl border border-[#e7e5e0] bg-white p-6 text-center shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
            <h2 className="text-sm font-semibold text-[#1c1917]">暂无可浏览的评审内容</h2>
            <p className="mt-1 text-xs text-[#78716c]">请联系项目负责人确认已发布的内容和当前账号的可见范围。</p>
          </section>
        ) : <>
        {/* Section 1: 4-Column KPI Summary Cards */}
        <section
          aria-label="项目数据概览条"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          <button
            type="button"
            disabled={!activeVersion}
            onClick={() =>
              activeVersion
                ? onNavigateMode('version', {
                    type: 'version',
                    versionId: activeVersion.id,
                  })
                : onNavigateMode('version')
            }
            className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="flex items-center justify-between gap-2">
              <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">
                {versions.length} 个版本
              </b>
              <Tag className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
            </div>
            <small className="text-[12px] text-[#78716c]">
              上线版本 · {defaultActiveVersion ? `当前 ${defaultActiveVersion.code}` : '暂未配置'}
            </small>
          </button>

          <button
            type="button"
            disabled={!requirements.length}
            onClick={() => onNavigateMode('requirements')}
            className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="flex items-center justify-between gap-2">
              <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">
                {requirements.length} 项需求
              </b>
              <FileText className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
            </div>
            <small className="text-[12px] text-[#78716c]">
              {hideStatus ? '需求总数' : `需求总数 · 已完成 ${globalReqStats.done} / 进行中 ${globalReqStats.active}`}
            </small>
          </button>

          <button
            type="button"
            disabled={!pages.length}
            onClick={() => onNavigateMode('pages')}
            className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="flex items-center justify-between gap-2">
              <b className="truncate text-[15px] font-semibold tabular-nums text-[#1c1917]">
                {flowStats.uniqueFlows > 0
                  ? `${flowStats.uniqueFlows} 条主流程${flowStats.nonFlowPages > 0 ? ` · ${flowStats.nonFlowPages} 页` : ''}`
                  : `${uniqueLogicalPages.length} 个原型页面`}
              </b>
              <FileCode2 className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
            </div>
            <small className="text-[12px] text-[#78716c]">
              {flowStats.uniqueFlows > 0
                ? `共 ${uniqueLogicalPages.length} 个独立单屏 · ${pages.length} 个迭代版本`
                : `当前页面 · 共 ${pages.length} 个需求页面迭代版本`}
            </small>
          </button>

          {canViewContracts ? (
            <button
              type="button"
              onClick={onOpenContracts}
              className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6]"
            >
              <div className="flex items-center justify-between gap-2">
                <b className="truncate text-[15px] font-semibold tabular-nums text-[#1c1917]">
                  {milestones.length} 条定稿 · {contracts.length} 份接口
                </b>
                <History className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
              </div>
              <small className="text-[12px] text-[#78716c]">
                定稿与契约 · 点击查阅 OpenAPI 接口文档
              </small>
            </button>
          ) : (
            // v2.13: members without API-doc access only see what they can open.
            <div className="flex flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
              <div className="flex items-center justify-between gap-2">
                <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">{milestones.length} 条定稿记录</b>
                <History className="h-4 w-4 shrink-0 text-[#a8a29e]" />
              </div>
              <small className="text-[12px] text-[#78716c]">已确认的需求与页面定稿</small>
            </div>
          )}
        </section>

        {/* Section 2: Current Active Version Focus Card */}
        {versions.length === 0 ? (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e7e5e0] bg-white px-5 py-3.5 text-[12px] text-[#78716c] shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
            <span>
              <b className="mr-1.5 text-[13px] font-semibold text-[#1c1917]">上线版本</b>
              {requirements.length ? '项目还没有规划上线版本，下方可按需求浏览更新记录。' : '项目还没有规划上线版本，可按页面浏览已发布的原型。'}
            </span>
          </section>
        ) : (
        <section className="overflow-hidden rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          {/* Header */}
          <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 border-b border-[#ece9e2] bg-[#f8fafc] px-5 py-3">
            <h2 className="text-[15px] font-semibold tracking-tight text-[#1e293b]">
              当前开发版本
            </h2>

            <div className="flex flex-wrap items-center gap-1.5">
              {versions.map(v => {
                const isSelected = activeVersion?.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVersionId(v.id)}
                    className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 font-mono text-xs font-medium transition ${
                      isSelected
                        ? 'border-[#1e293b] bg-[#1e293b] text-white'
                        : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#cbd5e1] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                    }`}
                  >
                    <span>{v.code}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() =>
                  activeVersion
                    ? onNavigateMode('version', {
                        type: 'version',
                        versionId: activeVersion.id,
                      })
                    : onNavigateMode('version')
                }
                className="ml-2 inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-[#475569] transition hover:text-[#0f172a]"
              >
                <span>查看全部版本 →</span>
              </button>
            </div>
          </header>

          {/* Body */}
          {activeVersion ? (
            <div className="bg-white">
              {/* Main version row */}
              <div
                onClick={() =>
                  onNavigateMode('version', {
                    type: 'version',
                    versionId: activeVersion.id,
                  })
                }
                role="button"
                tabIndex={0}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onNavigateMode('version', {
                      type: 'version',
                      versionId: activeVersion.id,
                    });
                  }
                }}
                className="group grid w-full cursor-pointer grid-cols-1 items-center gap-4 border-b border-[#f0eeea] px-5 py-4 text-left transition hover:bg-[#faf9f6] lg:grid-cols-[minmax(220px,0.9fr)_auto_minmax(260px,1.1fr)_auto]"
              >
                <div className="min-w-0">
                  <h3 className="truncate text-[17px] font-semibold leading-snug text-[#1c1917]">
                    {activeVersion.code} · {activeVersion.title}
                  </h3>
                  {activeVersion.notes && (
                    <p className="mt-0.5 truncate text-xs text-[#78716c]">
                      {activeVersion.notes}
                    </p>
                  )}
                </div>

                <div>
                  {!hideStatus && (
                    <ReviewStatusBadge status={activeVersion.status} kind="version" />
                  )}
                </div>

                <dl className="grid grid-cols-2 gap-4">
                  <div className="grid gap-1">
                    <dt className="text-[11px] text-[#78716c]">计划上线</dt>
                    <dd className="flex items-center gap-1.5 text-[13px] font-medium tabular-nums text-[#292524]">
                      <Calendar className="h-3.5 w-3.5 text-[#a8a29e]" />
                      <span>
                        {activeVersion.plannedDate || activeVersion.launchedDate || '待定'}
                      </span>
                    </dd>
                  </div>
                  <div className="grid gap-1">
                    <dt className="text-[11px] text-[#78716c]">需求范围</dt>
                    <dd className="flex items-center gap-1 text-[13px] font-medium tabular-nums text-[#292524]">
                      {versionStats.latestReqs.length} 项需求 · {versionStats.latestPages.length} 个页面
                    </dd>
                  </div>
                </dl>

                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] font-medium text-[#475569] transition group-hover:text-[#0f172a]">
                  <span>进入按版本查看</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>

              {/* Segmented status progress bar + dynamic status counters (hidden for customer/guest) */}
              {!hideStatus && (
              <div className="border-b border-[#f0eeea] px-5 py-3.5">
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]">
                  {versionStats.barSegments.map(st => {
                    const count = versionStats.statusCounts.get(st.key) ?? 0;
                    if (count === 0) return null;
                    const pct = (count / totalLatest) * 100;
                    return (
                      <div
                        key={st.key}
                        style={{ width: `${pct}%`, backgroundColor: st.barColor }}
                        title={`${st.label}: ${count}`}
                        className="h-full opacity-90 ui-meter"
                      />
                    );
                  })}
                </div>

                <div
                  className="mt-3 grid grid-cols-2 gap-2"
                  style={{
                    // v2.7.6: at least 110px per chip so labels stay readable on phones (wraps to more rows).
                    gridTemplateColumns:
                      versionStats.summaryCards.length > 0
                        ? `repeat(auto-fit, minmax(110px, 1fr))`
                        : undefined,
                  }}
                >
                  {versionStats.summaryCards.map(card => (
                    <div
                      key={card.key}
                      className="flex items-center justify-between rounded-lg border border-[#ece9e2] bg-[#faf9f6] px-3 py-2"
                    >
                      <span className="truncate text-[11px] font-medium text-[#78716c]">{card.label}</span>
                      <span
                        className={`text-sm font-semibold tabular-nums ${card.count === 0 ? 'text-[#a8a29e]' : ''}`}
                        style={
                          card.count > 0
                            ? {
                                color: `light-dark(oklch(from ${card.color} min(l, .45) c h), oklch(from ${card.color} max(l, .8) c h))`,
                              }
                            : undefined
                        }
                      >
                        {card.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              )}

              {/* Quick list of requirements bound to this active version */}
              <div className="px-5 py-3.5">
                <div className="mb-2.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#57534e]">
                    本版本绑定需求（{versionStats.latestReqs.length} 项）
                  </span>
                </div>

                {versionStats.latestReqs.length === 0 ? (
                  <p className="py-3 text-center text-xs text-[#78716c]">
                    当前版本暂未绑定需求
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {versionStats.latestReqs.map(r => {
                      const rPages = pagesByReqId.get(r.id) ?? [];
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() =>
                            onNavigateMode('requirements', {
                              type: 'requirement',
                              id: r.id,
                              tab: 'overview',
                            })
                          }
                          className="group flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#e7e5e0] bg-[#faf9f6] px-3 py-2 text-left transition hover:border-[#d6d3cd] hover:bg-white"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <PriorityBadge priority={r.priority} compact />
                            <span className="shrink-0 font-mono text-[11.5px] font-semibold text-[#92400e]">
                              {r.code}
                            </span>
                            <span className="truncate text-[12px] font-medium text-[#292524] group-hover:text-[#1c1917]">
                              {r.title}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11px] tabular-nums text-[#78716c]">
                              {rPages.length} 页
                            </span>
                            {!hideStatus && (
                              <ReviewStatusBadge
                                status={r.status}
                                kind="requirement"
                                compact
                              />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="grid min-h-[72px] place-items-center p-3 text-xs text-[#78716c]">
              暂无版本
            </p>
          )}
        </section>
        )}

        {/* Section 3: Requirement Update Records & Iteration Timeline */}
        <section className="overflow-hidden rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          {/* Timeline Header */}
          <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-3 border-b border-[#ece9e2] bg-[#faf9f6] px-5 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[15px] font-semibold text-[#1c1917]">需求更新记录</h2>
              <span className="text-[12px] text-[#78716c]">
                展示 {timelineRecords.length} 条，共 {requirements.length} 项需求
                {requirementFlows.length > 0 ? ` · ${requirementFlows.length} 条主流程` : ''} · {pages.length} 个关联页面
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Filter Tabs: by status, so hidden for viewers who cannot see statuses */}
              {!hideStatus && <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#efede8] p-0.5">
                <button
                  type="button"
                  onClick={() => setTimelineFilter('all')}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'all'
                      ? 'bg-white text-[#1c1917] shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  全部需求 ({requirements.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter('active')}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'active'
                      ? 'bg-white text-[#1c1917] shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  进行中・梳理中 ({globalReqStats.active})
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter('done')}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'done'
                      ? 'bg-white text-[#1c1917] shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  已完成 ({globalReqStats.done})
                </button>
              </div>}

              {/* Search box */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#a8a29e]" />
                <input
                  type="search"
                  value={timelineSearch}
                  onChange={e => setTimelineSearch(e.target.value)}
                  placeholder="搜索需求或页面..."
                  className="h-8 w-44 rounded-md border border-[#e2dfd8] bg-[#faf9f6] pl-7 pr-2.5 text-xs text-[#1c1917] placeholder-[#a8a29e] transition focus:border-[#1c1917] focus:bg-white focus:outline-none sm:w-52"
                />
              </div>
            </div>
          </div>

          {/* Timeline List */}
          <div className="px-5">
            {timelineRecords.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#78716c]">
                暂无匹配的需求更新记录
              </p>
            ) : (
              <div className="divide-y divide-[#f0eeea]">
                {timelineRecords.map(r => {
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
                          projectId={project.id}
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
        </>}
      </div>
    </div>
  );
}
