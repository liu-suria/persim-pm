import type { RequirementFlowView } from '@persim/shared';
import { endpointFormFactor } from '@persim/shared';
import { indexById } from '../lib/collections';
import { reviewStatusMenuOpener } from './status-menu-event';
import { Collapse } from '../components/ui/motion';
import { useDeferredValue, useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { ChevronDown, ChevronRight, FolderOpen } from 'lucide-react';
import { ReviewStatusBadge } from './badges';
import { useReviewStatusConfig } from './statusConfig';
import type { MainSelection, ReviewEndpoint, ReviewPage, ReviewRequirement, ReviewRequirementPageRef, ReviewVersion, StatusContextMenuState, ViewMode } from './types';
import { groupPagesByRequirement, type EndpointPageDirectoryGroup, type PageMenuTreeNode, type SidebarFilters } from './page-directory';
import { flowScreens } from './prototype-stage/flow-links';
import { ReviewSidebarFilterBar } from './ReviewSidebarFilterBar';
import { useSidebarExpansion } from './useSidebarExpansion';
import { SidebarEndpointHeader, SidebarFlowRow, SidebarMenuTree, SidebarPageRow, SidebarRefPages } from './ReviewSidebarRows';
import { buildVersionSections, endpointGroupFlows, filterSidebarRequirements, groupPagesByEndpoint, groupPagesByMenuDirectory } from './review-sidebar-model';
import { groupRequirementsByStatus, groupVersionsByStatus, useStatusGroupExpansion } from '../lib/requirementStatusGroups';
import { ReviewPagesEndpointGroup } from './ReviewPagesEndpointGroup';
import { ReviewRequirementListToolbar, ReviewStatusGroupSection } from './ReviewStatusGroupList';

interface ReviewSidebarProps {
  projectId?: string;
  isInternalPreview?: boolean;
  snapshotId?: string | null;
  viewMode: Exclude<ViewMode, 'home'>;
  endpoints: ReviewEndpoint[];
  versions: ReviewVersion[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementPageRefs?: ReviewRequirementPageRef[];
  requirementFlows?: RequirementFlowView[];
  pageDirectory: EndpointPageDirectoryGroup[];
  selection: MainSelection;
  /** Incremented only on explicit deep-link arrival (?ver= / ?req= / ?page=). */
  deepLinkNonce?: number;
  filters: SidebarFilters;
  canChangeStatus: boolean;
  isGuest?: boolean;
  hideStatus?: boolean;
  onFiltersChange: (patch: Partial<SidebarFilters>) => void;
  onSelect: (target: MainSelection) => void;
  onOpenStatusMenu: (menu: StatusContextMenuState) => void;
  onCloseMobile?: () => void;
}

export function ReviewSidebar({
  projectId,
  isInternalPreview = false,
  snapshotId,
  viewMode,
  endpoints,
  versions,
  requirements,
  pages,
  requirementPageRefs = [],
  requirementFlows = [],
  pageDirectory,
  selection,
  deepLinkNonce = 0,
  filters,
  canChangeStatus,
  isGuest = false,
  hideStatus = false,
  onFiltersChange,
  onSelect,
  onOpenStatusMenu,
  onCloseMobile,
  onSwitchToMemberLogin,
}: ReviewSidebarProps & { onSwitchToMemberLogin?: () => void }) {
  const { versionStatuses, requirementStatuses, pageStatuses, dictionaries } = useReviewStatusConfig();
  const filterStatuses = viewMode === 'pages' ? pageStatuses : requirementStatuses;
  const {
    collapsedFolders, setCollapsedFolders, toggleFolder,
    expandedVersionId, toggleVersion, expandedReqId, setExpandedReqId,
    foldedReqIds, toggleFolded, scrollContainerRef,
  } = useSidebarExpansion({
    projectId, snapshotId, viewMode, versions, requirements, pages,
    requirementPageRefs, requirementFlows, selection, deepLinkNonce,
  });
  const endpointById = useMemo(() => indexById(endpoints), [endpoints]);

  const pagesByReqId = useMemo(() => groupPagesByRequirement(pages), [pages]);

  const pageById = useMemo(() => indexById(pages), [pages]);

  const refsByReqId = useMemo(() => {
    const map = new Map<string, Array<{ ref: ReviewRequirementPageRef; page: ReviewPage }>>();
    for (const ref of requirementPageRefs) {
      const target = pageById.get(ref.pageId);
      if (!target) continue;
      const list = map.get(ref.requirementId) ?? [];
      list.push({ ref, page: target });
      map.set(ref.requirementId, list);
    }
    return map;
  }, [requirementPageRefs, pageById]);

  const versionCodesByReqId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const v of versions) {
      for (const rid of v.requirementIds) {
        const list = map.get(rid) ?? [];
        list.push(v.code);
        map.set(rid, list);
      }
    }
    return map;
  }, [versions]);

  const deferredSearch = useDeferredValue(filters.search);
  const q = deferredSearch.trim().toLowerCase();


  const handleSelect = (target: MainSelection) => {
    onSelect(target);
    onCloseMobile?.();
  };

  const openStatus = reviewStatusMenuOpener(canChangeStatus, onOpenStatusMenu);

  const statusAction = (title: string, open: (event: MouseEvent<HTMLButtonElement>) => void) =>
    canChangeStatus && !hideStatus && (
      <button type="button" aria-label={`修改${title}的状态`} onClick={open}
        className="sr-only shrink-0 rounded px-2 py-2 text-[11px] text-slate-200 focus:not-sr-only [@media(any-pointer:coarse)]:not-sr-only">
        改状态
      </button>
    );


  const versionSections = useMemo(
    () => buildVersionSections({ versions, requirements, pagesByReqId, versionFilter: filters.version, q }),
    [filters.version, pagesByReqId, q, versions, requirements],
  );

  const { groups: versionStatusGroups, unassigned: unassignedVersionSection } = useMemo(
    () =>
      groupVersionsByStatus(versionSections, {
        customStatuses: versionStatuses,
        expandPrepByDefault: isInternalPreview,
      }),
    [versionSections, versionStatuses, isInternalPreview],
  );

  const activeVersionId = useMemo(() => {
    if (selection.type === 'version') return selection.versionId;
    if (expandedVersionId && expandedVersionId !== '__unassigned__') return expandedVersionId;
    return null;
  }, [selection, expandedVersionId]);

  const activeVersionGroupKey = useMemo(() => {
    if (!activeVersionId) return null;
    return versionStatusGroups.find(g => g.items.some(s => s.version?.id === activeVersionId))?.key ?? null;
  }, [activeVersionId, versionStatusGroups]);

  const versionGroupExp = useStatusGroupExpansion(
    `review-ver:${isInternalPreview ? 'preview' : 'formal'}:${projectId ?? 'default'}`,
    versionStatusGroups,
    {
      forceExpandAll: Boolean(q) || filters.version !== 'all',
      activeGroupKey: activeVersionGroupKey,
    },
  );

  const filteredRequirements = useMemo(
    () => filterSidebarRequirements({ requirements, pagesByReqId, status: filters.status, priority: filters.priority, q }),
    [filters.priority, filters.status, pagesByReqId, q, requirements],
  );

  const requirementStatusGroups = useMemo(
    () =>
      groupRequirementsByStatus(filteredRequirements, {
        customStatuses: requirementStatuses,
        expandPrepByDefault: isInternalPreview,
        previewMode: isInternalPreview,
      }),
    [filteredRequirements, requirementStatuses, isInternalPreview],
  );

  // In internal preview, auto-open the first "organizing" requirement once on entry so its pages are immediately visible.
  const autoOpenedPreviewPrepRef = useRef(false);
  useEffect(() => {
    if (!isInternalPreview || viewMode !== 'requirements' || autoOpenedPreviewPrepRef.current) return;
    const prepGroup = requirementStatusGroups.find(g => g.tier === 'prep' && g.items.length > 0);
    if (!prepGroup) return;
    autoOpenedPreviewPrepRef.current = true;
    setExpandedReqId(prev => prev ?? prepGroup.items[0].id);
  }, [isInternalPreview, viewMode, requirementStatusGroups, setExpandedReqId]);

  const activeSelectionReqId = useMemo(() => {
    if (selection.type === 'requirement') return selection.id;
    if (selection.type === 'page') {
      if (selection.flowId) {
        const fl = requirementFlows.find(f => f.id === selection.flowId);
        if (fl) return fl.requirementId;
      }
      return pageById.get(selection.id)?.requirementId ?? requirementPageRefs.find(ref => ref.pageId === selection.id)?.requirementId ?? null;
    }
    return null;
  }, [selection, requirementFlows, pageById, requirementPageRefs]);

  const activeStatusGroupKey = useMemo(() => {
    if (!activeSelectionReqId) return null;
    return requirementStatusGroups.find(g => g.items.some(r => r.id === activeSelectionReqId))?.key ?? null;
  }, [activeSelectionReqId, requirementStatusGroups]);

  const statusGroupExp = useStatusGroupExpansion(
    `review:${isInternalPreview ? 'preview' : 'formal'}:${projectId ?? 'default'}`,
    requirementStatusGroups,
    {
      forceExpandAll: Boolean(q) || filters.status !== 'all',
      activeGroupKey: activeStatusGroupKey,
    },
  );

  const renderPageRow = (
    pg: ReviewPage,
    options?: { subtitle?: string; menuPathTag?: string; versionCount?: number; activeOverride?: boolean; indentPx?: number }
  ) => {
    const ep = endpointById.get(pg.endpointId ?? '');
    const isDesktopEp = ep ? endpointFormFactor(ep.kind) === 'desktop' : false;
    return (
      <SidebarPageRow key={pg.id} page={pg} projectId={projectId} mobileViewport={!isDesktopEp}
        active={options?.activeOverride ?? (selection.type === 'page' && selection.id === pg.id)}
        versionCount={options?.versionCount ?? 1} menuPathTag={options?.menuPathTag?.trim()} subtitle={options?.subtitle}
        indentPx={options?.indentPx} showStatusBadge={false}
        onSelect={() => handleSelect({ type: 'page', id: pg.id })} onContextMenu={e => openStatus(e, 'page', pg)}
        statusAction={viewMode !== 'pages' ? statusAction(pg.title, e => openStatus(e, 'page', pg)) : null} />
    );
  };

  const renderMenuTreeNode = (node: PageMenuTreeNode, depth = 0) => (
    <SidebarMenuTree key={node.key} node={node} depth={depth} collapsedFolders={collapsedFolders} onToggleFolder={toggleFolder}
      selection={selection} renderPageRow={renderPageRow} />
  );

  const hasExpandedReqInView =
    expandedReqId !== null && filteredRequirements.some(r => r.id === expandedReqId);

  const toggleReq = (reqId: string) => {
    setExpandedReqId(prev => (prev === reqId ? null : reqId));
  };

  const renderRequirementBody = (
    r: ReviewRequirement,
    epGroups: Array<{ label: string; pages: ReviewPage[] }>,
    reqRefs: Array<{ ref: ReviewRequirementPageRef; page: ReviewPage }>
  ) => (
    <div className="bg-white py-1.5">
      {epGroups.map((eg, egIdx) => {
        const epId = eg.pages[0]?.endpointId ?? null;
        const epMeta = epId ? endpoints.find(e => e.id === epId) : undefined;
        const isDesktopEp = epMeta ? endpointFormFactor(epMeta.kind) === 'desktop' : false;
        const { flows: epFlows, ungroupedPages } = endpointGroupFlows(requirementFlows, r.id, epId, eg.pages);

        return (
          <div
            key={eg.label}
            className={egIdx > 0 ? 'mt-2 border-t border-[#f0eeea] pt-2' : ''}
          >
            <SidebarEndpointHeader kind={epMeta?.kind} label={eg.label} flowCount={epFlows.length} pageCount={eg.pages.length} />
            <div className="ml-3 border-l-2 border-[#f3e8d6] pl-1.5 pr-1.5">
              {epFlows.map((fl, fIdx) => (
                <SidebarFlowRow key={fl.id} flow={fl} previousTitle={fIdx > 0 ? epFlows[fIdx - 1].title : null}
                  selection={selection} projectId={projectId} pageById={pageById} mobileViewport={!isDesktopEp}
                  hideStatus={hideStatus} canChangeStatus={canChangeStatus}
                  onSelect={(pageId) => handleSelect({ type: 'page', id: pageId, flowId: fl.id })}
                  onOpenStatus={e => openStatus(e, 'flow', fl)} />
              ))}
              {groupPagesByMenuDirectory(ungroupedPages).map((dirGroup, dirIdx) => {
                const hasPreviousContent = epFlows.length > 0 || dirIdx > 0;
                if (dirGroup.segments.length === 0) {
                  return (
                    <div key="__root__" className={hasPreviousContent ? 'mt-1.5 pt-1 border-t border-[#f3f1ec]' : ''}>
                      {dirGroup.pages.map(pg => renderPageRow(pg))}
                    </div>
                  );
                }
                return (
                  <div
                    key={dirGroup.key}
                    className={hasPreviousContent ? 'mt-1.5 pt-1.5 border-t border-[#f3f1ec]' : 'mt-0.5'}
                  >
                    <div
                      title={`后台菜单目录：${dirGroup.segments.join(' / ')}`}
                      className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-medium text-[#78716c]"
                    >
                      <FolderOpen className="h-3 w-3 shrink-0 text-[#a8a29e]" />
                      <span className="min-w-0 truncate">
                        {dirGroup.segments.map((seg, sIdx) => (
                          <span key={`${seg}-${sIdx}`}>
                            {sIdx > 0 && <span className="mx-1 text-[#c7c2ba]">›</span>}
                            <span>{seg}</span>
                          </span>
                        ))}
                      </span>
                    </div>
                    <div className="ml-[13px] border-l border-[#ece9e2] pl-1.5">
                      {dirGroup.pages.map(pg => renderPageRow(pg))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {reqRefs.length > 0 && (
        <SidebarRefPages refs={reqRefs} selection={selection} onSelect={(pageId) => handleSelect({ type: 'page', id: pageId })} />
      )}
      {epGroups.length === 0 && reqRefs.length === 0 && (
        <div className="px-3 py-2 text-[11px] text-[#a8a29e]">暂无关联页面</div>
      )}
    </div>
  );

  const renderRequirementBlock = (
    r: ReviewRequirement,
    showVersionTags = false,
    collapsible = true,
    groupedByStatus = false
  ) => {
    const reqPages = pagesByReqId.get(r.id) ?? [];
    const reqRefs = refsByReqId.get(r.id) ?? [];
    const active = selection.type === 'requirement' && selection.id === r.id;
    const epGroups = groupPagesByEndpoint(reqPages, endpointById);
    const vCodes = showVersionTags ? versionCodesByReqId.get(r.id) ?? [] : [];
    const hasBody = epGroups.length > 0 || reqRefs.length > 0;
    // While searching, or when an explicit filter narrows the list to a single requirement, show it opened up.
    const isExpanded =
      !collapsible ||
      Boolean(q) ||
      ((filters.status !== 'all' || filters.priority !== 'all') && filteredRequirements.length === 1) ||
      expandedReqId === r.id;
    const folded = !collapsible && !q && foldedReqIds.has(r.id);
    const isBodyOpen = collapsible ? isExpanded : !folded;
    const containsSelection =
      selection.type === 'page' &&
      (selection.flowId
        ? requirementFlows.some(fl => fl.id === selection.flowId && fl.requirementId === r.id)
        : (reqPages.some(pg => pg.id === selection.id) || reqRefs.some(x => x.page.id === selection.id)));
    const pageCount = reqPages.length + reqRefs.length;
    const reqFlows = requirementFlows.filter(f => f.requirementId === r.id);
    const flowCoveredPageIds = new Set(reqFlows.flatMap(fl => [...flowScreens(fl.nodes).pageIds]));
    const standalonePagesCount = reqPages.filter(pg => !flowCoveredPageIds.has(pg.id)).length;
    const countSummaryLabel =
      reqFlows.length > 0
        ? standalonePagesCount > 0
          ? `${reqFlows.length} 流程 · ${standalonePagesCount} 页`
          : `${reqFlows.length} 条主流程`
        : `${pageCount} 个页面`;
    const bodyId = `review-req-body-${r.id}`;

    const headerTitle = [
      `${r.code} ${r.title}`,
      !isGuest ? `优先级 ${String(r.priority ?? '').toUpperCase()}` : '',
      !isGuest && r.confirmedVersion > 0 ? `定稿 v${r.confirmedVersion}` : '',
      vCodes.length > 0 ? `上线版本 ${vCodes.join(' / ')}` : '',
      collapsible ? `${pageCount} 个页面 · ${isExpanded ? '再次点击收起' : '点击展开'}` : '',
      canChangeStatus ? '可修改状态' : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const rawPriority = String(r.priority ?? '').trim();
    const priorityKey = rawPriority.toLowerCase();
    const customPriority = rawPriority
      ? dictionaries?.priorities?.find(p => p.key.toLowerCase() === priorityKey)
      : undefined;
    const priorityLabel = customPriority?.label || (rawPriority ? rawPriority.toUpperCase() : '');
    const priorityShort = rawPriority ? rawPriority.toUpperCase() : '';
    const priorityTextCls =
      priorityKey === 'p0'
        ? 'text-rose-600'
        : priorityKey === 'p1'
          ? 'text-[#b45309]'
          : 'text-[#78716c]';
    const isHighlighted = active || containsSelection || isExpanded;

    const headerBody = (
      <div className="flex w-full min-w-0 flex-col gap-1">
        {/* Row 1: Requirement code tag + subtle priority/version */}
        <div className="flex items-center justify-between gap-2 leading-none">
          <div className="flex min-w-0 items-center gap-1.5">
            {r.pinned && (
              <span
                title="已置顶需求"
                className="shrink-0 rounded-sm bg-amber-100 px-1 text-[9px] font-bold leading-[15px] text-amber-800 ring-1 ring-inset ring-amber-300/70"
              >
                顶
              </span>
            )}
            <span
              className={`inline-flex shrink-0 items-center rounded px-1.5 py-[1px] font-mono text-[10.5px] font-bold leading-[15px] tracking-tight transition-colors ${
                isHighlighted
                  ? 'bg-[#b45309] text-white'
                  : 'border border-[#e7e5e4] bg-[#f5f5f4] text-[#44403c]'
              }`}
            >
              {r.code}
            </span>
            {!isGuest && priorityShort && (
              <span
                title={priorityLabel}
                className={`shrink-0 font-mono text-[10.5px] font-bold ${priorityTextCls}`}
              >
                {priorityShort}
              </span>
            )}
            {!isGuest && r.confirmedVersion > 0 && (
              <span
                title={`当前已定稿版本 v${r.confirmedVersion}`}
                className="shrink-0 font-mono text-[10.5px] text-[#a8a29e]"
              >
                v{r.confirmedVersion}
              </span>
            )}
          </div>
          {!hideStatus && !groupedByStatus && (
            <span className="shrink-0">
              <ReviewStatusBadge status={r.status} kind="requirement" theme="light" compact subtle />
            </span>
          )}
        </div>

        {/* Row 2: Full-width multi-line requirement title (never truncated) */}
        <div
          className={`whitespace-normal break-words text-[12.5px] leading-[1.4] ${
            isHighlighted ? 'font-bold text-[#1c1917]' : 'font-semibold text-[#292524]'
          }`}
        >
          {r.title}
        </div>

        {/* Row 3: Subtle footer hint & page/flow count */}
        <div className="flex items-center justify-between gap-2 text-[10px] leading-none text-[#78716c]">
          <span className="truncate">
            {pageCount === 0
              ? '暂无关联页面'
              : isBodyOpen
                ? '已展开关联页面'
                : '点击查看页面'}
          </span>
          <span
            data-testid="review-req-page-count"
            className={`shrink-0 font-mono tabular-nums transition-colors ${
              isHighlighted ? 'text-[#92400e]' : 'text-[#78716c]'
            }`}
          >
            {countSummaryLabel}
          </span>
        </div>
      </div>
    );

    if (!collapsible) {
      const flatFrameCls = active
        ? 'border-b border-[#e7e5e0] bg-[#fffbeb] last:border-b-0'
        : containsSelection
          ? 'border-b border-[#e7e5e0] bg-[#faf9f6] last:border-b-0'
          : 'border-b border-[#f0eeea] bg-white last:border-b-0 hover:bg-[#faf9f6]';

      return (
        <div
          key={r.id}
          data-testid="review-req-group"
          data-req-code={r.code}
          data-review-active={active ? 'true' : undefined}
          data-expanded={folded ? 'false' : 'true'}
          className={`overflow-hidden transition-colors duration-[var(--dur-fast)] motion-reduce:transition-none ${flatFrameCls}`}
        >
          <div
            className={`flex w-full items-stretch transition-colors ${
              !folded && hasBody
                ? 'border-b border-[#f3e8d6] bg-[#fffbeb]/60'
                : active
                  ? 'bg-[#fffbeb]'
                  : ''
            }`}
          >
            {hasBody && (
              <button
                type="button"
                onClick={() => toggleFolded(r.id)}
                aria-expanded={!folded}
                aria-controls={bodyId}
                aria-label={folded ? `展开 ${r.code} 的页面` : `收起 ${r.code} 的页面`}
                title={folded ? '展开页面列表' : '收起页面列表'}
                className="flex w-6 shrink-0 items-start justify-center pt-[10px] text-[#78716c] transition-colors hover:text-[#1c1917] cursor-pointer"
              >
                <ChevronRight
                  className={`h-3.5 w-3.5 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${
                    folded ? '' : 'rotate-90 text-[#b45309]'
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSelect({ type: 'requirement', id: r.id, tab: 'overview' })}
              onContextMenu={e => openStatus(e, 'requirement', r)}
              title={headerTitle}
              className={`flex min-w-0 flex-1 items-start ${hasBody ? 'pl-0 pr-2.5' : 'px-2.5'} py-2 text-left transition cursor-pointer ${
                active ? 'text-[#1c1917]' : 'text-[#292524]'
              }`}
            >
              {headerBody}
            </button>
            {statusAction(r.title, e => openStatus(e, 'requirement', r))}
          </div>
          {hasBody && !folded && (
            <div id={bodyId} className="bg-white py-1">
              {renderRequirementBody(r, epGroups, reqRefs)}
            </div>
          )}
        </div>
      );
    }

    const groupFrameCls = active || isExpanded || containsSelection
      ? 'rounded-[9px] border border-[#d97706] bg-white shadow-[0_3px_10px_rgba(180,83,9,0.10)]'
      : 'rounded-[9px] border border-[#e5e2dc] bg-white hover:border-[#d6cfc4] hover:shadow-[0_2px_6px_rgba(28,25,23,0.05)]';

    return (
      <div
        key={r.id}
        data-testid="review-req-group"
        data-req-code={r.code}
        data-review-active={active ? 'true' : undefined}
        data-expanded={isExpanded ? 'true' : 'false'}
        className={`group/req overflow-hidden transition-[border-color,box-shadow,background-color] duration-[var(--dur-fast)] motion-reduce:transition-none ${groupFrameCls}`}
      >
        <div
          className={`relative flex w-full items-stretch transition-colors duration-[var(--dur-fast)] motion-reduce:transition-none ${
            isExpanded
              ? 'border-b border-[#fde68a] bg-[#fffbeb]'
              : active
                ? 'bg-[#fffbeb]'
                : ''
          }`}
        >
          {/* Chevron: toggles the group without navigating. */}
          <button aria-label={isExpanded ? '收起页面列表' : '展开页面列表'}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => toggleReq(r.id)}
            title={isExpanded ? '收起页面列表' : '展开页面列表'}
            className="flex w-6 shrink-0 items-start justify-center pt-[10px] text-[#78716c] transition-colors hover:text-[#1c1917] cursor-pointer"
          >
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${
                isExpanded ? 'rotate-90 text-[#b45309]' : ''
              }`}
            />
          </button>
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-controls={bodyId}
            onClick={() => {
              if (!isExpanded) {
                setExpandedReqId(r.id);
                // Keep the mobile drawer open so the newly shown pages can be picked.
                if (!active) onSelect({ type: 'requirement', id: r.id, tab: 'overview' });
              } else if (active) {
                toggleReq(r.id);
              } else {
                handleSelect({ type: 'requirement', id: r.id, tab: 'overview' });
              }
            }}
            onContextMenu={e => openStatus(e, 'requirement', r)}
            title={headerTitle}
            className="flex min-w-0 flex-1 items-start py-2 pr-2.5 text-left text-[#1c1917] outline-none cursor-pointer focus-visible:shadow-[inset_0_0_0_2px_var(--review-brand)]"
          >
            {headerBody}
          </button>
            {statusAction(r.title, e => openStatus(e, 'requirement', r))}
        </div>
        <div
          id={bodyId}
          role="region"
          aria-label={`${r.code} 的页面`}
          inert={!isExpanded}
          className={`grid transition-[grid-template-rows,opacity,visibility] duration-[var(--dur-base)] ease-[var(--ease-standard)] motion-reduce:transition-none ${
            isExpanded ? 'visible grid-rows-[1fr] opacity-100' : 'invisible grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="min-h-0 overflow-hidden">{renderRequirementBody(r, epGroups, reqRefs)}</div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#f5f4f0] text-[#1c1917] select-none">
      <ReviewSidebarFilterBar viewMode={viewMode} filters={filters} onFiltersChange={onFiltersChange}
        versions={versions} endpoints={endpoints.filter(ep => pages.some(p => p.endpointId === ep.id))} filterStatuses={filterStatuses} priorities={dictionaries?.priorities}
        isGuest={isGuest} hideStatus={hideStatus} canChangeStatus={canChangeStatus} isInternalPreview={isInternalPreview} />

      {/* Scrollable Tree Content */}
      <div ref={scrollContainerRef} data-review-scrollbars="light" className="min-h-0 flex-1 overflow-y-auto">
        {viewMode === 'version' && (
          <div className="pb-6">
            {versionSections.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的上线版本</div>
            ) : (
              <>
                <ReviewRequirementListToolbar
                  total={versionSections.filter(s => s.version).length}
                  query={q}
                  statusFilterAll={filters.version === 'all'}
                  isInternalPreview={isInternalPreview}
                  expansion={versionGroupExp}
                  unitLabel="个版本"
                  collapseColdLabel={isInternalPreview ? '折叠已发布' : '仅看活跃'}
                />
                {versionStatusGroups.map(group => (
                  <ReviewStatusGroupSection key={group.key} group={group} expansion={versionGroupExp}>
                    {group.items.map(({ version: v, reqs, progress }) => {
                      if (!v) return null;
                      const active = selection.type === 'version' && selection.versionId === v.id;
                      const isExpanded = Boolean(q) || filters.version === v.id || expandedVersionId === v.id;
                      const doneWidthPct = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
                      const inProgressWidthPct =
                        progress.total > 0 ? (progress.inProgress / progress.total) * 100 : 0;
                      return (
                        <div
                          key={v.id}
                          className={`overflow-hidden rounded-[9px] border transition-[border-color,box-shadow,background-color] ${
                            isExpanded
                              ? 'border-[#94a3b8]/70 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.07)]'
                              : active
                                ? 'border-[#64748b] bg-[#f8fafc]'
                                : 'border-[#e2e8f0] bg-white hover:border-[#cbd5e1]'
                          }`}
                        >
                          <button
                            type="button"
                            data-review-active={active ? 'true' : undefined}
                            aria-expanded={isExpanded}
                            onClick={() => {
                              const willExpand = !isExpanded;
                              toggleVersion(v.id);
                              if (willExpand) {
                                onSelect({ type: 'version', versionId: v.id });
                              } else {
                                handleSelect({ type: 'version', versionId: v.id });
                              }
                            }}
                            onContextMenu={e => openStatus(e, 'version', v)}
                            title={
                              canChangeStatus
                                ? `${v.code} ${v.title}（可修改版本状态）`
                                : `${v.code} ${v.title}`
                            }
                            className={`flex w-full flex-col gap-1 px-2.5 py-2 text-left transition cursor-pointer ${
                              isExpanded
                                ? 'border-b border-[#e2e8f0] bg-[#f1f5f9] text-[#0f172a]'
                                : active
                                  ? 'bg-[#f1f5f9] text-[#0f172a]'
                                  : 'bg-transparent text-[#0f172a] hover:bg-[#f8fafc]'
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <ChevronRight
                                  data-open={isExpanded}
                                  className={`ui-chevron h-3.5 w-3.5 shrink-0 ${isExpanded ? 'text-[#334155]' : 'text-[#64748b]'}`}
                                />
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    isExpanded
                                      ? 'bg-[#1e293b] text-white'
                                      : 'border border-[#cbd5e1] bg-white text-[#334155]'
                                  }`}
                                >
                                  版本
                                </span>
                                <span className="font-mono text-[13px] font-bold tracking-tight text-[#0f172a]">
                                  {v.code}
                                </span>
                              </span>
                            </div>
                            <div className="whitespace-normal break-words pl-5 text-[12px] font-semibold leading-snug text-[#334155]">
                              {v.title}
                            </div>
                            <div className="flex items-center justify-between pl-5 text-[10px] text-[#64748b]">
                              <span>{reqs.length} 个需求</span>
                              {v.plannedDate && <span>计划 {v.plannedDate}</span>}
                            </div>
                            {!hideStatus && progress.total > 0 && (
                              <div
                                data-testid="review-version-progress"
                                className="mt-1 space-y-1 pl-5"
                                title={`已完成 ${progress.done} / 开发中 ${progress.inProgress} / 可开发 ${progress.ready} / 共 ${progress.total} 项需求`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] leading-none">
                                  <span className="font-mono font-medium text-[#2f7d57]">
                                    已完成 {progress.done}/{progress.total} · {progress.donePct}%
                                  </span>
                                  {progress.inProgress > 0 && (
                                    <span className="shrink-0 font-mono font-medium text-[#3b6ea5]">
                                      开发中 {progress.inProgress}
                                    </span>
                                  )}
                                </div>
                                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                                  {doneWidthPct > 0 && (
                                    <div style={{ width: `${doneWidthPct}%` }} className="h-full bg-[#4d9a72] ui-meter" />
                                  )}
                                  {inProgressWidthPct > 0 && (
                                    <div style={{ width: `${inProgressWidthPct}%` }} className="h-full bg-[#6b93c2] ui-meter" />
                                  )}
                                </div>
                              </div>
                            )}
                          </button>
                          {statusAction(v.title, e => openStatus(e, 'version', v))}
                          <Collapse open={isExpanded} lazy>
                            {() => (
                              <div className="bg-white">
                                {reqs.length === 0 ? (
                                  <div className="px-3 py-2.5 text-[11px] text-[#78716c]">暂未绑定需求</div>
                                ) : (
                                  reqs.map(r => renderRequirementBlock(r, false, false))
                                )}
                              </div>
                            )}
                          </Collapse>
                        </div>
                      );
                    })}
                  </ReviewStatusGroupSection>
                ))}
                {unassignedVersionSection && (() => {
                  const reqs = unassignedVersionSection.reqs;
                  const isUnassignedExpanded = Boolean(q) || expandedVersionId === '__unassigned__';
                  return (
                    <section key="__unassigned__" className="mx-2.5 my-2 overflow-hidden rounded-[11px] border border-[#e5e2dc] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
                      <button
                        type="button"
                        aria-expanded={isUnassignedExpanded}
                        onClick={() => toggleVersion('__unassigned__')}
                        className="flex w-full items-center justify-between gap-2 bg-transparent px-2.5 py-2 text-left text-[#57534e] transition hover:bg-[#fcfbfa] hover:text-[#1c1917] cursor-pointer"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#f5f5f4] text-[#78716c]">
                            {isUnassignedExpanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                          </span>
                          <span className="h-2 w-2 shrink-0 rounded-full bg-[#a8a29e]" />
                          <span className="truncate text-[12px] font-semibold">未分配版本</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-[#f0eeea] px-2 py-[1.5px] font-mono text-[10.5px] font-bold leading-tight text-[#57534e]">
                          {reqs.length}
                        </span>
                      </button>
                      <Collapse open={isUnassignedExpanded} lazy>
                        {() => (
                          <div className="border-t border-[#e7e5e0] bg-white">
                            {reqs.map(r => renderRequirementBlock(r, false, false))}
                          </div>
                        )}
                      </Collapse>
                    </section>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {viewMode === 'requirements' && (
          <div className="pb-6">
            {filteredRequirements.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的需求</div>
            ) : (
              <>
                <ReviewRequirementListToolbar total={filteredRequirements.length} query={q} statusFilterAll={filters.status === 'all'}
                  isInternalPreview={isInternalPreview} expansion={statusGroupExp}
                  showCollapse={!q && hasExpandedReqInView} onCollapse={() => setExpandedReqId(null)} />
                {requirementStatusGroups.map(group => (
                  <ReviewStatusGroupSection key={group.key} group={group} expansion={statusGroupExp}>
                    {group.items.map(r => renderRequirementBlock(r, !isGuest, true, true))}
                  </ReviewStatusGroupSection>
                ))}
              </>
            )}
          </div>
        )}

        {viewMode === 'pages' && (
          <div className="pb-6">
            {pageDirectory.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的页面</div>
            ) : (
              pageDirectory.map(group => (
                <ReviewPagesEndpointGroup key={group.endpointId} group={group} requirementFlows={requirementFlows} q={q}
                  selection={selection} collapsedFolders={collapsedFolders} setCollapsedFolders={setCollapsedFolders}
                  handleSelect={handleSelect} renderMenuTreeNode={renderMenuTreeNode} />
              ))
            )}
          </div>
        )}
      </div>

      {isGuest && onSwitchToMemberLogin && (
        <div className="shrink-0 border-t border-white/10 bg-[#1c252d] px-3 py-2 flex items-center justify-between text-[11px] text-[#94a3b8]">
          <span>当前为访客只读视图</span>
          <button
            type="button"
            onClick={onSwitchToMemberLogin}
            className="font-semibold text-[#f5aa5c] hover:text-white transition"
          >
            切换成员登录 →
          </button>
        </div>
      )}
    </div>
  );
}
