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
import {
  formatShortDate,
  REVIEW_STATUSES,
  useReviewStatusConfig,
} from './statusConfig';
import type {
  MainSelection,
  ReviewContract,
  ReviewEndpoint,
  ReviewMilestone,
  ReviewPage,
  ReviewRequirement,
  ReviewRequirementFlow,
  ReviewVersion,
  ViewMode,
} from './types';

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
  requirementFlows?: ReviewRequirementFlow[];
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

  // Unique logical pages (deduplicated by code across multi-requirement revisions)
  const uniqueLogicalPages = useMemo(() => {
    const byKey = new Map<string, ReviewPage>();
    for (const pg of pages) {
      const key = `${pg.endpointId ?? '__none__'}::${(pg.code || pg.title || pg.id).trim().toLowerCase()}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, pg);
      } else {
        const prevTime = new Date(prev.updatedAt || prev.confirmedAt || 0).getTime();
        const nextTime = new Date(pg.updatedAt || pg.confirmedAt || 0).getTime();
        if (nextTime >= prevTime) byKey.set(key, pg);
      }
    }
    return Array.from(byKey.values());
  }, [pages]);

  const flowStats = useMemo(() => {
    const flowKeys = new Set<string>();
    const flowEpIds = new Set<string>();
    for (const f of requirementFlows) {
      flowKeys.add(f.projectFlowId || `${f.endpointId || ''}:${f.title}`);
      if (f.endpointId) flowEpIds.add(f.endpointId);
    }
    const nonFlowPages = uniqueLogicalPages.filter(p => !p.endpointId || !flowEpIds.has(p.endpointId)).length;
    return { uniqueFlows: flowKeys.size, nonFlowPages };
  }, [requirementFlows, uniqueLogicalPages]);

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
  const pagesByReqId = useMemo(() => {
    const map = new Map<string, ReviewPage[]>();
    for (const pg of pages) {
      const list = map.get(pg.requirementId) ?? [];
      list.push(pg);
      map.set(pg.requirementId, list);
    }
    return map;
  }, [pages]);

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
    const sorted = [...milestones].sort((a, b) => {
      const ta = a.confirmedAt ? new Date(a.confirmedAt).getTime() : 0;
      const tb = b.confirmedAt ? new Date(b.confirmedAt).getTime() : 0;
      return tb - ta;
    });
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

  const totalLatest = Math.max(versionStats.latestReqs.length, 1);

  return (
    <div
      className="min-h-full flex-1 overflow-y-auto px-4 pt-4 pb-11 sm:px-7"
      style={{
        background: 'linear-gradient(180deg, light-dark(#fff8ef, #302723) 0px, light-dark(#f7f8fa, var(--surface-canvas)) 220px)',
      }}
    >
      <div className="mx-auto max-w-6xl space-y-4">
        {/* Compact Project Title & Quick Action Header */}
        <section className="flex flex-col justify-between gap-3 border border-[#e5e9ec] bg-white px-4 py-3.5 shadow-[0_6px_18px_rgba(31,43,52,0.035)] sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-3">
            {project.brandLogoUrl ? (
              <img
                src={project.brandLogoUrl}
                alt={project.name}
                className="h-10 w-10 shrink-0 rounded-lg border border-[#e2e8f0] bg-white object-cover"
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
                <h1 className="truncate text-base font-bold text-[#26323b] sm:text-lg">
                  {project.name}
                </h1>
                <span className="inline-flex items-center rounded border border-review-200 bg-review-50 px-2 py-0.5 text-[11px] font-semibold text-review-700">
                  评审站
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[#68737e]">
                {project.description?.trim() ||
                  '按版本、需求与原型页面多维查阅定稿规格，支持研发状态流转、原型评论与接口契约联调。'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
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
              className="inline-flex h-8 items-center gap-1.5 border border-[var(--review-brand)] bg-review-600 px-3 text-xs font-semibold text-white transition hover:bg-review-700"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>按版本浏览</span>
            </button>
            {canViewContracts && (
              <button
                type="button"
                onClick={onOpenContracts}
                className="inline-flex h-8 items-center gap-1.5 border border-[#cbd3da] bg-white px-3 text-xs font-medium text-[#35414b] transition hover:border-[#f0b46f] hover:bg-review-50 hover:text-[#c95d08]"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#68737e]" />
                <span>接口文档</span>
              </button>
            )}
            {canViewDevIssues && (
              <button
                type="button"
                onClick={onOpenDevCollab}
                className="inline-flex h-8 items-center gap-1.5 border border-[#cbd3da] bg-white px-3 text-xs font-medium text-[#35414b] transition hover:border-[#f0b46f] hover:bg-review-50 hover:text-[#c95d08]"
              >
                <MessageSquareCode className="h-3.5 w-3.5 text-[#68737e]" />
                <span>研发协同</span>
              </button>
            )}
          </div>
        </section>

        {/* Section 1: 1.9 .home-health-strip 4-column Data & Health Summary Strip */}
        <section
          aria-label="项目数据概览条"
          className="grid grid-cols-2 border border-[#e2e6e9] bg-white lg:grid-cols-4"
        >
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
            className="group flex flex-col gap-0.5 border-b border-r border-[#e8ebee] px-3.5 py-2.5 text-left transition hover:bg-[#fffaf4] lg:border-b-0"
          >
            <div className="flex items-center justify-between">
              <b className="text-[14px] font-bold text-[#26323b] group-hover:text-[#c95d08]">
                {versions.length} 个版本
              </b>
              <Tag className="h-3.5 w-3.5 text-review-700" />
            </div>
            <small className="text-[12px] text-[#75818b]">
              上线版本 · {defaultActiveVersion ? `当前 ${defaultActiveVersion.code}` : '暂未配置'}
            </small>
          </button>

          <button
            type="button"
            onClick={() => onNavigateMode('requirements')}
            className="group flex flex-col gap-0.5 border-b border-[#e8ebee] px-3.5 py-2.5 text-left transition hover:bg-[#fffaf4] lg:border-b-0 lg:border-r"
          >
            <div className="flex items-center justify-between">
              <b className="text-[14px] font-bold text-[#26323b] group-hover:text-[#c95d08]">
                {requirements.length} 项需求
              </b>
              <FileText className="h-3.5 w-3.5 text-[#0284c7]" />
            </div>
            <small className="text-[12px] text-[#75818b]">
              需求总数 · 已完成 {globalReqStats.done} / 进行中 {globalReqStats.active}
            </small>
          </button>

          <button
            type="button"
            onClick={() => onNavigateMode('pages')}
            className="group flex flex-col gap-0.5 border-r border-[#e8ebee] px-3.5 py-2.5 text-left transition hover:bg-[#fffaf4]"
          >
            <div className="flex items-center justify-between">
              <b className="text-[14px] font-bold text-[#26323b] group-hover:text-[#c95d08]">
                {flowStats.uniqueFlows > 0
                  ? `${flowStats.uniqueFlows} 条主流程${flowStats.nonFlowPages > 0 ? ` · ${flowStats.nonFlowPages} 页` : ''}`
                  : `${uniqueLogicalPages.length} 个原型页面`}
              </b>
              <FileCode2 className="h-3.5 w-3.5 text-[#059669]" />
            </div>
            <small className="text-[12px] text-[#75818b]">
              {flowStats.uniqueFlows > 0
                ? `共 ${uniqueLogicalPages.length} 个独立单屏 · ${pages.length} 个迭代版本`
                : `当前页面 · 共 ${pages.length} 个需求页面迭代版本`}
            </small>
          </button>

          {canViewContracts ? (
            <button
              type="button"
              onClick={onOpenContracts}
              className="group flex flex-col gap-0.5 px-3.5 py-2.5 text-left transition hover:bg-[#fffaf4]"
            >
              <div className="flex items-center justify-between">
                <b className="text-[14px] font-bold text-[#26323b] group-hover:text-[#c95d08]">
                  {milestones.length} 条定稿记录 · {contracts.length} 份接口文档
                </b>
                <History className="h-3.5 w-3.5 text-[#7c3aed]" />
              </div>
              <small className="text-[12px] text-[#75818b]">
                定稿与契约 · 点击查阅 OpenAPI 接口文档
              </small>
            </button>
          ) : (
            // v2.13: members without API-doc access only see what they can open.
            <div className="flex flex-col gap-0.5 px-3.5 py-2.5 text-left">
              <div className="flex items-center justify-between">
                <b className="text-[14px] font-bold text-[#26323b]">{milestones.length} 条定稿记录</b>
                <History className="h-3.5 w-3.5 text-[#7c3aed]" />
              </div>
              <small className="text-[12px] text-[#75818b]">已确认的需求与页面定稿</small>
            </div>
          )}
        </section>

        {/* Section 2: Current Active Version Focus Card (1.9 .home-version-strip warm orange focus card) */}
        {versions.length === 0 ? (
          <section className="flex flex-wrap items-center justify-between gap-2 border border-[#e4e8eb] bg-white px-4 py-3 text-[12px] text-[#68737e]">
            <span>
              <b className="mr-1.5 text-[13px] text-[#46535d]">上线版本</b>
              项目还没有规划上线版本，下方按需求更新记录浏览全部内容。
            </span>
          </section>
        ) : (
        <section className="border border-[#f0bd84] bg-white shadow-[0_10px_24px_rgba(211,104,14,0.09)]">
          {/* Header */}
          <header className="flex min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-[#f4d6b8] bg-gradient-to-r from-[#fff2e4] to-[#fffaf4] px-4 py-2.5">
            <div className="grid gap-0.5">
              <h2 className="text-[17px] font-bold tracking-[0.025em] text-review-700">
                当前开发版本
              </h2>
              <span className="text-[12px] text-[#a36a2c]">
                优先展示开发中 / 规划中版本，点击直接进入版本工作面
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {versions.map(v => {
                const isSelected = activeVersion?.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVersionId(v.id)}
                    className={`inline-flex h-7 items-center gap-1 border px-2.5 font-mono text-xs font-semibold transition ${
                      isSelected
                        ? 'border-review-600 bg-review-600 text-white shadow-2xs'
                        : 'border-[#ecc89e] bg-white/90 text-[#8a4b12] hover:border-review-500 hover:bg-review-50'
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
                className="ml-2 inline-flex items-center gap-1 text-[12px] font-bold text-[#b64e00] transition hover:text-[#8f3d00]"
              >
                <span>查看全部版本 →</span>
              </button>
            </div>
          </header>

          {/* Body */}
          {activeVersion ? (
            <div className="bg-gradient-to-r from-[#fffdfa] to-[#fff7ee]">
              {/* Main version row (.home-version-card style) */}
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
                className="grid w-full cursor-pointer grid-cols-1 items-center gap-4 border-b border-[#f4e2ce] px-4 py-4 text-left transition hover:bg-gradient-to-r hover:from-[#fff8ef] hover:to-[#fff2e3] lg:grid-cols-[minmax(220px,0.9fr)_auto_minmax(260px,1.1fr)_auto]"
              >
                <div className="min-w-0">
                  <h3 className="truncate text-[18px] font-bold leading-snug text-[#2d3941]">
                    {activeVersion.code} · {activeVersion.title}
                  </h3>
                  {activeVersion.notes && (
                    <p className="mt-0.5 truncate text-xs text-[#8a725a]">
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
                    <dt className="text-[11px] text-[#9a8068]">计划上线</dt>
                    <dd className="flex items-center gap-1 text-[13px] font-semibold text-[#43505a]">
                      <Calendar className="h-3.5 w-3.5 text-[#b6793e]" />
                      <span>
                        {activeVersion.plannedDate || activeVersion.launchedDate || '待定'}
                      </span>
                    </dd>
                  </div>
                  <div className="grid gap-1">
                    <dt className="text-[11px] text-[#9a8068]">需求范围</dt>
                    <dd className="flex items-center gap-1 text-[13px] font-semibold text-[#43505a]">
                      {versionStats.latestReqs.length} 项需求 · {versionStats.latestPages.length} 个页面
                    </dd>
                  </div>
                </dl>

                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-bold text-[#cf5800]">
                  <span>进入按版本查看</span>
                  <ArrowRight className="h-4 w-4" />
                </span>
              </div>

              {/* Segmented status progress bar + dynamic status counters (hidden for customer/guest) */}
              {!hideStatus && (
              <div className="border-b border-[#f4e2ce] px-4 py-3">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#eddcc8]">
                  {versionStats.barSegments.map(st => {
                    const count = versionStats.statusCounts.get(st.key) ?? 0;
                    if (count === 0) return null;
                    const pct = (count / totalLatest) * 100;
                    return (
                      <div
                        key={st.key}
                        style={{ width: `${pct}%`, backgroundColor: st.barColor }}
                        title={`${st.label}: ${count}`}
                        className="h-full ui-meter"
                      />
                    );
                  })}
                </div>

                <div
                  className="mt-2.5 grid grid-cols-2 gap-2"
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
                      className="flex items-center justify-between border border-[#f2dfc9] bg-white/85 px-3 py-1.5"
                    >
                      <span className="truncate text-[11px] text-[#7b6752]">{card.label}</span>
                      <span className="text-sm font-bold" style={{ color: `light-dark(oklch(from ${card.color} min(l, .48) c h), oklch(from ${card.color} max(l, .8) c h))` }}>
                        {card.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              )}

              {/* Quick list of requirements bound to this active version */}
              <div className="px-4 py-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#7b5515]">
                    本版本绑定需求快速直达（{versionStats.latestReqs.length} 项）
                  </span>
                  <span className="text-[11px] text-[#9a8068]">
                    点击任意需求直接进入规格与页面视图
                  </span>
                </div>

                {versionStats.latestReqs.length === 0 ? (
                  <p className="py-3 text-center text-xs text-[#89949d]">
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
                          className="group flex items-center justify-between gap-2 border border-[#ead1a0] bg-[#fff8eb] px-2.5 py-2 text-left transition hover:border-review-500 hover:bg-white"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <PriorityBadge priority={r.priority} compact />
                            <b className="truncate text-[12px] font-bold text-[#5a421a] group-hover:text-[#c95d08]">
                              {r.code} · {r.title}
                            </b>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[10.5px] text-[#8a6d3b]">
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
            <p className="grid min-h-[72px] place-items-center p-3 text-xs text-[#89949d]">
              暂无版本
            </p>
          )}
        </section>
        )}

        {/* Section 3: Requirement Update Records & Iteration Timeline (1.9 .home-timeline style) */}
        <section className="border border-[#e4e8eb] bg-white">
          {/* Timeline Header (.timeline-head) */}
          <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 border-b border-[#e7ebee] bg-[#fbfcfd] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[15px] font-bold text-[#46535d]">需求更新记录</h2>
              <span className="text-[12px] text-[#68737e]">
                展示 {timelineRecords.length} 条，共 {requirements.length} 项需求 · {pages.length} 个关联页面
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Filter Tabs */}
              <div className="inline-flex border border-[#d6dee6] bg-white">
                <button
                  type="button"
                  onClick={() => setTimelineFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'all'
                      ? 'bg-[#26313b] font-semibold text-white'
                      : 'text-[#52616b] hover:bg-[#f4f6f8]'
                  }`}
                >
                  全部需求 ({requirements.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter('active')}
                  className={`border-l border-[#d6dee6] px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'active'
                      ? 'bg-[#26313b] font-semibold text-white'
                      : 'text-[#52616b] hover:bg-[#f4f6f8]'
                  }`}
                >
                  进行中・梳理中 ({globalReqStats.active})
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter('done')}
                  className={`border-l border-[#d6dee6] px-2.5 py-1 text-xs font-medium transition ${
                    timelineFilter === 'done'
                      ? 'bg-[#26313b] font-semibold text-white'
                      : 'text-[#52616b] hover:bg-[#f4f6f8]'
                  }`}
                >
                  已完成 ({globalReqStats.done})
                </button>
              </div>

              {/* Search box */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#89939c]" />
                <input
                  type="search"
                  value={timelineSearch}
                  onChange={e => setTimelineSearch(e.target.value)}
                  placeholder="搜索需求或页面..."
                  className="h-7 w-44 border border-[#d6dee6] bg-white pl-7 pr-2.5 text-xs text-[#35414b] placeholder-[#94a3b8] focus:border-[var(--review-brand)] focus:outline-none sm:w-52"
                />
              </div>
            </div>
          </div>

          {/* Timeline List (.timeline-list) */}
          <div className="px-4">
            {timelineRecords.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#89949d]">
                暂无匹配的需求更新记录
              </p>
            ) : (
              <div className="divide-y divide-[#edf0f2]">
                {timelineRecords.map(r => {
                  const rPages = pagesByReqId.get(r.id) ?? [];
                  const rVersions = versionsByReqId.get(r.id) ?? [];
                  const latestMs = latestMilestoneByEntityId.get(r.id);
                  const dateText =
                    formatShortDate(r.updatedAt || r.confirmedAt || latestMs?.confirmedAt) ||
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
                      className="grid grid-cols-1 items-start gap-2 py-3 text-[#35414b] sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4"
                    >
                      {/* Left column: Date & Version tag */}
                      <div className="flex flex-wrap items-center gap-1.5 pr-2 pt-0.5 sm:flex-col sm:items-start sm:gap-1">
                        <time className="font-mono text-[11px] text-[#89939c]">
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
                                className="rounded border border-review-200 bg-review-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-review-700 transition hover:border-review-500"
                              >
                                {v.code}
                              </button>
                            ))
                          ) : (
                            <span className="rounded border border-[#e2e8f0] bg-[#f8fafc] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#64748b]">
                              {r.confirmedVersion > 0 ? `v${r.confirmedVersion}` : '未定稿'}
                            </span>
                          )}
                          <PriorityBadge priority={r.priority} compact />
                        </div>
                      </div>

                      {/* Right column: Requirement badge + Page badges + Summary (.timeline-content) */}
                      <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 lg:grid-cols-[minmax(240px,0.85fr)_minmax(260px,1.15fr)]">
                        {/* Clickable requirement badge button (.home-update-requirement) */}
                        <div className="flex flex-wrap items-start gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateMode('requirements', {
                                type: 'requirement',
                                id: r.id,
                                tab: 'overview',
                              })
                            }
                            className="inline-flex max-w-full items-center gap-2 rounded-[4px] border border-[#ead1a0] bg-[#fff8eb] px-2 py-1 text-left text-[11px] leading-[1.3] text-[#7b5515] transition hover:border-review-500 hover:bg-[#fff2d9]"
                          >
                            <b className="truncate text-[12px] font-bold text-[#5a421a]">
                              {r.code} · {r.title}
                            </b>
                            {!hideStatus && (
                              <ReviewStatusBadge
                                status={r.status}
                                kind="requirement"
                                compact
                              />
                            )}
                          </button>
                        </div>

                        {/* Clickable associated page pills (.home-update-pages / .home-update-page) */}
                        <div className="flex flex-wrap items-start gap-1.5 min-w-0">
                          {rPages.length > 0 ? (
                            rPages.map(p => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() =>
                                  onNavigateMode('pages', {
                                    type: 'page',
                                    id: p.id,
                                  })
                                }
                                className="inline-flex max-w-full items-center gap-1.5 rounded-[4px] border border-[#dfe6ea] bg-[#f8fafb] px-2 py-1 text-left text-[11px] leading-[1.3] text-[#5c6a73] transition hover:border-[#f0b46f] hover:bg-[#fffdf9] hover:text-[#202d3d]"
                              >
                                <b className="truncate font-semibold">
                                  {p.code} · {p.title}
                                </b>
                                {!hideStatus && (
                                  <ReviewStatusBadge
                                    status={p.status}
                                    kind="page"
                                    compact
                                  />
                                )}
                              </button>
                            ))
                          ) : (
                            <span className="py-1 text-[11px] text-[#94a3b8]">
                              暂无关联原型页面
                            </span>
                          )}
                        </div>

                        {/* Summary / milestone note spanning full width */}
                        <p className="col-span-full m-0 text-[12px] leading-[1.5] text-[#71808b]">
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
      </div>
    </div>
  );
}
