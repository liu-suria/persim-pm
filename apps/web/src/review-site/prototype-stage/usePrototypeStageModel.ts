import type { RequirementFlowView } from '@persim/shared';
import { prototypePinScope } from '../annotation-utils';
import { reviewStatusMenuOpener } from '../status-menu-event';
import { reviewRenderHref } from '../../lib/review-links';
import type { SavedPageSpec } from '../../components/PageSpecEditorDrawer';
import { resolvePageEntryCodes, type PageFlowRule, type PageNotificationRule } from '@persim/shared';
import { isCurrentPrototypeMessage } from '../../components/IsolatedPrototypeFrame';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { normalizePageEntries } from '../page-entry-alignment';
import { parseSpecSections } from '../../lib/page-spec-sections';
import type { StoryboardItem } from '../MobileStoryboardView';
import { useReviewStatusConfig } from '../statusConfig';
import { endpointFormFactor } from '@persim/shared';
import type { PendingPin, RelatedPageVersion, ReviewAnnotation, ReviewEndpoint, ReviewPage, ReviewPageLink, ReviewRequirement, ReviewRequirementPageRef, StatusContextMenuState } from '../types';
import { detectHeroVariants, STYLE_PICK_CATEGORY } from '../hero-variants/heroVariants';
import { useInnerPhoneShell } from './useInnerPhoneShell';
import { useFlowStageState } from './useFlowStageState';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';

/**
 * Module-level handoff flag that survives `<PrototypeStage key={activePage.id}>` remounts
 * when drilling down from FlowStoryboardCanvas into a different screen's single view
 * or stepping Prev/Next inside single-screen mode.
 */
let modulePendingSinglePageId: string | null = null;

export interface PrototypeStageProps {
  projectId: string;
  page: ReviewPage;
  queryParams?: string;
  isInternalPreview: boolean;
  requirement: ReviewRequirement | null;
  endpoint: ReviewEndpoint | null;
  siblingPages: ReviewPage[];
  allPages?: ReviewPage[];
  requirementPageRefs?: ReviewRequirementPageRef[];
  pageLinks?: ReviewPageLink[];
  flowRules?: PageFlowRule[];
  requirementFlows?: RequirementFlowView[];
  preferredFlowId?: string;
  pageNotifications?: PageNotificationRule[];
  onPageNotificationsChanged?: (pageId: string, next: PageNotificationRule[]) => void;
  viewMode?: 'requirements' | 'pages' | 'version' | 'home';
  onOpenSpecialSpecs?: () => void;
  canEditSpec?: boolean;
  onSpecSaved?: (result: SavedPageSpec) => void;
  annotations: ReviewAnnotation[];
  allAnnotations?: ReviewAnnotation[];
  pinMode: boolean;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  canChangeStatus: boolean;
  readOnly?: boolean;
  canAnnotate?: boolean;
  hideStatus?: boolean;
  relatedPageVersions?: RelatedPageVersion[];
  onSelectPageVersion?: (pageId: string) => void;
  onTogglePinMode: (next: boolean) => void;
  onCapturePin: (pin: PendingPin) => void;
  onSelectPage: (pageId: string) => void;
  onSelectFlow?: (flow: RequirementFlowView, targetPageId?: string) => void;
  onOpenRequirementPrd: (requirementId: string) => void;
  onDownloadPrd: (requirement: ReviewRequirement) => void;
  onOpenAnnotations: () => void;
  onOpenStatusMenu: (menu: StatusContextMenuState) => void;
  onCopySuccess: (message: string) => void;
  /** Who is reviewing (used when recording a hero-variant preference). */
  reviewerName?: string;
  reviewerRole?: string;
}

