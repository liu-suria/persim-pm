import { reviewStatusMenuOpener } from '../status-menu-event';
import { reviewRenderHref } from '../../lib/review-links';
import { resolvePageEntryCodes, resolveViewTarget } from '@persim/shared';
import type { PrototypeStageProps } from './prototype-stage-props';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { normalizePageEntries } from '../page-entry-alignment';
import { parseSpecSections } from '../../lib/page-spec-sections';
import type { StoryboardItem } from '../MobileStoryboardView';
import { useReviewStatusConfig } from '../statusConfig';
import { resolveStageViewport } from './stage-viewport';
import { detectHeroVariants } from '../hero-variants/heroVariants';
import { useFlowStageState } from './useFlowStageState';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { useDismiss } from '../../hooks/useDismiss';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { buildStoryboardItems, menuBreadcrumbSegments, pageRevisionMap, pinnedAnnotationsForEntry, stagePinPercent } from './prototype-stage-logic';
import { useEntryStripKeys, useStageShortcutKeys } from './useStageKeyboard';
import { matchEntryFromUrl, replaceUrlSearchParam } from './stage-url';
import { useCenterActiveTab, useMobileFitZoom, usePrototypeNavigateMessages } from './useStageFrameEffects';

/**
 * Module-level handoff flag that survives `<PrototypeStage key={activePage.id}>` remounts
 * when drilling down from FlowStoryboardCanvas into a different screen's single view
 * or stepping Prev/Next inside single-screen mode.
 */
