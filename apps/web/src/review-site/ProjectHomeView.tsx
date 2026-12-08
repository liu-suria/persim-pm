import type { RequirementFlowView } from '@persim/shared';
import { useMemo, useState } from 'react';
import { groupPagesByRequirement } from './page-directory';
import {
  computeHomeFlowStats,
  computeUniqueLogicalPages,
  computeVersionStats,
  countRequirementProgress,
  filterTimelineRecords,
  groupVersionsByRequirement,
  latestMilestoneByEntity,
  type TimelineFilter,
} from './project-home-stats';
import { REVIEW_STATUSES, useReviewStatusConfig } from './statusConfig';
import type { MainSelection, ReviewContract, ReviewEndpoint, ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion, ViewMode } from './types';
import { ProjectHomeHeader } from './ProjectHomeHeader';
import { ProjectHomeKpiCards } from './ProjectHomeKpiCards';
import { ProjectHomeVersionCard } from './ProjectHomeVersionCard';
import { ProjectHomeTimeline } from './ProjectHomeTimeline';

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

const BUILTIN_REQUIREMENT_STATUS_KEYS = REVIEW_STATUSES.map(s => s.key);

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
  const { requirementStatuses, normalizeStatusKey, getStatusDef } = useReviewStatusConfig();
  const statuses = useMemo(() => ({ normalizeStatusKey, getStatusDef }), [normalizeStatusKey, getStatusDef]);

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
  const globalReqStats = useMemo(() => countRequirementProgress(requirements, statuses), [requirements, statuses]);
  const pagesByReqId = useMemo(() => groupPagesByRequirement(pages), [pages]);
  const versionsByReqId = useMemo(() => groupVersionsByRequirement(versions), [versions]);
  const latestMilestoneByEntityId = useMemo(() => latestMilestoneByEntity(milestones), [milestones]);
  const versionStats = useMemo(
    () => computeVersionStats({ activeVersion, requirements, pages, requirementStatuses, builtinStatusKeys: BUILTIN_REQUIREMENT_STATUS_KEYS, statuses }),
    [activeVersion, pages, requirementStatuses, requirements, statuses]
  );
  // Timeline records sorted by latest updatedAt / confirmedAt
  const timelineRecords = useMemo(
    () => filterTimelineRecords({ requirements, pagesByReqId, filter: timelineFilter, search: timelineSearch, statuses }),
    [pagesByReqId, requirements, statuses, timelineFilter, timelineSearch]
  );

  const hasReviewContent = Boolean(activeVersion || requirements.length || pages.length);
  const browseMode = activeVersion ? 'version' : requirements.length ? 'requirements' : 'pages';

  return (
    <div className="min-h-full flex-1 overflow-y-auto bg-[#f5f4f0] px-4 pt-5 pb-12 sm:px-7">
      <div className="mx-auto max-w-6xl space-y-4">
        <ProjectHomeHeader
          project={project}
          activeVersion={activeVersion}
          hasReviewContent={hasReviewContent}
          browseMode={browseMode}
          canViewContracts={canViewContracts}
          canViewDevIssues={canViewDevIssues}
          onNavigateMode={onNavigateMode}
          onOpenContracts={onOpenContracts}
          onOpenDevCollab={onOpenDevCollab}
        />

        {!hasReviewContent ? (
          <section className="rounded-xl border border-[#e7e5e0] bg-white p-6 text-center shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
            <h2 className="text-sm font-semibold text-[#1c1917]">暂无可浏览的评审内容</h2>
            <p className="mt-1 text-xs text-[#78716c]">请联系项目负责人确认已发布的内容和当前账号的可见范围。</p>
          </section>
        ) : <>
        <ProjectHomeKpiCards
          versionCount={versions.length}
          defaultActiveVersion={defaultActiveVersion}
          activeVersion={activeVersion}
          requirementCount={requirements.length}
          pageCount={pages.length}
          uniquePageCount={uniqueLogicalPages.length}
          flowStats={flowStats}
          requirementProgress={globalReqStats}
          milestoneCount={milestones.length}
          contractCount={contracts.length}
          hideStatus={hideStatus}
          canViewContracts={canViewContracts}
          onNavigateMode={onNavigateMode}
          onOpenContracts={onOpenContracts}
        />

        {/* Section 2: Current Active Version Focus Card */}
        {versions.length === 0 ? (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e7e5e0] bg-white px-5 py-3.5 text-[12px] text-[#78716c] shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
            <span>
              <b className="mr-1.5 text-[13px] font-semibold text-[#1c1917]">上线版本</b>
              {requirements.length ? '项目还没有规划上线版本，下方可按需求浏览更新记录。' : '项目还没有规划上线版本，可按页面浏览已发布的原型。'}
            </span>
          </section>
        ) : (
          <ProjectHomeVersionCard
            versions={versions}
            activeVersion={activeVersion}
            versionStats={versionStats}
            pagesByReqId={pagesByReqId}
            hideStatus={hideStatus}
            onSelectVersion={setSelectedVersionId}
            onNavigateMode={onNavigateMode}
          />
        )}

        {/* Section 3: Requirement Update Records & Iteration Timeline */}
        <ProjectHomeTimeline
          projectId={project.id}
          records={timelineRecords}
          requirementCount={requirements.length}
          pageCount={pages.length}
          requirementFlows={requirementFlows}
          requirementProgress={globalReqStats}
          pagesByReqId={pagesByReqId}
          versionsByReqId={versionsByReqId}
          latestMilestoneByEntityId={latestMilestoneByEntityId}
          timelineFilter={timelineFilter}
          timelineSearch={timelineSearch}
          hideStatus={hideStatus}
          onTimelineFilterChange={setTimelineFilter}
          onTimelineSearchChange={setTimelineSearch}
          onNavigateMode={onNavigateMode}
        />
        </>}
      </div>
    </div>
  );
}
