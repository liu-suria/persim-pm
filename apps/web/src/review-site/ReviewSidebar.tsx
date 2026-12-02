import { reviewStatusMenuOpener } from './status-menu-event';
import { prefetchPageRender } from './app/pageRenderPrefetch';
import { reviewRenderHref } from '../lib/review-links';
import { smoothScroll } from '../motion';
import { Collapse } from '../components/ui/motion';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ChevronRight, ChevronsDownUp, FileCode2, Folder, FolderOpen, GitBranch, Layers, Monitor, Search, Smartphone, X } from 'lucide-react';
import { compareRequirementListOrder } from '@persim/shared';
import { ReviewStatusBadge } from './badges';
import { normalizeReviewStatus, useReviewStatusConfig } from './statusConfig';
import type {
  MainSelection,
  ReviewEndpoint,
  ReviewPage,
  ReviewRequirement,
  ReviewRequirementFlow,
  ReviewRequirementPageRef,
  ReviewVersion,
  StatusContextMenuState,
  ViewMode,
} from './types';
import { groupPagesByRequirement, computeVersionProgress, getEndpointLabel, type EndpointPageDirectoryGroup, type PageMenuTreeNode, type SidebarFilters, type VersionProgressSummary } from './page-directory';

interface ReviewSidebarProps {
  projectId?: string;
  snapshotId?: string | null;
  viewMode: Exclude<ViewMode, 'home'>;
  endpoints: ReviewEndpoint[];
  versions: ReviewVersion[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementPageRefs?: ReviewRequirementPageRef[];
  requirementFlows?: ReviewRequirementFlow[];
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
  const { requirementStatuses, pageStatuses, dictionaries } = useReviewStatusConfig();
  const filterStatuses = viewMode === 'pages' ? pageStatuses : requirementStatuses;
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  // Versions and requirements both default to collapsed; expanding a new one collapses the previous one (accordion).
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [expandedReqId, setExpandedReqId] = useState<string | null>(null);
  // Inside an opened version every requirement starts expanded; these are the ones the reader folded.
  const [foldedReqIds, setFoldedReqIds] = useState<Set<string>>(() => new Set());
  const toggleFolded = (id: string) =>
    setFoldedReqIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const lastAppliedDeepLinkRef = useRef(0);
  const autoExpandedInitialReqRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setExpandedVersionId(null);
    setExpandedReqId(null);
    setFoldedReqIds(new Set());
    // v2.13: the URL restore can switch the view mode right after a deep link was applied; let the
    // deep-link effect below re-open the selected item instead of leaving everything collapsed.
    lastAppliedDeepLinkRef.current = 0;
    autoExpandedInitialReqRef.current = false;
  }, [projectId, snapshotId, viewMode]);

  // Auto-expand the first requirement once when entering requirements mode with <= 3 items,
  // without resetting user-expanded versions/requirements when requirement data updates (e.g. lazy PRD fetch).
  useEffect(() => {
    if (viewMode !== 'requirements' || autoExpandedInitialReqRef.current || requirements.length === 0) return;
    autoExpandedInitialReqRef.current = true;
    if (requirements.length <= 3) {
      setExpandedReqId(prev => prev ?? requirements[0].id);
    }
  }, [viewMode, requirements]);

  // Explicit deep links (?ver= / ?req= / ?page=) and QuickJump (Cmd+K) auto-expand only the
  // matching version & requirement and smoothly scroll the active row into view.
  useEffect(() => {
    if (!deepLinkNonce || deepLinkNonce === lastAppliedDeepLinkRef.current) return;
    if (selection.type === 'home') return;

    if (selection.type === 'version') {
      lastAppliedDeepLinkRef.current = deepLinkNonce;
      setExpandedVersionId(selection.versionId);
      setExpandedReqId(null);
    } else {
      const targetReqId =
        selection.type === 'requirement'
          ? selection.id
          : (pages.find(pg => pg.id === selection.id)?.requirementId ??
            requirementPageRefs.find(ref => ref.pageId === selection.id)?.requirementId ??
            null);

      // v2.13: a deep link can arrive before the page list loads; only consume it once the
      // owning requirement is known, so the link still opens its group after data arrives.
      if (!targetReqId) return;
      lastAppliedDeepLinkRef.current = deepLinkNonce;
      {
        setExpandedReqId(targetReqId);
        const ownerVer = versions.find(v => v.requirementIds.includes(targetReqId));
        setExpandedVersionId(ownerVer ? ownerVer.id : '__unassigned__');
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      const activeEl = scrollContainerRef.current?.querySelector<HTMLElement>(
        '[data-review-active="true"]'
      );
      activeEl?.scrollIntoView({ block: 'nearest', behavior: smoothScroll() });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [deepLinkNonce, pages, requirementPageRefs, selection, versions, viewMode]);

  const toggleFolder = (folderKey: string) => {
    setCollapsedFolders(prev => ({ ...prev, [folderKey]: !prev[folderKey] }));
  };

  const toggleVersion = (versionId: string) => {
    setExpandedVersionId(prev => (prev === versionId ? null : versionId));
    setExpandedReqId(null);
  };
  const endpointById = useMemo(() => {
    const map = new Map<string, ReviewEndpoint>();
    for (const ep of endpoints) map.set(ep.id, ep);
    return map;
  }, [endpoints]);

  const requirementById = useMemo(() => {
    const map = new Map<string, ReviewRequirement>();
    for (const r of requirements) map.set(r.id, r);
    return map;
  }, [requirements]);

  const pagesByReqId = useMemo(() => groupPagesByRequirement(pages), [pages]);

  const pageById = useMemo(() => {
    const map = new Map<string, ReviewPage>();
    for (const pg of pages) map.set(pg.id, pg);
    return map;
  }, [pages]);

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

  const matchesReqSearch = (r: ReviewRequirement, reqPages: ReviewPage[]): boolean => {
    if (!q) return true;
    if (
      r.title.toLowerCase().includes(q) ||
      (r.code ?? '').toLowerCase().includes(q) ||
      (r.summary ?? '').toLowerCase().includes(q)
    ) {
      return true;
    }
    return reqPages.some(
      pg =>
        pg.title.toLowerCase().includes(q) ||
        (pg.code ?? '').toLowerCase().includes(q) ||
        (pg.baseCode ?? '').toLowerCase().includes(q) ||
        (pg.legacyCode ?? '').toLowerCase().includes(q) ||
        (pg.menuPath ?? '').toLowerCase().includes(q)
    );
  };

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

  // Group pages by endpoint helper
  const groupPagesByEndpoint = (list: ReviewPage[]) => {
    const groups = new Map<string, { label: string; pages: ReviewPage[] }>();
    for (const pg of list) {
      const epKey = pg.endpointId ?? '__none__';
      const existing = groups.get(epKey);
      if (existing) {
        existing.pages.push(pg);
      } else {
        groups.set(epKey, {
          label: getEndpointLabel(pg.endpointId, endpointById),
          pages: [pg],
        });
      }
    }
    return Array.from(groups.values());
  };

  // Version mode sections: real project versions + unbound requirements
  const versionSections = useMemo(() => {
    const assignedReqIds = new Set<string>();
    const sections: Array<{
      version: ReviewVersion | null;
      reqs: ReviewRequirement[];
      progress: VersionProgressSummary;
    }> = [];

    for (const v of versions) {
      for (const rid of v.requirementIds) assignedReqIds.add(rid);
      if (filters.version !== 'all' && filters.version !== v.id) continue;
      const allBoundReqs = v.requirementIds
        .map(id => requirementById.get(id))
        .filter((r): r is ReviewRequirement => Boolean(r));
      const boundReqs = allBoundReqs
        .filter(r => matchesReqSearch(r, pagesByReqId.get(r.id) ?? []))
        .sort(compareRequirementListOrder);
      if (q && boundReqs.length === 0 && !v.code.toLowerCase().includes(q) && !v.title.toLowerCase().includes(q)) {
        continue;
      }
      sections.push({
        version: v,
        reqs: boundReqs,
        progress: computeVersionProgress(allBoundReqs),
      });
    }

    // v2.14.1: requirements not bound to any version used to vanish from this view (the renderer already
    // had a 「未分配版本的需求」 group, but it was never built).
    if (filters.version === 'all' || filters.version === '__unassigned__') {
      const unassigned = requirements
        .filter(r => !assignedReqIds.has(r.id))
        .filter(r => matchesReqSearch(r, pagesByReqId.get(r.id) ?? []));
      if (unassigned.length > 0) {
        sections.push({ version: null, reqs: unassigned, progress: computeVersionProgress(unassigned) });
      }
    }

    return sections;
  }, [filters.version, pagesByReqId, q, requirementById, versions, requirements]);

  // Requirements mode list (pinned first, then natural code order)
  const filteredRequirements = useMemo(() => {
    return requirements
      .filter(r => {
        if (filters.status !== 'all') {
          const rawStatus = String(r.status ?? '').trim();
          const exactMatch = rawStatus === filters.status;
          const legacyMatch =
            !exactMatch &&
            rawStatus.toLowerCase() !== filters.status.toLowerCase() &&
            !requirements.some((other) => String(other.status ?? '').trim() === filters.status) &&
            normalizeReviewStatus(rawStatus) === filters.status;
          if (!exactMatch && !legacyMatch) return false;
        }
        if (filters.priority !== 'all' && (r.priority ?? '').toLowerCase() !== filters.priority) return false;
        return matchesReqSearch(r, pagesByReqId.get(r.id) ?? []);
      })
      .sort(compareRequirementListOrder);
  }, [filters.priority, filters.status, pagesByReqId, q, requirements]);

  const renderPageRow = (
    pg: ReviewPage,
    options?: {
      subtitle?: string;
      menuPathTag?: string;
      versionCount?: number;
      activeOverride?: boolean;
      indentPx?: number;
    }
  ) => {
    const active =
      options?.activeOverride ?? (selection.type === 'page' && selection.id === pg.id);
    const versionCount = options?.versionCount ?? 1;
    const menuPathTag = options?.menuPathTag?.trim();
    const handleHoverPrefetch = () => {
      if (!projectId) return;
      const ep = endpointById.get(pg.endpointId ?? '');
      const isDesktopEp = ep ? ep.kind === 'web' || ep.kind === 'desktop' || ep.kind === 'admin' : false;
      const rev = `r2-${pg.confirmedVersion ?? 0}-${pg.updatedAt ?? ''}`;
      prefetchPageRender(
        reviewRenderHref(projectId, pg.id, {
          entryFile: pg.entryFile,
          mobileViewport: !isDesktopEp,
          rev: rev !== 'r2-0-' ? rev : undefined,
        })
      );
    };
    return (
      <div key={pg.id} className="flex items-center">
      <button
        type="button"
        data-review-active={active ? 'true' : undefined}
        onMouseEnter={handleHoverPrefetch}
        onClick={() => handleSelect({ type: 'page', id: pg.id })}
        onContextMenu={e => openStatus(e, 'page', pg)}
        style={options?.indentPx ? { paddingLeft: `${options.indentPx}px` } : undefined}
        title={pg.title}
        className={`group relative flex w-full flex-col gap-0.5 px-2.5 py-1.5 text-left transition ${
          active
            ? 'bg-[#465969] text-white shadow-[inset_3px_0_0_#ffda45]'
            : 'text-[#cbd5e1] hover:bg-[#2d3b47] hover:text-white'
        }`}
      >
        <div className="flex w-full items-center justify-between gap-1.5">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-normal">
            <FileCode2 className="h-3 w-3 shrink-0 text-[#7f95a8] group-hover:text-[#cbd5e1]" />
            <span className="truncate">{pg.title}</span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {versionCount > 1 && (
              <span
                title={`共 ${versionCount} 个需求迭代版本，默认打开最新版`}
                className="rounded border border-[#f5aa5c]/30 bg-[#f5aa5c]/15 px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-[#f5aa5c]"
              >
                {versionCount}版
              </span>
            )}
            {!hideStatus && viewMode !== 'pages' && (
              <ReviewStatusBadge status={pg.status} kind="page" theme="dark" compact />
            )}
          </div>
        </div>
        {menuPathTag && (
          <div className="truncate pl-[18px] text-[10px] text-[#7f95a8]">{menuPathTag}</div>
        )}
        {options?.subtitle && (
          <div className="truncate pl-[18px] text-[10px] text-[#8aa0b3]">{options.subtitle}</div>
        )}
      </button>
      {viewMode !== 'pages' && statusAction(pg.title, e => openStatus(e, 'page', pg))}
      </div>
    );
  };

  const renderMenuTreeNode = (node: PageMenuTreeNode, depth = 0) => {
    const isCollapsed = Boolean(collapsedFolders[node.key]);
    const folderIndent = 10 + depth * 12;
    const itemIndent = 24 + depth * 12;
    return (
      <div key={node.key}>
        <button
          type="button"
          onClick={() => toggleFolder(node.key)}
          style={{ paddingLeft: `${folderIndent}px` }}
          className="flex w-full items-center justify-between gap-1.5 pr-2.5 py-1.5 text-left text-[11px] font-medium text-[#a9bccd] transition hover:bg-[#2a3642] hover:text-white"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <ChevronRight data-open={!isCollapsed} className="ui-chevron h-3 w-3 shrink-0 text-[#7f95a8]" />
            {isCollapsed ? (
              <Folder className="h-3 w-3 shrink-0 text-[#d4a359]" />
            ) : (
              <FolderOpen className="h-3 w-3 shrink-0 text-[#f5aa5c]" />
            )}
            <span className="truncate">{node.name}</span>
          </span>
          <span className="shrink-0 font-mono text-[9.5px] text-[#7f95a8]">{node.totalCount}</span>
        </button>

        <Collapse open={!isCollapsed} lazy>
          <div className="border-l border-white/[0.06] ml-3">
            {node.children.map(child => renderMenuTreeNode(child, depth + 1))}
            {node.items.map(item => {
              const isRowActive =
                selection.type === 'page' &&
                (selection.id === item.latest.id ||
                  item.allInstances.some(inst => inst.id === selection.id));
              const entryCount = item.latest.entries?.length ?? 0;
              const sub = entryCount > 1 ? `共 ${entryCount} 个子视图` : undefined;
              return renderPageRow(item.latest, {
                subtitle: sub,
                versionCount: item.versionCount,
                activeOverride: isRowActive,
                indentPx: itemIndent,
              });
            })}
          </div>
        </Collapse>
      </div>
    );
  };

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
    <div className="bg-[#131b23] py-1.5">
      {epGroups.map((eg, egIdx) => {
        const epId = eg.pages[0]?.endpointId ?? null;
        const epMeta = epId ? endpoints.find(e => e.id === epId) : undefined;
        const isDesktopEp = epMeta?.kind === 'desktop';
        const EpIcon = isDesktopEp ? Monitor : Smartphone;
        const epIconCls = isDesktopEp
          ? 'text-sky-400'
          : epMeta?.kind === 'miniprogram'
            ? 'text-emerald-400'
            : 'text-amber-400';
        const epFlows = requirementFlows.filter(
          f => f.requirementId === r.id && (epId ? f.endpointId === epId : !f.endpointId)
        );
        const flowPageIds = new Set<string>();
        const collectFlowPageIds = (nodes: ReviewRequirementFlow['nodes']) => {
          for (const n of nodes) {
            if (n.pageId) flowPageIds.add(n.pageId);
            if (n.branches?.length) collectFlowPageIds(n.branches);
          }
        };
        for (const fl of epFlows) collectFlowPageIds(fl.nodes);
        const ungroupedPages = epFlows.length > 0 ? eg.pages.filter(pg => !flowPageIds.has(pg.id)) : eg.pages;

        return (
          <div
            key={eg.label}
            className={egIdx > 0 ? 'mt-2 border-t border-white/[0.08] pt-2' : ''}
          >
            <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-0.5">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold tracking-wide text-[#cbd8e6]">
                <EpIcon className={`h-3.5 w-3.5 shrink-0 ${epIconCls}`} />
                <span className="truncate">{eg.label}</span>
              </span>
              <span className="shrink-0 font-mono text-[10px] text-[#6d8398]">
                {epFlows.length > 0 ? `${epFlows.length} 流程 · ${eg.pages.length} 页` : `${eg.pages.length} 页`}
              </span>
            </div>
            <div className="ml-3 border-l border-white/[0.08] pl-1 pr-1.5">
              {epFlows.map((fl, fIdx) => {
                const firstPageNode =
                  fl.nodes.find(n => Boolean(n.pageId)) ??
                  fl.nodes.flatMap(n => n.branches).find(b => Boolean(b.pageId));
                const firstPageId = firstPageNode?.pageId ?? null;
                const totalScreens = fl.nodes.reduce(
                  (acc, n) => acc + (n.pageId ? 1 : 0) + n.branches.filter(b => Boolean(b.pageId)).length,
                  0
                );
                const isSelectedFlow =
                  selection.type === 'page' &&
                  (selection.flowId
                    ? selection.flowId === fl.id
                    : fl.nodes.some(
                        n => n.pageId === selection.id || n.branches.some(b => b.pageId === selection.id)
                      ));

                // Split optional "分组 · 流程名" prefix into clean domain group header + short display title
                const splitTitle = (raw: string) => {
                  const parts = raw.split(/\s*[·・]\s*/);
                  if (parts.length >= 2 && parts[0].length <= 6) {
                    return { group: parts[0], label: parts.slice(1).join(' · ') };
                  }
                  return { group: '', label: raw };
                };
                const { group: curGroup, label: displayTitle } = splitTitle(fl.title);
                const prevGroup = fIdx > 0 ? splitTitle(epFlows[fIdx - 1].title).group : '';
                const showGroupHeader = Boolean(curGroup) && curGroup !== prevGroup;

                return (
                  <div key={fl.id}>
                    {showGroupHeader && (
                      <div className={`flex items-center gap-1.5 px-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[#6d879e] ${fIdx > 0 ? 'mt-2 pt-1.5 border-t border-white/[0.06]' : 'mt-0.5'}`}>
                        <span>{curGroup}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={!firstPageId}
                      data-review-active={isSelectedFlow ? 'true' : undefined}
                      onClick={() => {
                        if (firstPageId) {
                          handleSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                        }
                      }}
                      onMouseEnter={() => {
                        if (!projectId || !firstPageId) return;
                        const pg = pageById.get(firstPageId);
                        const rev = pg ? `r2-${pg.confirmedVersion ?? 0}-${pg.updatedAt ?? ''}` : undefined;
                        prefetchPageRender(
                          reviewRenderHref(projectId, firstPageId, {
                            entryFile: firstPageNode?.page?.entryFile || pg?.entryFile,
                            mobileViewport: !isDesktopEp,
                            rev: rev && rev !== 'r2-0-' ? rev : undefined,
                          })
                        );
                      }}
                      onContextMenu={e => openStatus(e, 'flow', fl)}
                      title={canChangeStatus ? `${fl.description || fl.title}（右键修改流程状态）` : (fl.description || fl.title)}
                      className={`group/row flex w-full items-start gap-1.5 rounded-r-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                        isSelectedFlow
                          ? 'bg-[#2f3f4e] text-white shadow-[inset_2px_0_0_#f5aa5c]'
                          : 'text-[#cfdbe6] hover:bg-white/[0.04] hover:text-white'
                      }`}
                    >
                      <GitBranch
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                          isSelectedFlow ? 'text-[#f5aa5c]' : 'text-[#7c92a6] group-hover/row:text-[#cfdbe6]'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        {/* Row 1: Full-width clean flow name (no status badge stealing horizontal space!) */}
                        <div className="truncate font-medium leading-snug text-[12.5px]">
                          {displayTitle}
                        </div>
                        {/* Row 2: Compact code + screen count on left, status badge right-aligned */}
                        <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] text-[#7f95a8]">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {fl.flowVersionCode && (
                              <span className="shrink-0 rounded bg-white/[0.06] px-1 font-mono text-[9.5px] font-semibold text-[#f5aa5c]">
                                {fl.flowVersionCode}
                              </span>
                            )}
                            <span className="truncate">{totalScreens} 屏</span>
                          </div>
                          {!hideStatus && (
                            <span className="shrink-0">
                              <ReviewStatusBadge
                                status={fl.reviewStatus || 'ready'}
                                kind="page"
                                theme="dark"
                                compact
                                subtle
                                interactive={canChangeStatus}
                                onClick={e => openStatus(e, 'flow', fl)}
                              />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
              {ungroupedPages.map(pg =>
                renderPageRow(pg, {
                  menuPathTag: pg.menuPath?.trim()
                    ? pg.menuPath
                        .split('/')
                        .map(s => s.trim())
                        .filter(Boolean)
                        .join(' / ')
                    : undefined,
                })
              )}
            </div>
          </div>
        );
      })}
      {reqRefs.length > 0 && (
        <div className="py-1 px-2">
          <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-medium text-slate-400">
            <span>仅串联 · 无需开发</span>
            <span className="font-mono text-[9.5px] opacity-75">{reqRefs.length}</span>
          </div>
          <div className="mt-1 space-y-1">
            {reqRefs.map(({ ref, page: refPage }) => {
              const isSelected = selection.type === 'page' && selection.id === refPage.id;
              return (
                <button
                  key={ref.id}
                  type="button"
                  onClick={() => handleSelect({ type: 'page', id: refPage.id })}
                  title={ref.note ? `仅串联入口：${ref.note}` : '存量引用页面（无需开发，仅串联路径）'}
                  className={`flex w-full items-center gap-1.5 rounded border border-dashed px-2 py-1 text-left text-[11px] transition cursor-pointer ${
                    isSelected
                      ? 'border-review-400 bg-review-500/20 text-white'
                      : 'border-white/15 bg-white/[0.03] text-slate-300/80 hover:border-white/30 hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {refPage.code}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{refPage.title}</span>
                  <span className="shrink-0 rounded bg-white/10 px-1 py-0.5 text-[9px] text-slate-400">
                    引用
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {epGroups.length === 0 && reqRefs.length === 0 && (
        <div className="px-3 py-2 text-[11px] text-[#8fa3b4]">暂无关联页面</div>
      )}
    </div>
  );

  const renderRequirementBlock = (
    r: ReviewRequirement,
    showVersionTags = false,
    collapsible = true
  ) => {
    const reqPages = pagesByReqId.get(r.id) ?? [];
    const reqRefs = refsByReqId.get(r.id) ?? [];
    const active = selection.type === 'requirement' && selection.id === r.id;
    const epGroups = groupPagesByEndpoint(reqPages);
    const vCodes = showVersionTags ? versionCodesByReqId.get(r.id) ?? [] : [];
    const hasBody = epGroups.length > 0 || reqRefs.length > 0;
    // While searching, show every match opened up (same as the version tree).
    const isExpanded = !collapsible || Boolean(q) || expandedReqId === r.id;
    const folded = !collapsible && !q && foldedReqIds.has(r.id);
    const isBodyOpen = collapsible ? isExpanded : !folded;
    const containsSelection =
      selection.type === 'page' &&
      (reqPages.some(pg => pg.id === selection.id) || reqRefs.some(x => x.page.id === selection.id));
    const pageCount = reqPages.length + reqRefs.length;
    const reqFlows = requirementFlows.filter(f => f.requirementId === r.id);
    const flowCoveredPageIds = new Set<string>();
    const collectCovered = (nodes: ReviewRequirementFlow['nodes']) => {
      for (const n of nodes) {
        if (n.pageId) flowCoveredPageIds.add(n.pageId);
        if (n.branches?.length) collectCovered(n.branches);
      }
    };
    for (const fl of reqFlows) collectCovered(fl.nodes);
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
        ? 'text-rose-300'
        : priorityKey === 'p1'
          ? 'text-amber-300/90'
          : 'text-[#8fa3b4]';
    const isHighlighted = active || containsSelection || isExpanded;

    const headerBody = (
      <div className="flex w-full min-w-0 flex-col gap-1.5">
        {/* Row 1: Requirement code tag + subtle priority/version + low-noise status */}
        <div className="flex items-center justify-between gap-2 leading-none">
          <div className="flex min-w-0 items-center gap-1.5">
            {r.pinned && (
              <span
                title="已置顶需求"
                className="shrink-0 rounded-sm bg-amber-400/20 px-1 text-[9px] font-bold leading-[15px] text-[#ffda45] ring-1 ring-inset ring-amber-400/35"
              >
                顶
              </span>
            )}
            <span
              className={`inline-flex shrink-0 items-center rounded px-1.5 py-[1px] font-mono text-[10.5px] font-semibold leading-[15px] tracking-tight transition-colors ${
                isHighlighted
                  ? 'bg-[#f5aa5c]/24 text-[#ffd7a6] ring-1 ring-inset ring-[#f5aa5c]/55'
                  : 'bg-[#f5aa5c]/14 text-[#f8c182] ring-1 ring-inset ring-[#f5aa5c]/32'
              }`}
            >
              {r.code}
            </span>
            {!isGuest && priorityShort && (
              <span
                title={priorityLabel}
                className={`shrink-0 font-mono text-[10.5px] font-medium ${priorityTextCls}`}
              >
                {priorityShort}
              </span>
            )}
            {!isGuest && r.confirmedVersion > 0 && (
              <span
                title={`当前已定稿版本 v${r.confirmedVersion}`}
                className="shrink-0 font-mono text-[10.5px] text-[#7f95a8]"
              >
                v{r.confirmedVersion}
              </span>
            )}
          </div>
          {!hideStatus && (
            <span className="shrink-0">
              <ReviewStatusBadge status={r.status} kind="requirement" theme="dark" compact subtle />
            </span>
          )}
        </div>

        {/* Row 2: Full-width multi-line requirement title (never truncated) */}
        <div
          className={`whitespace-normal break-words text-[13px] leading-[1.42] ${
            isHighlighted ? 'font-semibold text-white' : 'font-medium text-[#eef3f8]'
          }`}
        >
          {r.title}
        </div>

        {/* Row 3: Subtle footer hint & page/flow count (unified 3-row layout for both version & requirements modes) */}
        <div className="flex items-center justify-between gap-2 text-[10px] leading-none text-[#768c9f]">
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
              isHighlighted ? 'text-[#a8bccf]' : 'text-[#768c9f]'
            }`}
          >
            {countSummaryLabel}
          </span>
        </div>
      </div>
    );

    if (!collapsible) {
      const flatFrameCls = active
        ? 'border-b border-white/[0.07] bg-[#1c2734] last:border-b-0'
        : containsSelection
          ? 'border-b border-white/[0.07] bg-[#17212c] last:border-b-0'
          : 'border-b border-white/[0.06] bg-transparent last:border-b-0 hover:bg-white/[0.025]';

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
                ? 'border-b border-white/[0.06] bg-[#1e2a36]'
                : active
                  ? 'bg-[#212f3d]'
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
                className="flex w-6 shrink-0 items-start justify-center pt-[11px] text-[#7c92a6] transition-colors hover:text-white"
              >
                <ChevronRight
                  className={`h-3.5 w-3.5 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${
                    folded ? '' : 'rotate-90 text-[#f5aa5c]'
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSelect({ type: 'requirement', id: r.id, tab: 'overview' })}
              onContextMenu={e => openStatus(e, 'requirement', r)}
              title={headerTitle}
              className={`flex min-w-0 flex-1 items-start ${hasBody ? 'pl-0 pr-3' : 'px-3'} py-2 text-left transition ${
                active
                  ? 'bg-[#2f3f4e] text-white'
                  : 'text-[#eef3f8] hover:bg-white/[0.03]'
              }`}
            >
              {headerBody}
            </button>
            {statusAction(r.title, e => openStatus(e, 'requirement', r))}
          </div>
          {hasBody && !folded && (
            <div id={bodyId} className="bg-[#121921] py-1">
              {renderRequirementBody(r, epGroups, reqRefs)}
            </div>
          )}
        </div>
      );
    }

    const groupFrameCls = active || isExpanded || containsSelection
      ? 'mx-2.5 my-2 rounded-xl border border-white/[0.16] bg-[#131b23] shadow-[0_6px_18px_rgba(0,0,0,0.32)]'
      : 'mx-2.5 my-1.5 rounded-xl border border-white/[0.06] bg-[#19232e] hover:border-white/[0.13] hover:bg-[#1f2b38]';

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
              ? 'border-b border-white/[0.08] bg-[#22303e]'
              : active
                ? 'bg-[#22303e]'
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
            className="flex w-6 shrink-0 items-start justify-center pt-[11px] text-[#7c92a6] transition-colors hover:text-white"
          >
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${
                isExpanded ? 'rotate-90 text-[#f5aa5c]' : ''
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
            className={`flex min-w-0 flex-1 items-start py-2.5 pr-2.5 text-left outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--review-brand)] ${
              isHighlighted ? 'text-white' : 'text-[#eef3f8]'
            }`}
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

  const hasActiveFilter =
    filters.version !== 'all' ||
    filters.status !== 'all' ||
    filters.priority !== 'all' ||
    filters.endpointId !== 'all' ||
    filters.search.trim() !== '';

  return (
    <div className="flex h-full w-full flex-col bg-[#11171e] text-[#e2e8ee] select-none">
      {/* Sticky Filter Bar */}
      <div className="shrink-0 space-y-2 border-b border-white/[0.08] bg-[#161e27] p-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fa3b4]" />
          <input
            type="text"
            value={filters.search}
            onChange={e => onFiltersChange({ search: e.target.value })}
            placeholder={viewMode === 'pages' ? '搜索流程、页面编号或名称' : '搜索版本、需求、流程或页面'}
            className="w-full rounded-lg border border-white/[0.12] bg-[#1e2834] py-1.5 pl-8 pr-7 text-[12px] text-white outline-none placeholder:text-[#7f95a8] focus:border-[#f5aa5c]"
          />
          {filters.search && (
            <button aria-label="清空搜索" title="清空搜索"
              type="button"
              onClick={() => onFiltersChange({ search: '' })}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {(!isGuest || (viewMode === 'version' && versions.length > 1) || hasActiveFilter) && (
          <div className="flex flex-wrap gap-1.5">
            {viewMode === 'version' && (!isGuest || versions.length > 1) && (
              <select
                aria-label="按上线版本筛选"
                value={filters.version}
                onChange={e => onFiltersChange({ version: e.target.value })}
                className="flex-1 rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
              >
                <option value="all">全部上线版本 ({versions.length})</option>
                {versions.map(v => (
                  <option key={v.id} value={v.id}>
                    {v.code} · {v.title}
                  </option>
                ))}
              </select>
            )}

            {!hideStatus && viewMode === 'requirements' && (
              <select
                aria-label="按状态筛选"
                value={filters.status}
                onChange={e => onFiltersChange({ status: e.target.value })}
                className="flex-1 rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
              >
                <option value="all">全部状态</option>
                {filterStatuses.map(st => (
                  <option key={st.key} value={st.key}>
                    {st.label}
                  </option>
                ))}
              </select>
            )}

            {!isGuest && viewMode === 'requirements' && (
              <select
                aria-label="按优先级筛选"
                value={filters.priority}
                onChange={e => onFiltersChange({ priority: e.target.value })}
                className="w-[82px] rounded border border-[#657480] bg-[#34424e] px-1.5 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
              >
                <option value="all">优先级</option>
                {(dictionaries?.priorities?.filter(p => p.enabled !== false) ?? [
                  { key: 'p0', label: 'P0' },
                  { key: 'p1', label: 'P1' },
                  { key: 'p2', label: 'P2' },
                ]).map(p => (
                  <option key={p.key} value={p.key.toLowerCase()}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}

            {viewMode === 'pages' && (
              <select
                aria-label="按产品端筛选"
                value={filters.endpointId}
                onChange={e => onFiltersChange({ endpointId: e.target.value })}
                className="flex-1 rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
              >
                <option value="all">全部产品端</option>
                {endpoints.map(ep => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() =>
                  onFiltersChange({
                    version: 'all',
                    status: 'all',
                    priority: 'all',
                    endpointId: 'all',
                    search: '',
                  })
                }
                title="重置筛选"
                className="rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#cbd5e1] hover:bg-[#475569]"
              >
                重置
              </button>
            )}
          </div>
        )}

        {canChangeStatus && (
          <div className="text-[10px] text-[#8fa3b4]"><span className="[@media(any-pointer:coarse)]:hidden">右键可修改版本、需求或页面状态</span><span className="hidden [@media(any-pointer:coarse)]:inline">点「改状态」选择新状态</span></div>
        )}
      </div>

      {/* Scrollable Tree Content */}
      <div ref={scrollContainerRef} data-review-scrollbars="dark" className="min-h-0 flex-1 overflow-y-auto">
        {viewMode === 'version' && (
          <div className="pb-6">
            {versionSections.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的上线版本</div>
            ) : (
              versionSections.map(({ version: v, reqs, progress }) => {
                if (!v) {
                  const isUnassignedExpanded = Boolean(q) || expandedVersionId === '__unassigned__';
                  return (
                    <div key="__unassigned__" className="mb-1.5 border-b border-white/15 pb-1 last:border-b-0">
                      <button
                        type="button"
                        aria-expanded={isUnassignedExpanded}
                        onClick={() => toggleVersion('__unassigned__')}
                        className="flex w-full items-center justify-between bg-[#1c282e] px-3 py-2 text-xs font-semibold text-[#94a3b8] transition hover:bg-[#223038] hover:text-white cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          <ChevronRight
                            data-open={isUnassignedExpanded}
                            className={`ui-chevron h-3.5 w-3.5 shrink-0 ${isUnassignedExpanded ? 'text-[#ffbe76]' : 'text-[#94a3b8]'}`}
                          />
                          <span>未分配版本的需求</span>
                        </span>
                        <span className="font-mono text-[11px]">{reqs.length}</span>
                      </button>
                      <Collapse open={isUnassignedExpanded} lazy>{() => (<div className="pt-0.5">{reqs.map(r => renderRequirementBlock(r, false, false))}</div>)}</Collapse>
                    </div>
                  );
                }
                const active = selection.type === 'version' && selection.versionId === v.id;
                const isExpanded = Boolean(q) || expandedVersionId === v.id;
                const doneWidthPct = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
                const inProgressWidthPct =
                  progress.total > 0 ? (progress.inProgress / progress.total) * 100 : 0;
                return (
                  <div
                    key={v.id}
                    className={`mx-2.5 my-2.5 overflow-hidden rounded-xl border transition-[border-color,box-shadow,background-color] ${
                      isExpanded
                        ? 'border-white/[0.18] bg-[#131b23] shadow-[0_10px_28px_rgba(0,0,0,0.4)]'
                        : active
                          ? 'border-white/[0.20] bg-[#1d2834] shadow-[0_4px_14px_rgba(0,0,0,0.28)]'
                          : 'border-white/[0.07] bg-[#19232e] hover:border-white/[0.14] hover:bg-[#1f2b38]'
                    }`}
                  >
                    {/* Level 1: Elevated Version Header (No heavy left stripe; clear contrast against deep sidebar canvas) */}
                    <button
                      type="button"
                      data-review-active={active ? 'true' : undefined}
                      aria-expanded={isExpanded}
                      onClick={() => {
                        const willExpand = !isExpanded;
                        toggleVersion(v.id);
                        if (willExpand) {
                          // Keep mobile drawer open when expanding so requirements inside can be picked.
                          onSelect({ type: 'version', versionId: v.id });
                        } else {
                          handleSelect({ type: 'version', versionId: v.id });
                        }
                      }}
                      onContextMenu={e => openStatus(e, 'version', v)}
                      title={
                        canChangeStatus
                          ? `${v.code} ${v.title}（点击展开或收起需求，可修改版本状态）`
                          : `${v.code} ${v.title}（点击展开/收起需求）`
                      }
                      className={`flex w-full flex-col gap-1.5 px-3 py-3 text-left transition cursor-pointer ${
                        isExpanded
                          ? 'border-b border-white/[0.10] bg-gradient-to-b from-[#2f3f52] to-[#263545] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                          : active
                            ? 'bg-[#263545] text-white'
                            : 'bg-transparent text-[#e2e8ee]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ChevronRight
                            data-open={isExpanded}
                            className={`ui-chevron h-3.5 w-3.5 shrink-0 ${isExpanded ? 'text-[#f5aa5c]' : 'text-[#8fa3b4]'}`}
                          />
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              isExpanded
                                ? 'bg-[#f5aa5c]/20 text-[#ffd7a6] ring-1 ring-inset ring-[#f5aa5c]/40'
                                : 'bg-white/[0.08] text-[#b7c7d6]'
                            }`}
                          >
                            版本
                          </span>
                          <span className="font-mono text-[14px] font-extrabold tracking-tight text-white">
                            {v.code}
                          </span>
                        </span>
                        {!hideStatus && (
                          <span className="ml-auto shrink-0">
                            <ReviewStatusBadge status={v.status} kind="version" theme="dark" compact />
                          </span>
                        )}
                      </div>
                      <div className="truncate pl-5 text-[12px] font-medium text-[#cbd5e1]">{v.title}</div>
                      <div className="flex items-center justify-between pl-5 text-[10px] text-[#7f95a8]">
                        <span>{reqs.length} 个需求 · {isExpanded ? '点击收起' : '点击展开'}</span>
                        {v.plannedDate && <span>计划 {v.plannedDate}</span>}
                      </div>
                      {!hideStatus && progress.total > 0 && (
                        <div
                          data-testid="review-version-progress"
                          className="mt-1 space-y-1 pl-5"
                          title={`已完成 ${progress.done} / 开发中 ${progress.inProgress} / 可开发 ${progress.ready} / 共 ${progress.total} 项需求`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] leading-none">
                            <span className="font-mono text-[#a3e0b5]">
                              已完成 {progress.done}/{progress.total} · {progress.donePct}%
                            </span>
                            {progress.inProgress > 0 && (
                              <span className="shrink-0 font-mono text-sky-300">
                                开发中 {progress.inProgress}
                              </span>
                            )}
                          </div>
                          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                            {doneWidthPct > 0 && (
                              <div
                                style={{ width: `${doneWidthPct}%` }}
                                className="h-full bg-emerald-400 ui-meter"
                              />
                            )}
                            {inProgressWidthPct > 0 && (
                              <div
                                style={{ width: `${inProgressWidthPct}%` }}
                                className="h-full bg-sky-400 ui-meter"
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </button>
                    {statusAction(v.title, e => openStatus(e, 'version', v))}
                    <Collapse open={isExpanded} lazy>{() => (<div className="bg-[#131b23]">
                        {reqs.length === 0 ? (
                          <div className="px-3 py-2.5 text-[11px] text-[#8fa3b4]">暂未绑定需求</div>
                        ) : (
                          reqs.map(r => renderRequirementBlock(r, false, false))
                        )}
                      </div>)}</Collapse>
                  </div>
                );
              })
            )}
          </div>
        )}

        {viewMode === 'requirements' && (
          <div className="pb-6">
            {filteredRequirements.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的需求</div>
            ) : (
              <>
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-[#26313b]/95 px-3 py-1.5 text-[11px] backdrop-blur-sm">
                  <span
                    className="min-w-0 truncate font-mono text-[10.5px] text-[#8fa3b4]"
                    title={q ? '搜索时匹配的需求自动展开' : `共 ${filteredRequirements.length} 个需求，点击展开单个需求`}
                  >
                    {q ? `${filteredRequirements.length} 个匹配` : `共 ${filteredRequirements.length} 个需求`}
                  </span>
                  {!q && hasExpandedReqInView && (
                    <button
                      type="button"
                      onClick={() => setExpandedReqId(null)}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#f5aa5c] outline-none transition hover:bg-white/10 hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--review-brand)]"
                    >
                      <ChevronsDownUp className="h-3 w-3" />
                      收起
                    </button>
                  )}
                </div>
                {filteredRequirements.map(r => renderRequirementBlock(r, !isGuest, true))}
              </>
            )}
          </div>
        )}

        {viewMode === 'pages' && (
          <div className="pb-6">
            {pageDirectory.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">暂无匹配的页面</div>
            ) : (
              pageDirectory.map(group => {
                const epFlows = requirementFlows.filter(f => f.endpointId === group.endpointId);
                // Deduplicate by projectFlowId: always pick the highest flowVersionNum (falling back to updatedAt)
                const latestByKey = new Map<string, ReviewRequirementFlow>();
                for (const fl of epFlows) {
                  const key = fl.projectFlowId || `${fl.endpointId || ''}:${fl.title}`;
                  const prev = latestByKey.get(key);
                  const flVer = fl.flowVersionNum ?? 0;
                  const prevVer = prev?.flowVersionNum ?? 0;
                  if (
                    !prev ||
                    flVer > prevVer ||
                    (flVer === prevVer && (fl.updatedAt || fl.createdAt || '') >= (prev.updatedAt || prev.createdAt || ''))
                  ) {
                    latestByKey.set(key, fl);
                  }
                }
                const uniqueFlows = Array.from(latestByKey.values())
                  .filter(fl => {
                    if (!q) return true;
                    const matchFlow =
                      fl.title.toLowerCase().includes(q) ||
                      (fl.projectFlowTitle || '').toLowerCase().includes(q) ||
                      (fl.projectFlowCode || '').toLowerCase().includes(q) ||
                      (fl.flowVersionCode || '').toLowerCase().includes(q) ||
                      (fl.description || '').toLowerCase().includes(q);
                    if (matchFlow) return true;
                    return fl.nodes.some(
                      n =>
                        (n.page?.code ?? '').toLowerCase().includes(q) ||
                        (n.page?.title ?? n.nodeLabel ?? '').toLowerCase().includes(q) ||
                        n.branches.some(
                          b =>
                            !b.targetFlowId &&
                            ((b.page?.code ?? '').toLowerCase().includes(q) ||
                              (b.page?.title ?? b.nodeLabel ?? '').toLowerCase().includes(q))
                        )
                    );
                  })
                  .sort(
                    (a, b) =>
                      (a.projectFlowCode || '').localeCompare(b.projectFlowCode || '', undefined, { numeric: true }) ||
                      (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
                  );

                return (
                  <div key={group.endpointId} className="border-b border-white/10 pb-1.5">
                    <div className="flex items-center justify-between bg-[#1c282e] px-3 py-2 text-[11.5px] font-semibold text-[#cbd5e1]">
                      <span className="flex items-center gap-1.5 truncate">
                        <Layers className="h-3.5 w-3.5 text-[#f5aa5c]" />
                        {group.label}
                      </span>
                      <span className="font-mono text-[10px] text-[#8fa3b4]">
                        {uniqueFlows.length > 0 ? `${uniqueFlows.length} 条主流程` : `${group.items.length} 页`}
                      </span>
                    </div>
                    <div className="pt-0.5">
                      {uniqueFlows.length > 0
                        ? uniqueFlows.map((fl, fIdx) => {
                            const firstPageId = fl.nodes[0]?.pageId;
                            const totalScreens = fl.nodes.reduce((acc, n) => acc + 1 + n.branches.length, 0);
                            const isSelectedFlow =
                              selection.type === 'page' &&
                              (selection.flowId
                                ? selection.flowId === fl.id
                                : fl.nodes.some(
                                    n => n.pageId === selection.id || n.branches.some(b => b.pageId === selection.id)
                                  ));
                            return (
                              <button
                                key={fl.id}
                                type="button"
                                disabled={!firstPageId}
                                data-review-active={isSelectedFlow ? 'true' : undefined}
                                onClick={() => {
                                  if (firstPageId) {
                                    handleSelect({ type: 'page', id: firstPageId, flowId: fl.id });
                                  }
                                }}
                                title={fl.description || fl.title}
                                className={`group/row flex w-full items-start gap-2 px-3 py-2 text-left text-[12px] transition-colors ${
                                  isSelectedFlow
                                    ? 'bg-[#2f3f4e] text-white shadow-[inset_2px_0_0_#f5aa5c]'
                                    : 'text-[#cfdbe6] hover:bg-white/[0.04] hover:text-white'
                                }`}
                              >
                                <GitBranch
                                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                    isSelectedFlow ? 'text-[#f5aa5c]' : 'text-[#7c92a6] group-hover/row:text-[#cfdbe6]'
                                  }`}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="truncate font-medium">{fl.projectFlowTitle || fl.title}</span>
                                    {(fl.flowVersionCount ?? 1) > 1 && (
                                      <span
                                        title={`共 ${fl.flowVersionCount} 个流程版本，当前为最新 ${fl.flowVersionCode || `v${fl.flowVersionNum}`}`}
                                        className="shrink-0 rounded border border-[#f5aa5c]/30 bg-[#f5aa5c]/15 px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-[#f5aa5c]"
                                      >
                                        v{fl.flowVersionNum ?? 1}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[10px] text-[#7f95a8]">
                                    {fl.projectFlowCode ? `${fl.projectFlowCode} · ` : ''}{totalScreens} 屏 · {fl.requirementCode}
                                  </div>
                                </div>
                              </button>
                            );
                          })
                        : group.tree.map(node => renderMenuTreeNode(node, 0))}
                    </div>
                  </div>
                );
              })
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