let modulePendingSinglePageId: string | null = null;
let modulePendingSingleEntry: string | null = null;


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
  const { isMobile, rawInnerW, rawInnerH, frameMode, rawOuterW, rawOuterH } = resolveStageViewport(
    endpoint,
    isMobileScreenPage
  );

  const [versionModalOpen, setVersionModalOpen] = useState(false);

  // v2.7.13: draft hero visuals (style-a/b/c sub-screens) can be compared side by side.
  // ?compare=hero opens the comparison directly, so it can be shared as a link.
  const heroVariants = useMemo(() => detectHeroVariants(pageEntries), [pageEntries]);
  const [heroCompareOpen, setHeroCompareOpenState] = useState(
    () => new URLSearchParams(window.location.search).get('compare') === 'hero'
  );
  const setHeroCompareOpen = useCallback((open: boolean) => {
    setHeroCompareOpenState(open);
    replaceUrlSearchParam('compare', open ? 'hero' : null);
  }, []);

  const breadcrumbSegments = useMemo(() => menuBreadcrumbSegments(page.menuPath, page.title), [page.menuPath, page.title]);

  const entryFromUrl = useCallback(
    () => matchEntryFromUrl({ queryParams, search: location.search, page, requirement, pageEntries }),
    [queryParams, page.id, page.code, requirement?.id, requirement?.code, pageEntries]
  );

  const [activeEntryFile, setActiveEntryFile] = useState<string>(() => {
    if (modulePendingSinglePageId === page.id && modulePendingSingleEntry) {
      const matched = resolveViewTarget(
        pageEntries.map(e => ({ key: e.file.replace(/\.html$/i, ''), code: e.code, entry: e })),
        modulePendingSingleEntry
      )?.entry;
      if (matched) return matched.file;
    }
    return entryFromUrl()?.file ?? pageEntries[0]?.file ?? '';
  });
  const flowStage = useFlowStageState({ page, requirement, endpoint, requirementFlows, preferredFlowId, viewMode });
  const { matchingRequirementFlows, activeRequirementFlow, prevFlowScreen, nextFlowScreen } = flowStage;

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
      modulePendingSingleEntry = null;
      setMobileDisplay('storyboard');
    }
  }, [preferredFlowId, matchingRequirementFlows.length, setMobileDisplay]);

  const storyboardItems = useMemo<StoryboardItem[]>(
    () => isMobile
      ? buildStoryboardItems({ page, siblingPages, allPages, endpointId: page.endpointId ?? endpoint?.id, requirementId: requirement?.id ?? null, requirementPageRefs })
      : [],
    [isMobile, siblingPages, page, endpoint, requirement, allPages, requirementPageRefs]
  );

  const [copied, flashCopied] = useFlash(false);
  const [allMenuOpen, setAllMenuOpen] = useState(false);
  const frameContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollArea = useRef<HTMLDivElement | null>(null);
  const mobileZoomMode = 'fit' as const;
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

  const syncEntryParamInUrl = useCallback((entryVal: string | null) => replaceUrlSearchParam('entry', entryVal), []);

  const openSingleScreen = useCallback(
    (targetPageId: string, targetView?: string | null) => {
      if (targetPageId === page.id) {
        modulePendingSinglePageId = null;
        modulePendingSingleEntry = null;
        setMobileDisplay('single');
        if (targetView) {
          const matched = resolveViewTarget(
            pageEntries.map(e => ({ key: e.file.replace(/\.html$/i, ''), code: e.code, entry: e })),
            targetView
          )?.entry;
          if (matched) {
            setActiveEntryFile(matched.file);
            syncEntryParamInUrl(matched.file);
          }
        }
        return;
      }
      modulePendingSinglePageId = targetPageId;
      modulePendingSingleEntry = targetView ?? null;
      setMobileDisplay('single');
      onSelectPage(targetPageId);
    },
    [page.id, pageEntries, onSelectPage, setMobileDisplay, syncEntryParamInUrl]
  );

  const selectEntryFile = useCallback((file: string) => {
    setActiveEntryFile(file);
    syncEntryParamInUrl(file);
  }, [syncEntryParamInUrl]);

  useStageShortcutKeys({
    isMobile,
    mobileDisplay,
    pinMode,
    pageEntries,
    activeEntryFile,
    desktopSpecDrawerOpen,
    hasActiveFlow: Boolean(activeRequirementFlow),
    prevFlowScreen,
    nextFlowScreen,
    setDesktopSpecDrawerOpen,
    setMobileDisplay,
    selectEntryFile,
    openSingleScreen,
  });

  const mobileFitZoom = useMobileFitZoom({
    scrollArea,
    isMobile,
    mobileDisplay,
    entryCount: pageEntries.length,
    rawOuterW,
    rawOuterH,
    railsVisible: mobileRailsVisible,
  });

  useLayoutEffect(() => {
    scrollArea.current?.scrollTo(0, 0);
  }, [page.id]);

  const navStripRef = useRef<HTMLDivElement | null>(null);
  const navRootRef = useRef<HTMLElement | null>(null);

  // Reset sub-view & mobile display mode whenever switching to a different page (always open primary view)
  useEffect(() => {
    setAllMenuOpen(false);
    setVersionModalOpen(false);
    const matchedUrlEntry = entryFromUrl();

    if (matchedUrlEntry) {
      modulePendingSinglePageId = null;
      modulePendingSingleEntry = null;
      setActiveEntryFile(matchedUrlEntry.file);
      setMobileDisplay('single');
      // The parent writes the selected page to history in this commit. Save its entry afterwards.
      const frame = requestAnimationFrame(() => syncEntryParamInUrl(matchedUrlEntry.file));
      return () => cancelAnimationFrame(frame);
    } else if (modulePendingSinglePageId === page.id) {
      const pendingEntry = modulePendingSingleEntry;
      modulePendingSinglePageId = null;
      modulePendingSingleEntry = null;
      setMobileDisplay('single');
      const matchedPending = pendingEntry
        ? resolveViewTarget(
            pageEntries.map(e => ({ key: e.file.replace(/\.html$/i, ''), code: e.code, entry: e })),
            pendingEntry
          )?.entry
        : undefined;
      if (matchedPending) {
        setActiveEntryFile(matchedPending.file);
        const frame = requestAnimationFrame(() => syncEntryParamInUrl(matchedPending.file));
        return () => cancelAnimationFrame(frame);
      }
      syncEntryParamInUrl(null);
      setActiveEntryFile(pageEntries[0]?.file ?? '');
    } else {
      modulePendingSinglePageId = null;
      modulePendingSingleEntry = null;
      syncEntryParamInUrl(null);
      const firstFile = pageEntries[0]?.file ?? '';
      setActiveEntryFile(firstFile);
      setMobileDisplay(matchingRequirementFlows.length > 0 ? 'storyboard' : 'single');
    }
  }, [page.id, queryParams, pageEntries, entryFromUrl, syncEntryParamInUrl, matchingRequirementFlows.length]);


  // Close "全部 ▾" menu on an outside press or Esc
  useDismiss(navRootRef, () => setAllMenuOpen(false), allMenuOpen);

  // Single canonical v2 navigation listener for the active prototype iframe (view / page / back).
  const openEntry = useCallback((file: string) => {
    syncEntryParamInUrl(file);
    setActiveEntryFile(file);
    setMobileDisplay('single');
  }, [syncEntryParamInUrl, setMobileDisplay]);
  usePrototypeNavigateMessages({
    pageId: page.id,
    pageEntries,
    siblingPages,
    allPages,
    onSelectPage,
    openEntry,
    // MobileSingleStage mounts its own canonical useNavigateBridge with resolveNav; avoid double-handling.
    enabled: !(isMobile && mobileDisplay === 'single'),
  });

  useEscapeKey(() => onTogglePinMode(false), pinMode);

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
  useEntryStripKeys({ navItems, activeNavIdx, isMobile, mobileDisplay, onSelect: handleSelectNavItem });
  useCenterActiveTab(navStripRef, activeNavIdx, navItems.length);

  const isFlowStoryboardActive = isMobile && mobileDisplay === 'storyboard' && Boolean(activeRequirementFlow);

  const displayCode = isFlowStoryboardActive && activeRequirementFlow
    ? activeRequirementFlow.flowVersionCode || activeRequirementFlow.projectFlowCode || activeRequirementFlow.title
    : pageEntries.length > 1
      ? currentEntry?.code || page.code || page.id.slice(0, 8)
      : page.code || currentEntry?.code || page.id.slice(0, 8);

  const pinnedAnnotations = useMemo(
    () => pinnedAnnotationsForEntry(annotations, {
      isMultiEntry: pageEntries.length > 1,
      activeCodes: [displayCode, currentEntry?.code, currentEntry?.file],
      currentEntryIdx,
    }),
    [annotations, pageEntries.length, displayCode, currentEntry?.code, currentEntry?.file, currentEntryIdx]
  );

  const pageRevById = useMemo(() => pageRevisionMap(page, allPages), [allPages, page]);

  const buildPreviewUrl = useCallback(
    (pageId: string, view?: string | null) =>
      reviewRenderHref(projectId, pageId, {
        queryParams,
        view,
        draft: isInternalPreview,
        rev: pageRevById.get(pageId),
      }),
    [isInternalPreview, pageRevById, projectId, queryParams],
  );
  const buildRenderUrl = useCallback(
    (view?: string) => {
      // A known view of this page, else the page's default view (no entry: the server picks it).
      const key = pageEntries.find(entry => entry.file === view)?.file;
      return buildPreviewUrl(page.id, key);
    },
    [buildPreviewUrl, page.id, pageEntries],
  );

  const renderUrl = useMemo(
    () => buildRenderUrl(activeEntryFile || undefined),
    [activeEntryFile, buildRenderUrl]
  );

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
    const pct = stagePinPercent(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    if (!pct) return;
    onCapturePin({
      // The pin belongs to this page even if a later refresh moves the selection elsewhere.
      pageId: page.id,
      ...pct,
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

  return {
    ...flowStage,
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
    versionModalOpen,
    setVersionModalOpen,
    breadcrumbSegments,
    activeEntryFile,
    setActiveEntryFile,
    mobileDisplay,
    setMobileDisplay,
    openSingleScreen,
    onSelectFlow: props.onSelectFlow,
    highlightedAnnotationId,
    setHighlightedAnnotationId,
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
    reviewerName,
    reviewerRole,
    heroVariants,
    heroCompareOpen,
    setHeroCompareOpen,
  };
}

export type PrototypeStageModel = ReturnType<typeof usePrototypeStageModel>;