export function usePrototypeStageModel(props: PrototypeStageProps) {
  const {
  projectId,
  page,
  queryParams = '',
  isInternalPreview,
  requirement,
  endpoint,
  siblingPages,
  allPages = [],
  requirementPageRefs = [],
  pageLinks = [],
  flowRules = [],
  requirementFlows = [],
  preferredFlowId,
  pageNotifications,
  onPageNotificationsChanged,
  viewMode = 'requirements',
  canEditSpec = false,
  onSpecSaved,
  annotations,
  allAnnotations,
  pinMode,
  canViewPrd,
  canDownloadPrd,
  canChangeStatus,
  readOnly = false,
  canAnnotate,
  hideStatus = false,
  relatedPageVersions,
  onSelectPageVersion,
  onTogglePinMode,
  onCapturePin,
  onSelectPage,
  onOpenRequirementPrd,
  onDownloadPrd,
  onOpenAnnotations,
  onOpenStatusMenu,
  onCopySuccess,
  reviewerName = '项目成员',
  reviewerRole = 'reviewer',
  } = props;
  const { dictionaries } = useReviewStatusConfig();
  const pageEntries = useMemo(
    () =>
      resolvePageEntryCodes(page.code, normalizePageEntries(page.entries, page.title)).map(e => ({
        code: e.resolvedCode,
        title: e.title,
        file: e.file,
      })),
    [page.code, page.entries, page.title]
  );

  // Unified endpoint-driven framed shell: support mobile/miniprogram/h5 plus custom viewport/deviceFrame endpoints
  const isMobileScreenPage = useMemo(
    () =>
      pageEntries.length >= 1 &&
      pageEntries.every(e => /(?:^|\/)screen-\d+\.html?$/i.test(e.file)),
    [pageEntries]
  );
  const hasCustomFramedViewport =
    endpoint?.deviceFrame === 'phone' ||
    endpoint?.deviceFrame === 'tablet' ||
    ((endpoint?.viewportWidth ?? 0) > 0 && endpointFormFactor(endpoint?.kind) !== 'desktop');
  const isMobile =
    isMobileScreenPage ||
    hasCustomFramedViewport ||
    (endpoint ? endpointFormFactor(endpoint.kind) === 'phone' : false);

  const rawInnerW =
    endpoint?.viewportWidth && endpoint.viewportWidth > 0 ? endpoint.viewportWidth : 391;
  const rawInnerH =
    endpoint?.viewportHeight && endpoint.viewportHeight > 0 ? endpoint.viewportHeight : 850;
  const frameMode = endpoint?.deviceFrame ?? 'auto';
  const bezelPx = frameMode === 'none' ? 0 : frameMode === 'tablet' ? 6 : 8;
  const rawOuterW = rawInnerW + bezelPx * 2;
  const rawOuterH = rawInnerH + bezelPx * 2;

  // Detect legacy HTML mobile pages that already embed their own inner phone frame(s)
  const [iframeHasInnerPhoneShell, setIframeHasInnerPhoneShell] = useState(false);
  const [innerPhoneShellCount, setInnerPhoneShellCount] = useState(0);

  const [versionModalOpen, setVersionModalOpen] = useState(false);

  // v2.7.13: draft hero visuals (style-a/b/c sub-screens) can be compared side by side.
  // ?compare=hero opens the comparison directly, so it can be shared as a link.
  const heroVariants = useMemo(() => detectHeroVariants(pageEntries), [pageEntries]);
  const [heroCompareOpen, setHeroCompareOpenState] = useState(
    () => new URLSearchParams(window.location.search).get('compare') === 'hero'
  );
  const setHeroCompareOpen = useCallback((open: boolean) => {
    setHeroCompareOpenState(open);
    try {
      const url = new URL(window.location.href);
      if (open) url.searchParams.set('compare', 'hero');
      else url.searchParams.delete('compare');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // ignore URL update errors
    }
  }, []);

  const breadcrumbSegments = useMemo(() => {
    const raw = (page.menuPath ?? '')
      .split('/')
      .map(s => s.trim())
      .filter(Boolean);
    if (raw.length === 0) return [];
    const titleTrimmed = (page.title ?? '').trim();
    if (titleTrimmed && raw[raw.length - 1] !== titleTrimmed) {
      return [...raw, titleTrimmed];
    }
    return raw;
  }, [page.menuPath, page.title]);

  const entryFromUrl = useCallback(() => {
    const qp = new URLSearchParams(queryParams.replace(/^\?/, ''));
    const qpFile = qp.get('entry')?.toLowerCase();
    if (qpFile) {
      const matched = pageEntries.find(
        e => e.file.toLowerCase() === qpFile || e.code.toLowerCase() === qpFile
      );
      if (matched) return matched;
    }

    const params = new URLSearchParams(location.search);
    const resource = params.get('page')?.toLowerCase();
    const req = params.get('req')?.toLowerCase();
    if (resource && resource !== page.id.toLowerCase() && resource !== page.code.toLowerCase()) {
      return undefined;
    }
    if (
      req &&
      requirement &&
      req !== requirement.id.toLowerCase() &&
      req !== requirement.code.toLowerCase()
    ) {
      return undefined;
    }
    const file = params.get('entry')?.toLowerCase();
    return pageEntries.find(
      e => e.file.toLowerCase() === file || e.code.toLowerCase() === file
    );
  }, [queryParams, page.id, page.code, requirement?.id, requirement?.code, pageEntries]);

  const [activeEntryFile, setActiveEntryFile] = useState<string>(
    () => entryFromUrl()?.file ?? pageEntries[0]?.file ?? ''
  );
  const {
    matchingRequirementFlows,
    activeFlowId,
    setActiveFlowId,
    activeRequirementFlow,
    flowRoleFilter,
    setFlowRoleFilter,
    flowViewLatest,
    setFlowViewLatest,
    activeFlowCounts,
    flowLinearScreens,
    activeFlowScreenIdx,
    prevFlowScreen,
    nextFlowScreen,
    storyboardZoom,
    setStoryboardZoom,
    registerScrollToStep,
    scrollToFlowStep,
    flowGraphLinks,
    flowStepNavItems,
  } = useFlowStageState({ page, requirement, endpoint, requirementFlows, preferredFlowId, viewMode });

  // P1.6: Hover-highlight pin between right spec panel and phone screen
  const [highlightedAnnotationId, setHighlightedAnnotationId] = useState<string | null>(null);

  const displayScope = JSON.stringify([projectId,requirement?.id,page.endpointId ?? endpoint?.id]);
  const [displayChoice,setDisplayChoice] = useState<{scope:string;mode:'single'|'storyboard'} | null>(() =>
    modulePendingSinglePageId === page.id ? { scope: displayScope, mode: 'single' } : null
  );
  const mobileDisplay = displayChoice?.scope === displayScope ? displayChoice.mode : matchingRequirementFlows.length ? 'storyboard' : 'single';
  const setMobileDisplay = useCallback((mode:'single'|'storyboard') => setDisplayChoice({scope:displayScope,mode}),[displayScope]);

  useEffect(() => {
    if (preferredFlowId && matchingRequirementFlows.length > 0) {
      modulePendingSinglePageId = null;
      setMobileDisplay('storyboard');
    }
  }, [preferredFlowId, matchingRequirementFlows.length, setMobileDisplay]);

  const storyboardItems = useMemo<StoryboardItem[]>(() => {
    if (!isMobile) return [];
    const baseList = siblingPages.length > 0 ? siblingPages : [page];
    const items: StoryboardItem[] = baseList
      .filter(p => !p.endpointId || p.endpointId === (page.endpointId ?? endpoint?.id))
      .map(p => ({
        page: p,
        effectiveRole: p.changeRole ?? 'new',
        note: p.changeNote || undefined,
        isContextRef: false,
      }));
    if (requirement) {
      const seenIds = new Set(items.map(i => i.page.id));
      const pagesById = new Map((allPages.length > 0 ? allPages : baseList).map(p => [p.id, p]));
      const refs = requirementPageRefs.filter(r => r.requirementId === requirement.id);
      for (const r of refs) {
        if (seenIds.has(r.pageId)) continue;
        const target = pagesById.get(r.pageId);
        if (!target || (target.endpointId && target.endpointId !== (page.endpointId ?? endpoint?.id))) continue;
        seenIds.add(target.id);
        items.push({
          page: target,
          effectiveRole: 'context',
          note: r.note || undefined,
          isContextRef: true,
        });
      }
    }
    return items;
  }, [isMobile, siblingPages, page, endpoint, requirement, allPages, requirementPageRefs]);

  const [copied, flashCopied] = useFlash(false);
  const [allMenuOpen, setAllMenuOpen] = useState(false);
  const frameContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollArea = useRef<HTMLDivElement | null>(null);
  const mobileZoomMode = 'fit' as const;
  const [mobileFitZoom, setMobileFitZoom] = useState<number>(0.82);
  const mobileRailsVisible = true;
  const [desktopSpecDrawerOpen, setDesktopSpecDrawerOpen] = useState<boolean>(false);
  useEffect(() => {
    if (viewMode === 'pages' && matchingRequirementFlows.length === 0) {
      setMobileDisplay('single');
    }
  }, [viewMode, matchingRequirementFlows.length]);

  const specCopyCount = useMemo(
    () => parseSpecSections(page.specMd ?? '').copyItems.length,
    [page.specMd]
  );

  const syncEntryParamInUrl = useCallback((entryVal: string | null) => {
    try {
      const url = new URL(window.location.href);
      if (entryVal) {
        url.searchParams.set('entry', entryVal);
      } else {
        url.searchParams.delete('entry');
      }
      const nextRelative = `${url.pathname}${url.search}${url.hash}`;
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextRelative !== currentRelative) {
        window.history.replaceState(null, '', nextRelative);
      }
    } catch {
      // ignore
    }
  }, []);

  const openSingleScreen = useCallback(
    (targetPageId: string) => {
      modulePendingSinglePageId = targetPageId;
      setMobileDisplay('single');
      if (targetPageId !== page.id) {
        onSelectPage(targetPageId);
      }
    },
    [page.id, onSelectPage, setMobileDisplay]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (e.target as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!isMobile && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        setDesktopSpecDrawerOpen(v => !v);
      } else if (!isMobile && e.key === 'Escape' && desktopSpecDrawerOpen) {
        e.preventDefault();
        setDesktopSpecDrawerOpen(false);
      } else if (isMobile && mobileDisplay === 'single' && e.key === 'Escape' && !pinMode && activeRequirementFlow) {
        e.preventDefault();
        setMobileDisplay('storyboard');
      } else if (isMobile && mobileDisplay === 'single' && pageEntries.length > 1) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const curIdx = Math.max(
            0,
            pageEntries.findIndex(en => en.file === (activeEntryFile || pageEntries[0]?.file))
          );
          const nextIdx =
            e.key === 'ArrowRight'
              ? (curIdx + 1) % pageEntries.length
              : (curIdx - 1 + pageEntries.length) % pageEntries.length;
          const target = pageEntries[nextIdx];
          if (target) {
            setActiveEntryFile(target.file);
            syncEntryParamInUrl(target.file);
          }
        }
      } else if (isMobile && mobileDisplay === 'single' && pageEntries.length <= 1 && activeRequirementFlow) {
        if (e.key === 'ArrowRight' && nextFlowScreen) {
          e.preventDefault();
          openSingleScreen(nextFlowScreen.pageId);
        } else if (e.key === 'ArrowLeft' && prevFlowScreen) {
          e.preventDefault();
          openSingleScreen(prevFlowScreen.pageId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isMobile,
    mobileDisplay,
    pageEntries,
    activeEntryFile,
    desktopSpecDrawerOpen,
    pinMode,
    setMobileDisplay,
    syncEntryParamInUrl,
    activeRequirementFlow,
    prevFlowScreen,
    nextFlowScreen,
    openSingleScreen,
  ]);

  useEffect(() => {
    if (!isMobile) return;
    const el = scrollArea.current;
    if (!el) return;
    const updateZoom = () => {
      const h = el.clientHeight;
      const w = el.clientWidth;
      if (h > 200) {
        const reserve = 48;
        const hScale = (h - reserve) / rawOuterH;
        // The spec panel sits beside the phone only from xl (1280px); below that it stacks underneath.
        const besidePanel = mobileRailsVisible && window.innerWidth >= 1280;
        const wAvail = Math.max(360, w - (besidePanel ? 440 : 64));
        const wScale = wAvail / rawOuterW;
        const computed = Math.min(1, Math.max(0.42, Math.min(hScale, wScale)));
        setMobileFitZoom(Math.round(computed * 100) / 100);
      }
    };
    updateZoom();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateZoom);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobile, mobileDisplay, pageEntries.length, rawOuterH, rawOuterW, mobileRailsVisible]);

  useLayoutEffect(() => {
    scrollArea.current?.scrollTo(0, 0);
  }, [page.id]);

  const navStripRef = useRef<HTMLDivElement | null>(null);
  const navRootRef = useRef<HTMLElement | null>(null);

  // Reset sub-view & mobile display mode whenever switching to a different page (always open primary view)
  useEffect(() => {
    setAllMenuOpen(false);
    setVersionModalOpen(false);
    setIframeHasInnerPhoneShell(false);
    setInnerPhoneShellCount(0);
    const matchedUrlEntry = entryFromUrl();

    if (matchedUrlEntry) {
      modulePendingSinglePageId = null;
      setActiveEntryFile(matchedUrlEntry.file);
      setMobileDisplay('single');
      // The parent writes the selected page to history in this commit. Save its entry afterwards.
      const frame = requestAnimationFrame(() => syncEntryParamInUrl(matchedUrlEntry.file));
      return () => cancelAnimationFrame(frame);
    } else {
      syncEntryParamInUrl(null);
      const firstFile = pageEntries[0]?.file ?? '';
      setActiveEntryFile(firstFile);
      if (modulePendingSinglePageId === page.id) {
        modulePendingSinglePageId = null;
        setMobileDisplay('single');
      } else {
        setMobileDisplay(matchingRequirementFlows.length > 0 ? 'storyboard' : 'single');
      }
    }
  }, [page.id, queryParams, pageEntries, entryFromUrl, syncEntryParamInUrl, matchingRequirementFlows.length]);

  // Reset inner phone shell detection when active entry file changes
  useEffect(() => {
    setIframeHasInnerPhoneShell(false);
    setInnerPhoneShellCount(0);
  }, [activeEntryFile]);


  // Close "全部 ▾" menu on outside click
  useEffect(() => {
    if (!allMenuOpen) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (navRootRef.current && !navRootRef.current.contains(e.target as Node)) {
        setAllMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [allMenuOpen]);

  // Listen for intra-page sub-view links from iframe
  useEffect(() => {
    if (pageEntries.length <= 1) return;
    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; href?: string; pageCode?: string } | null;
      if (!msg || msg.type !== 'suria:navigate-page') return;
      if (!isCurrentPrototypeMessage(ev, page.id)) return;
      const hrefClean = (msg.href ?? '')
        .split('?')[0]
        .split('#')[0]
        .replace(/^\.\//, '')
        .toLowerCase();
      const codeClean = (msg.pageCode ?? '').trim().toLowerCase();
      const matched = pageEntries.find(
        e =>
          (hrefClean && e.file.toLowerCase() === hrefClean) ||
          (codeClean && e.code.toLowerCase() === codeClean)
      );
      if (matched) {
        syncEntryParamInUrl(matched.file);
        setActiveEntryFile(matched.file);
        setMobileDisplay('single');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [page.id, pageEntries, syncEntryParamInUrl]);

  useEffect(() => {
    if (!pinMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onTogglePinMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinMode, onTogglePinMode]);

  const currentEntryIdx = pageEntries.findIndex(e => e.file === activeEntryFile);
  const currentEntry = currentEntryIdx >= 0 ? pageEntries[currentEntryIdx] : pageEntries[0] ?? null;

  const navItems = useMemo(() => {
    return pageEntries.map(e => ({
      key: e.file,
      label: e.title,
      code: e.code || page.code,
      file: e.file,
    }));
  }, [page.code, pageEntries]);

  const activeNavIdx = useMemo(() => {
    const found = navItems.findIndex(i => i.file === activeEntryFile);
    return found >= 0 ? found : 0;
  }, [activeEntryFile, navItems]);

  const handleSelectNavItem = useCallback(
    (item: (typeof navItems)[number]) => {
      setAllMenuOpen(false);
      if (item.file) {
        setActiveEntryFile(item.file);
        setMobileDisplay('single');
        syncEntryParamInUrl(item.file);
      }
    },
    [syncEntryParamInUrl]
  );

  // Keyboard navigation across multi-screen entries (ArrowLeft / ArrowRight / Home / End)
  useEffect(() => {
    if (navItems.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // v2.14.1: the entry handler above already consumed the key, or the phone stage is showing the
      // storyboard (its own layout) — don't move twice / don't kick it back to the single screen.
      if (e.defaultPrevented) return;
      if (isMobile && mobileDisplay !== 'single') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        const prev = navItems[activeNavIdx - 1];
        if (prev) {
          e.preventDefault();
          handleSelectNavItem(prev);
        }
      } else if (e.key === 'ArrowRight') {
        const next = navItems[activeNavIdx + 1];
        if (next) {
          e.preventDefault();
          handleSelectNavItem(next);
        }
      } else if (e.key === 'Home') {
        const first = navItems[0];
        if (first && activeNavIdx !== 0) {
          e.preventDefault();
          handleSelectNavItem(first);
        }
      } else if (e.key === 'End') {
        const last = navItems[navItems.length - 1];
        if (last && activeNavIdx !== navItems.length - 1) {
          e.preventDefault();
          handleSelectNavItem(last);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeNavIdx, handleSelectNavItem, navItems, isMobile, mobileDisplay]);

  useLayoutEffect(() => {
    const strip = navStripRef.current;
    const button = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (!strip || !button) return;
    const align = () => {
      const tab = button.getBoundingClientRect();
      const viewport = strip.getBoundingClientRect();
      strip.scrollTo({
        left: strip.scrollLeft + tab.left - viewport.left - (strip.clientWidth - tab.width) / 2,
        behavior: 'instant',
      });
    };
    align();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(align);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeNavIdx, navItems.length]);

  const isFlowStoryboardActive = isMobile && mobileDisplay === 'storyboard' && Boolean(activeRequirementFlow);

  const displayCode = isFlowStoryboardActive && activeRequirementFlow
    ? activeRequirementFlow.flowVersionCode || activeRequirementFlow.projectFlowCode || activeRequirementFlow.title
    : pageEntries.length > 1
      ? currentEntry?.code || page.code || page.id.slice(0, 8)
      : page.code || currentEntry?.code || page.id.slice(0, 8);

  const pinnedAnnotations = useMemo(() => {
    const isMultiEntry = pageEntries.length > 1;
    const activeCodes = new Set(
      [displayCode, currentEntry?.code, currentEntry?.file]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map(v => v.trim().toLowerCase())
    );
    return annotations.filter(a => {
      if (
        a.category === STYLE_PICK_CATEGORY ||
        typeof a.xPct !== 'number' ||
        typeof a.yPct !== 'number' ||
        Number.isNaN(a.xPct) ||
        Number.isNaN(a.yPct) ||
        // v2.14.1: plain page comments are stored at (0, 0) — they are not pins; resolved pins leave the canvas.
        (a.xPct === 0 && a.yPct === 0) ||
        a.status === 'resolved' ||
        a.status === 'dismissed'
      ) {
        return false;
      }
      if (!isMultiEntry) return true;
      const scope = prototypePinScope(a.anchorText);
      if (scope) return activeCodes.has(scope.toLowerCase());
      // Legacy pins without a sub-view prefix only display on the default/first sub-view.
      return currentEntryIdx <= 0;
    });
  }, [annotations, pageEntries.length, displayCode, currentEntry?.code, currentEntry?.file, currentEntryIdx]);

  const pageRevById = useMemo(() => {
    const map = new Map<string, string>();
    const add = (p?: { id: string; confirmedVersion?: number | null; updatedAt?: string | null } | null) => {
      if (!p) return;
      const rev = `r2-${p.confirmedVersion ?? 0}-${p.updatedAt ?? ''}`;
      if (rev !== 'r2-0-') map.set(p.id, rev);
    };
    add(page);
    for (const p of allPages) add(p);
    return map;
  }, [allPages, page]);

  const buildPreviewUrl = useCallback(
    (pageId: string, entryFile?: string | null, mobileViewport = isMobile) =>
      reviewRenderHref(projectId, pageId, {
        queryParams,
        entryFile,
        mobileViewport,
        draft: isInternalPreview,
        rev: pageRevById.get(pageId),
      }),
    [isInternalPreview, isMobile, pageRevById, projectId, queryParams],
  );
  const buildRenderUrl = useCallback(
    (entryFile?: string, mobileViewport = isMobile && innerPhoneShellCount <= 1) => {
      const file = pageEntries.find(entry => entry.file === entryFile)?.file ?? pageEntries[0]?.file ?? page.entryFile;
      return buildPreviewUrl(page.id, file, mobileViewport);
    },
    [buildPreviewUrl, innerPhoneShellCount, isMobile, page.entryFile, page.id, pageEntries],
  );

  const renderUrl = useMemo(
    () => buildRenderUrl(activeEntryFile || undefined),
    [activeEntryFile, buildRenderUrl]
  );

  useInnerPhoneShell({
    isMobile: isMobile && !isFlowStoryboardActive,
    isMobileScreenPage,
    page,
    pageEntries,
    activeEntryFile,
    buildRenderUrl,
    setInnerPhoneShellCount,
    setIframeHasInnerPhoneShell,
  });

  const handleCopyCode = async () => {
    const codeText = displayCode;
    const label = isFlowStoryboardActive ? '流程编号' : '页面编号';
    try {
      if (!(await copyText(codeText))) throw new Error('复制失败');
      flashCopied(true);
      onCopySuccess(`已复制${label}：${codeText}`);
    } catch {
      onCopySuccess(`${label}：${codeText}`);
    }
  };

  const handleCanvasClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!pinMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const yPct = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    onCapturePin({
      // The pin belongs to this page even if a later refresh moves the selection elsewhere.
      pageId: page.id,
      xPct: Math.min(98, Math.max(2, xPct)),
      yPct: Math.min(98, Math.max(2, yPct)),
      entryCode: pageEntries.length > 1 ? displayCode : undefined,
      entryFile: pageEntries.length > 1 ? currentEntry?.file : undefined,
      entryTitle: pageEntries.length > 1 ? currentEntry?.title : undefined,
    });
  };

  const openStatus = reviewStatusMenuOpener(canChangeStatus, onOpenStatusMenu);

  const openPageStatusMenu = (e: MouseEvent) => {
    if (isFlowStoryboardActive && activeRequirementFlow) openStatus(e, 'flow', activeRequirementFlow);
    else openStatus(e, 'page', page);
  };

  const isQuickSpec = requirement?.docMode === 'quick_spec';
  const hasQuickSpecDoc = Boolean(
    requirement?.previewMarkdown?.trim() || requirement?.summary?.trim()
  );
  const showPrdToolbarBtn = canViewPrd && (!isQuickSpec || hasQuickSpecDoc);
  const showPrdDownloadBtn =
    canDownloadPrd &&
    requirement?.previewSource !== 'empty' &&
    (!isQuickSpec || Boolean(requirement?.previewMarkdown?.trim()));
  const skipOuterPhoneBezel = iframeHasInnerPhoneShell && !isMobileScreenPage;

  return {
    projectId,
    page,
    isInternalPreview,
    queryParams,
    requirement,
    endpoint,
    allPages,
    pageLinks,
    flowRules,
    pageNotifications,
    onPageNotificationsChanged,
    viewMode,
    onOpenSpecialSpecs: props.onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    pinMode,
    allAnnotations: allAnnotations ?? annotations,
    onCapturePin: props.onCapturePin,
    canChangeStatus,
    readOnly,
    canAnnotate: canAnnotate ?? !readOnly,
    hideStatus,
    relatedPageVersions,
    onSelectPageVersion,
    onTogglePinMode,
    onSelectPage,
    onOpenRequirementPrd,
    onDownloadPrd,
    onOpenAnnotations,
    onCopySuccess,
    dictionaries,
    pageEntries,
    isMobile,
    rawInnerW,
    rawInnerH,
    frameMode,
    rawOuterW,
    rawOuterH,
    innerPhoneShellCount,
    versionModalOpen,
    setVersionModalOpen,
    breadcrumbSegments,
    activeEntryFile,
    setActiveEntryFile,
    mobileDisplay,
    setMobileDisplay,
    openSingleScreen,
    matchingRequirementFlows,
    activeFlowId,
    setActiveFlowId,
    activeRequirementFlow,
    activeFlowCounts,
    flowLinearScreens,
    activeFlowScreenIdx,
    prevFlowScreen,
    nextFlowScreen,
    storyboardZoom,
    setStoryboardZoom,
    registerScrollToStep,
    scrollToFlowStep,
    flowGraphLinks,
    flowStepNavItems,
    onSelectFlow: props.onSelectFlow,
    highlightedAnnotationId,
    setHighlightedAnnotationId,
    flowRoleFilter,
    setFlowRoleFilter,
    flowViewLatest,
    setFlowViewLatest,
    isFlowStoryboardActive,
    preferredFlowId,
    storyboardItems,
    copied,
    allMenuOpen,
    setAllMenuOpen,
    frameContainerRef,
    scrollArea,
    mobileZoomMode,
    mobileFitZoom,
    mobileRailsVisible,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    specCopyCount,
    syncEntryParamInUrl,
    navStripRef,
    navRootRef,
    currentEntry,
    navItems,
    activeNavIdx,
    handleSelectNavItem,
    displayCode,
    pinnedAnnotations,
    buildPreviewUrl,
    buildRenderUrl,
    renderUrl,
    handleCopyCode,
    handleCanvasClick,
    openPageStatusMenu,
    isQuickSpec,
    showPrdToolbarBtn,
    showPrdDownloadBtn,
    skipOuterPhoneBezel,
    reviewerName,
    reviewerRole,
    heroVariants,
    heroCompareOpen,
    setHeroCompareOpen,
  };
}

export type PrototypeStageModel = ReturnType<typeof usePrototypeStageModel>;
