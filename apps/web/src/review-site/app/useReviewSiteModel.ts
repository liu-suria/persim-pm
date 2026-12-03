import { indexById } from '../../lib/collections';
import { setFavicon } from '../../lib/favicon';
import { toast as globalToast } from '../../components/ui/feedback';
import { isCurrentPrototypeMessage } from '../../components/IsolatedPrototypeFrame';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReviewAnnotations } from './useReviewAnnotations';
import type { ReviewLogsTab } from '../ReviewLogsModal';
import { openPrdReader } from '../prdLink';
import { buildPageDirectory, comparePageVersionsDesc, scopePagesToRequirements, normalizePageDedupeKey, type SidebarFilters } from '../page-directory';
import type { PendingStatusSync } from '../SyncPagesStatusModal';
import { resolveBrandColor, type MainSelection, type PendingPin, type RelatedPageVersion, type ReviewAnnotation, type ReviewDataResponse, type ReviewPage, type ReviewRequirement, type SelectionTarget, type StatusContextMenuState, type ViewMode } from '../types';
import { bindReviewViewer, clearTabDrafts, onReviewViewerConflict } from '../review-session';
import { clearReviewCaches, pruneStaleReviewCaches, readReviewCache, reviewCacheKey, writeReviewCache } from '../reviewCache';
import { fetchReviewRequirementContent } from '../review-api';
import type { SiteContextReview } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { consumePrefetchedReviewData } from './reviewDataPrefetch';
import { useReviewPermissions } from './useReviewPermissions';
import { useReviewStatusChange } from './useReviewStatusChange';
import { useReviewUrlState } from './useReviewUrlState';
import { saveTextFile } from '../../lib/download';
import { useDismiss } from '../../hooks/useDismiss';
import { errorText, isConfigAdmin } from '@persim/shared';

export interface ReviewSiteAppProps {
  initialContext: SiteContextReview;
  onRefreshContext: () => Promise<string | undefined | void>;
}

export const DEFAULT_FILTERS: SidebarFilters = {
  version: 'all',
  status: 'all',
  priority: 'all',
  endpointId: 'all',
  search: '',
};


export function useReviewSiteModel({ initialContext, onRefreshContext }: ReviewSiteAppProps) {
  const { project, authenticated, authType, member, guest } = initialContext;
  const brandColor = resolveBrandColor(project.brandColor);

  const [reviewData, setReviewData] = useState<ReviewDataResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const isGuest = authType === 'guest';
  // Internal preview (/preview/{slug}) always reads live data & drafts so PMs can inspect/pin
  // ongoing work even when a frozen snapshot is published for the formal review site.
  // A project's own domain is never an internal preview, whatever the path says.
  const isInternalPreview =
    !isGuest && !initialContext.hostPinned && typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/');
  const guestScopeType = guest?.scopeType || reviewData?.guestSession?.scopeType;
  const guestScopeIds = useMemo(() => {
    const ids = guest?.scopeIds ?? reviewData?.guestSession?.scopeIds;
    if (Array.isArray(ids) && ids.length > 0) return ids;
    if (guest?.scopeId) return [guest.scopeId];
    return [];
  }, [guest?.scopeId, guest?.scopeIds, reviewData?.guestSession?.scopeIds]);

  // 1.9-style 4 view modes + selection
  // Members land on the project home after login; deep links (?view= / ?req= / ?page=)
  // still win via the URL restore below. Guest links keep their scope-based entry.
  const [viewMode, setViewMode] = useState<ViewMode>(
    guest ? (guest.scopeType === 'requirement' ? 'requirements' : 'version') : 'home'
  );
  const [selection, setSelection] = useState<MainSelection>({ type: 'home' });
  const [filters, setFilters] = useState<SidebarFilters>(DEFAULT_FILTERS);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Overlays & Drawers
  const [annotationsOpen, storeAnnotationsOpen] = useState(false);
  const [linkedAnnotation, setLinkedAnnotation] = useState('');
  const [linkedCommentTarget, setLinkedCommentTarget] = useState<SelectionTarget | null>(null);
  const setAnnotationsOpen = (open:boolean) => {
    storeAnnotationsOpen(open);
    if (!open) {
      setLinkedAnnotation('');
      setLinkedCommentTarget(null);
      const url = new URL(window.location.href);
      if (url.searchParams.has('annotation') || url.searchParams.has('comments')) {
        url.searchParams.delete('annotation');
        url.searchParams.delete('comments');
        window.history.replaceState(window.history.state,'',url);
      }
    }
  };
  // v2.14.1: `?comments=1` (e.g. from the workbench 「待我处理」) opens the comments drawer on arrival.
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('comments') === '1' || url.searchParams.has('annotation')) {
        const page = url.searchParams.get('page')?.trim();
        const requirement = (url.searchParams.get('req') ?? url.searchParams.get('requirement'))?.trim();
        if (page) setLinkedCommentTarget({ type: 'page', id: page });
        else if (requirement) setLinkedCommentTarget({ type: 'requirement', id: requirement });
        storeAnnotationsOpen(true);
        setLinkedAnnotation(url.searchParams.get('annotation') ?? '');
      }
    } catch {
      /* ignore */
    }
  }, []);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [agentGuideOpen, setAgentGuideOpen] = useState(false);
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [contractsOpen, setContractsOpen] = useState(false);
  const [devCollabOpen, setDevCollabOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [specialSpecsOpen, setSpecialSpecsOpen] = useState(false);

  // v2.14.0: an explicit canEditSpec from the server wins — including false (project overrides can revoke
  // it for PM/admin roles). The role fallback only applies to older payloads that lack the field.
  const explicitCanEditSpec =
    reviewData?.memberPermissions && 'canEditSpec' in reviewData.memberPermissions
      ? Boolean((reviewData.memberPermissions as { canEditSpec?: boolean }).canEditSpec)
      : undefined;
  // v2.14: the formal view shows a frozen release; edits there would write the live page while the
  // reader keeps seeing the frozen copy (and the next save conflicts). Editing lives in the live preview.
  const viewingFrozenRelease = !isInternalPreview && Boolean(reviewData?.activeSnapshot);
  const canEditSpec = !viewingFrozenRelease && Boolean(
    authType === null ||
      authType === 'workbench' ||
      (authType === 'member' &&
        (explicitCanEditSpec ?? Boolean(member?.role && isConfigAdmin(member.role.toLowerCase()))))
  );

  useEffect(() => {
    // v2.13: guests have no quick-jump palette, so leave ⌘K to the browser for them.
    if (isGuest) return;
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setQuickJumpOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [isGuest]);
  const [logsModalTab, setLogsModalTab] = useState<ReviewLogsTab | null>(null);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const topbarMenuRef = useRef<HTMLDivElement | null>(null);

  useDismiss(topbarMenuRef, () => {
    setToolsMenuOpen(false);
    setAccountMenuOpen(false);
  }, toolsMenuOpen || accountMenuOpen);
  const [pinMode, setPinMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<PendingPin | null>(null);
  const { annotations, setAnnotations, annotationsLoading, annotationsError, fetchAnnotations, clearAnnotations } =
    useReviewAnnotations(project.id, authenticated);
  const annotationCount = useMemo(() => annotations.filter(a => a.status === 'open').length, [annotations]);

  // Right-click status context menu
  const [statusMenu, setStatusMenu] = useState<StatusContextMenuState | null>(null);
  const [pendingStatusSync, setPendingStatusSync] = useState<PendingStatusSync | null>(null);
  const [statusSyncSubmitting, setStatusSyncSubmitting] = useState(false);
  const [pageQueryParams, setPageQueryParams] = useState<string>('');

  // Toast notice — v2.13: rendered by the shared FeedbackHost so the review site and workbench look the same.
  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    globalToast(text, { tone: tone === 'err' ? 'error' : 'success' });
  }, []);

  // Strict brand isolation: neutral dynamic title & favicon
  useEffect(() => {
    document.title = project.name;
    const customLogo = (project.brandLogoUrl ?? '').trim();
    if (customLogo) {
      setFavicon(customLogo);
    } else {
      setFavicon(`/api/favicon?mode=formal-review&projectId=${encodeURIComponent(project.id)}`);
    }
  }, [project.id, project.name, project.brandLogoUrl]);

  const reviewGeneration = useRef(0);
  const fetchReviewDataRef = useRef<(attempt?: number, expected?: string) => Promise<boolean>>(async () => false);
  // The viewer the context last confirmed: the only one whose review data this page shows.
  const contextViewerRef = useRef(initialContext.viewer);
  useLayoutEffect(() => { contextViewerRef.current = initialContext.viewer; }, [initialContext.viewer]);
  /** True once the server has confirmed what is now on screen. */
  const fetchReviewData = useCallback(async (attempt = 0, expected?: string): Promise<boolean> => {
    if (!authenticated) return false;
    const cacheScope = `${member?.id || guest?.linkId || 'anon'}${isInternalPreview ? ':live' : ':formal'}`;
    const cacheKey = reviewCacheKey(project.id, cacheScope);
    pruneStaleReviewCaches();
    const cached = readReviewCache<ReviewDataResponse>(cacheKey);
    const cachedEtag: string | null = cached?.etag ?? null;
    const generation = ++reviewGeneration.current;
    // Nothing is shown until the server confirms it: the cache only answers a 304. The ETag covers
    // the active snapshot and the viewer's effective scope, which can change without any change the
    // browser can see (a snapshot moving a requirement out of a version, a narrowed scope). A refresh
    // also withdraws what is on screen, so a failed one never leaves revoked content readable.
    setReviewData(null);
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      if (cachedEtag) headers['If-None-Match'] = cachedEtag;
      const sourceQuery = isInternalPreview ? '&source=live' : '';
      // Always take the one-shot prefetch: left unconsumed after an ETag hit, it would later be
      // handed to whoever loads next in this tab, possibly another account after a switch.
      const prefetchedAny = consumePrefetchedReviewData(project.id, isInternalPreview);
      const prefetched = !cachedEtag ? prefetchedAny : null;
      const res =
        (prefetched ? await prefetched : null) ??
        (await fetch(`/api/projects/${encodeURIComponent(project.id)}/review-data?lite=1${sourceQuery}`, {
          credentials: 'include',
          headers,
        }));
      if (generation !== reviewGeneration.current) return false;
      // The server names whom it answered for. Cookies are shared across tabs, so a sign-in in
      // another tab changes the viewer under this page. An answer is used only if it was made for
      // the viewer the context last confirmed; any other is dropped with the caches and comments,
      // the context is re-read, the session binds to the viewer it confirms (dropping the previous
      // one's drafts only if that viewer really changed), and the data is read again against it.
      if (res.ok || res.status === 304) {
        const viewer = res.headers.get('x-review-viewer');
        const want = expected ?? contextViewerRef.current;
        if (viewer && (want ? viewer !== want : bindReviewViewer(viewer))) {
          clearReviewCaches(project.id);
          clearAnnotations();
          const confirmed = await onRefreshContext();
          if (generation !== reviewGeneration.current) return false;
          if (typeof confirmed === 'string') bindReviewViewer(confirmed);
          if (attempt < 2) return fetchReviewDataRef.current(attempt + 1, typeof confirmed === 'string' ? confirmed : undefined);
          setError('登录身份已变化，请重试。');
          return false;
        }
      }
      if (res.status === 304 && cached && cachedEtag) {
        setReviewData(cached.data);
        return true;
      }
      if (res.status === 401 || res.status === 403) {
        setReviewData(null);
        clearTabDrafts();
        clearReviewCaches(project.id);
        clearAnnotations();
        setError('访问权限已变化，请重新登录或重试。');
        await onRefreshContext();
        return false;
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errData?.error || `加载评审数据失败（HTTP ${res.status}）`);
      }
      const raw = (await res.json()) as ReviewDataResponse;
      const rawReqs = (raw.requirements ?? []) as Array<ReviewRequirement & { reviewStatus?: string }>;
      const rawPages = (raw.pages ?? []) as Array<ReviewPage & { reviewStatus?: string }>;
      const normalizedRequirements: ReviewRequirement[] = rawReqs.map(r => ({
        ...r,
        status: r.reviewStatus || r.status || 'ready',
      }));
      const normalizedPages: ReviewPage[] = rawPages.map(pg => ({
        ...pg,
        status: pg.reviewStatus || pg.status || 'ready',
      }));
      const nextData: ReviewDataResponse = {
        ...raw,
        requirements: normalizedRequirements,
        pages: normalizedPages,
      };
      if (generation !== reviewGeneration.current) return false;
      setReviewData(nextData);
      writeReviewCache(cacheKey, res.headers.get('etag'), nextData);
      return true;
    } catch (err) {
      if (generation === reviewGeneration.current) {
        setError(errorText(err, '加载评审数据失败，请稍后重试'));
      }
      return false;
    } finally {
      if (generation === reviewGeneration.current) setLoading(false);
    }
  }, [isInternalPreview, authenticated, guest?.linkId, member?.id, onRefreshContext, project.id, clearAnnotations]);
  useLayoutEffect(() => { fetchReviewDataRef.current = fetchReviewData; }, [fetchReviewData]);


  // Every user-started reload (refresh, retry) re-reads comments after the data: both are scoped
  // by the same access, and comments outside a narrowed scope must not stay openable. Reading them
  // after the confirmed data, not alongside it, means a scope that narrows mid-refresh cannot pair
  // the new directory with comments read under the old scope.
  const reloadReviewData = useCallback(async () => {
    clearAnnotations();
    if (await fetchReviewData()) await fetchAnnotations();
  }, [clearAnnotations, fetchReviewData, fetchAnnotations]);

  // The page starts bound to the viewer its context was made for: review data answered for anyone
  // else (a sign-in elsewhere before the first read) then counts as a change and re-reads the
  // context, so the name a comment is signed with always belongs to whoever the server authorizes.
  const contextViewer = initialContext.viewer;
  useLayoutEffect(() => { if (contextViewer) bindReviewViewer(contextViewer); }, [contextViewer]);

  // A comment write the server refused because the cookies now belong to someone else: re-read
  // the session, which binds the new viewer, drops the old one's drafts and re-reads comments.
  useEffect(() => onReviewViewerConflict(() => { void reloadReviewData(); }), [reloadReviewData]);

  useEffect(() => {
    if (authenticated) {
      // Comments are read once the data is confirmed, as on a reload. A StrictMode replay retires
      // the first read, which then reports false and reads no comments.
      void fetchReviewData().then(confirmed => { if (confirmed) void fetchAnnotations(); });
    } else {
      setReviewData(null);
      clearAnnotations();
    }
    return () => { reviewGeneration.current++; };
  }, [authenticated, fetchReviewData, fetchAnnotations, clearAnnotations]);

  // Scoped datasets
  const versions = useMemo(() => {
    const list = reviewData?.versions ?? [];
    if (guestScopeType === 'version' && guestScopeIds.length > 0) {
      const idSet = new Set(guestScopeIds);
      const matched = list.filter(v => idSet.has(v.id));
      if (matched.length > 0) return matched;
    }
    return list;
  }, [guestScopeIds, guestScopeType, reviewData?.versions]);

  const scopedRequirements = useMemo(() => {
    const list = reviewData?.requirements ?? [];
    if (guestScopeType === 'requirement' && guestScopeIds.length > 0) {
      const idSet = new Set(guestScopeIds);
      const matched = list.filter(r => idSet.has(r.id));
      if (matched.length > 0) return matched;
    }
    return list;
  }, [guestScopeIds, guestScopeType, reviewData?.requirements]);

  const scopedPages = useMemo(() => {
    // scopedRequirements is the published list itself unless a requirement-scoped link narrowed it.
    return scopePagesToRequirements(reviewData?.pages ?? [], scopedRequirements, reviewData?.requirements ?? scopedRequirements);
  }, [reviewData?.pages, reviewData?.requirements, scopedRequirements]);

  const endpoints = reviewData?.endpoints ?? [];
  const pageDirectory = useMemo(
    () => buildPageDirectory(scopedPages, scopedRequirements, reviewData?.endpoints ?? [], filters),
    [scopedPages, scopedRequirements, reviewData?.endpoints, filters]
  );
  const firstDirectoryPage = pageDirectory[0]?.items[0]?.latest;
  const milestones = reviewData?.milestones ?? [];
  const contracts = reviewData?.contracts ?? [];
  const apiDocs = reviewData?.apiDocs ?? [];
  const updateRecords = reviewData?.updateRecords ?? [];
  const statusHistory = reviewData?.statusHistory ?? [];
  const activeSnapshot = reviewData?.activeSnapshot ?? null;

  // Guest links always present their scoped content in the expanded Page Directory view
  // (regardless of whether the link was scoped by versions or requirements).
  const guestViewMode: Exclude<ViewMode, 'home'> = 'pages';
  const effectiveViewMode: ViewMode = isGuest ? guestViewMode : viewMode;

  const filteringCurrentPages =
    filters.status !== 'all' || filters.endpointId !== 'all' || Boolean(filters.search.trim());
  useEffect(() => {
    if (effectiveViewMode !== 'pages' || !filteringCurrentPages || !firstDirectoryPage) return;
    if (selection.type === 'page' && pageDirectory.some(group => group.items.some(row => row.latest.id === selection.id))) return;
    setSelection({type:'page',id:firstDirectoryPage.id});
  }, [effectiveViewMode, filteringCurrentPages, firstDirectoryPage, pageDirectory, selection]);

  const { deepLinkNonce, urlRestored } = useReviewUrlState({
    authenticated,
    reviewData,
    isGuest,
    viewMode,
    setViewMode,
    selection,
    setSelection,
    versions,
    scopedRequirements,
    scopedPages,
    firstDirectoryPage,
    guestViewMode,
    effectiveViewMode,
  });
  const [revealNonce, setRevealNonce] = useState(0);
  const triggerSidebarReveal = useCallback(() => setRevealNonce(n => n + 1), []);
  const sidebarRevealNonce = deepLinkNonce + revealNonce;

  const {
    canViewPrd,
    canDownloadPrd,
    canViewStatusLogs,
    hideStatus,
    canChangeStatus,
    allowedReviewStatuses,
    allowedVersionStatuses,
    canUseDevPrompt,
    promptMode,
    canViewContracts,
    canViewDevIssues,
    watermarkText,
    authorName,
    authorRole,
  } = useReviewPermissions({ isGuest, authType, member, guest, reviewData });

  // Active entities
  const activePage = useMemo(() => {
    if (selection.type !== 'page') return null;
    return scopedPages.find(pg => pg.id === selection.id) ?? null;
  }, [scopedPages, selection]);

  const activeRequirement = useMemo(() => {
    if (selection.type === 'requirement') {
      return scopedRequirements.find(r => r.id === selection.id) ?? null;
    }
    if (activePage) {
      return scopedRequirements.find(r => r.id === activePage.requirementId) ?? null;
    }
    return null;
  }, [activePage, scopedRequirements, selection]);

  // Cross-page entity linkage bridge: listen to postMessage from prototype iframes
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data as {
        type?: string;
        pageCode?: string;
        href?: string;
        orderNo?: string;
      } | null;
      if (!msg || msg.type !== 'suria:navigate-page' || !activePage || !isCurrentPrototypeMessage(ev,activePage.id)) return;
      const code = (msg.pageCode ?? '').trim().toLowerCase();
      const href = (msg.href ?? '').trim().toLowerCase();
      const orderNo = (msg.orderNo ?? '').trim();


      if (
        activePage?.entries?.some(
          (e) =>
            e.file.toLowerCase() === href.split(/[?#]/)[0].replace(/^\.\//, '') ||
            e.code.toLowerCase() === code
        )
      )
        return;
      const siblings = scopedPages.filter((pg) => pg.requirementId === activePage?.requirementId);
      let target: ReviewPage | undefined;
      if (code) {
        target = siblings.find((pg) => (pg.code ?? '').trim().toLowerCase() === code);
      }
      if (!target && href) {
        target = siblings.find(
          (pg) =>
            (pg.entryFile && href.includes(pg.entryFile.toLowerCase())) ||
            (pg.code && href.includes(pg.code.toLowerCase()))
        );
      }
      if (!target && orderNo) {
        target =
          siblings.find((pg) => /订单详情|标准订单|订单列表/.test(pg.title)) ??
          siblings.find((pg) => /订单/.test(pg.title));
      }
      // v2.14.1: links may point to a page of another requirement — look across everything this reader
      // can see before giving up, and say so when the target is outside the shared scope.
      if (!target && code) {
        target = scopedPages.find((pg) => (pg.code ?? '').trim().toLowerCase() === code);
      }
      if (!target && href) {
        const file = href.split(/[?#]/)[0].replace(/^\.\//, '');
        target = scopedPages.find(
          (pg) => (pg.entryFile && file && pg.entryFile.toLowerCase() === file) || (pg.code && href.includes(pg.code.toLowerCase()))
        );
      }
      if (target) {
        setPageQueryParams(orderNo ? `?orderNo=${encodeURIComponent(orderNo)}` : '');
        setSelection({ type: 'page', id: target.id });
        showToast(orderNo ? `已关联跳转至 ${target.title}（单号 ${orderNo}）` : `已跳转至 ${target.title}`);
      } else if (code || (href && !/^(https?:|mailto:|tel:)/.test(href))) {
        showToast('目标页面不在当前可查看的范围内', 'err');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [scopedPages, activePage, showToast]);

  // Lazy-load single requirement PRD markdown on demand
  const [prdFailure, setPrdFailure] = useState('');
  const [prdAttempt, setPrdAttempt] = useState(0);

  useEffect(() => {
    if (!authenticated || !activeRequirement || !canViewPrd || selection.type !== 'requirement' ||
        new URLSearchParams(window.location.search).has('prd')) return;
    if (activeRequirement.previewMarkdown != null) return;
    setPrdFailure('');
    const reqId = activeRequirement.id;
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchReviewRequirementContent(project.id, reqId, { live: isInternalPreview });
        if (cancelled) return;
        setReviewData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            requirements: prev.requirements.map(r =>
              r.id === reqId
                ? {
                    ...r,
                    previewMarkdown: data.previewMarkdown ?? '',
                    previewSource: data.previewSource ?? r.previewSource,
                  }
                : r
            ),
          };
        });
      } catch (err) {
        if (!cancelled) setPrdFailure(err instanceof Error ? `PRD 读取失败：${err.message}` : 'PRD 读取失败');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeRequirement, authenticated, canViewPrd, project.id, selection.type, isInternalPreview, prdAttempt]);

  const activeEndpoint = useMemo(() => {
    const epId = activePage?.endpointId || activeRequirement?.endpointId;
    if (!epId) return null;
    return endpoints.find(e => e.id === epId) ?? null;
  }, [activePage?.endpointId, activeRequirement?.endpointId, endpoints]);

  const siblingPages = useMemo(() => {
    if (!activePage) return [];
    return scopedPages.filter(pg => pg.requirementId === activePage.requirementId);
  }, [activePage, scopedPages]);

  const relatedPageVersions = useMemo<RelatedPageVersion[]>(() => {
    if (!activePage) return [];
    const targetKey = normalizePageDedupeKey(activePage);
    const reqById = indexById(scopedRequirements);
    const matched = scopedPages.filter(
      pg =>
        (pg.endpointId ?? '__none__') === (activePage.endpointId ?? '__none__') &&
        normalizePageDedupeKey(pg) === targetKey
    );
    if (matched.length <= 1) return [];
    matched.sort((a, b) => comparePageVersionsDesc(a, b, reqById));
    return matched.map(pg => {
      const req = reqById.get(pg.requirementId);
      return {
        pageId: pg.id,
        requirementId: pg.requirementId,
        requirementCode: req?.code || '',
        requirementTitle: req?.title || '',
        code: pg.code,
        title: pg.title,
        entryFile: pg.entryFile,
        entries: pg.entries,
        updatedAt: pg.updatedAt || pg.confirmedAt || undefined,
        isCurrent: pg.id === activePage.id,
      };
    });
  }, [activePage, scopedPages, scopedRequirements]);

  const annotationsByPage = useMemo(() => {
    const groups = new Map<string, ReviewAnnotation[]>();
    for (const annotation of annotations) {
      for (const id of new Set([annotation.pageId, annotation.targetId])) {
        if (!id) continue;
        const list = groups.get(id);
        if (list) list.push(annotation);
        else groups.set(id, [annotation]);
      }
    }
    return groups;
  }, [annotations]);
  const pageAnnotations = activePage ? annotationsByPage.get(activePage.id) ?? [] : [];

  const drawerSelection: SelectionTarget | null = useMemo(() => {
    if (selection.type === 'page') return { type: 'page', id: selection.id };
    if (selection.type === 'requirement') return { type: 'requirement', id: selection.id };
    return null;
  }, [selection]);

  const drawerTargetTitle = useMemo(() => {
    if (selection.type === 'page' && activePage) return activePage.title;
    if (selection.type === 'requirement' && activeRequirement) return activeRequirement.title;
    return project.name;
  }, [activePage, activeRequirement, project.name, selection.type]);

  const drawerTargetCode = useMemo(() => {
    if (selection.type === 'page' && activePage) return activePage.code;
    if (selection.type === 'requirement' && activeRequirement) return activeRequirement.code;
    return undefined;
  }, [activePage, activeRequirement, selection.type]);

  // Navigation handlers
  const handleSwitchMode = (mode: ViewMode, nextSelection?: MainSelection) => {
    setViewMode(mode);
    setPinMode(false);
    setPendingPin(null);
    if (nextSelection) {
      setSelection(nextSelection);
      return;
    }
    if (mode === 'home') {
      setSelection({ type: 'home' });
    } else if (mode === 'version') {
      if (selection.type === 'home') {
        if (versions[0]) {
          setSelection({ type: 'version', versionId: versions[0].id });
        } else if (scopedRequirements[0]) {
          setSelection({ type: 'requirement', id: scopedRequirements[0].id, tab: 'overview' });
        }
      }
    } else if (mode === 'requirements') {
      if (selection.type === 'home' || selection.type === 'version') {
        if (scopedRequirements[0]) {
          setSelection({ type: 'requirement', id: scopedRequirements[0].id, tab: 'overview' });
        }
      }
    } else if (mode === 'pages') {
      const selectedGroup =
        selection.type === 'page'
          ? pageDirectory
              .flatMap((group) => group.items)
              .find((item) => item.allInstances.some((pg) => pg.id === selection.id))
          : undefined;
      const page = selectedGroup?.latest ?? firstDirectoryPage;
      if (page) setSelection({ type: 'page', id: page.id });
    }
  };

  const handleSelectTarget = (target: MainSelection) => {
    if (target.type === 'requirement' && target.tab === 'prd' && canViewPrd) return openPrdReader(target.id);
    setPinMode(false);
    setPendingPin(null);
    if (isGuest && target.type === 'home') {
      return;
    }
    setSelection(target);
    if (isGuest) {
      return;
    }
    if (target.type === 'home') {
      setViewMode('home');
    } else if (target.type === 'version' && viewMode === 'home') {
      setViewMode('version');
    } else if (target.type === 'requirement' && viewMode === 'home') {
      setViewMode('requirements');
    } else if (target.type === 'page' && viewMode === 'home') {
      setViewMode('pages');
    }
  };

  const { handleSelectStatus, handleConfirmStatusSync } = useReviewStatusChange({
    projectId: project.id,
    reviewData,
    setReviewData,
    authorName,
    showToast,
    statusMenu,
    setStatusMenu,
    pendingStatusSync,
    setPendingStatusSync,
    statusSyncSubmitting,
    setStatusSyncSubmitting,
  });

  const handleDownloadPrd = async (req: ReviewRequirement) => {
    if (!canDownloadPrd) return;
    let markdown=req.previewMarkdown;
    if(markdown===null) {
      try {
        markdown=(await fetchReviewRequirementContent(project.id, req.id, { live: isInternalPreview })).previewMarkdown ?? '';
      } catch(error) { showToast(error instanceof Error ? `无法读取 PRD：${error.message}` : '下载失败','err'); return; }
    }
    if(!markdown){showToast('暂无可下载的 PRD 正文');return;}
    saveTextFile(markdown, `${req.code || req.id}-${req.title}.md`, 'text/markdown;charset=utf-8');
    showToast('已开始下载 PRD 文档');
  };

  const handleCapturePin = (pin: PendingPin) => {
    setPendingPin(pin);
    setPinMode(false);
    setAnnotationsOpen(true);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    // Cached review data holds PRD/spec content: never leave it behind on a shared device.
    // Retire in-flight reads first, so none of them writes the cache back after it is cleared.
    reviewGeneration.current++;
    clearReviewCaches(project.id);
    clearTabDrafts();
    try {
      const logoutUrl =
        authType === 'workbench'
          ? '/api/auth/logout'
          : `/api/projects/${encodeURIComponent(project.id)}/review-logout`;
      await requestJson(logoutUrl, { method: 'POST' });
    } catch {
      // ignore
    } finally {
      setLoggingOut(false);
      if (window.location.search.includes('guest=')) {
        const cleanUrl = window.location.pathname;
        window.history.replaceState(null, '', cleanUrl);
      }
      await onRefreshContext();
    }
  };

  return {
    initialContext,
    onRefreshContext,
    project,
    authenticated,
    authType,
    member,
    guest,
    brandColor,
    reviewData,
    setReviewData,
    loading,
    setLoading,
    error,
    setError,
    loggingOut,
    setLoggingOut,
    isGuest,
    isInternalPreview,
    guestScopeType,
    guestScopeIds,
    viewMode,
    setViewMode,
    selection,
    setSelection,
    deepLinkNonce: sidebarRevealNonce,
    triggerSidebarReveal,
    filters,
    setFilters,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    // Comments and unsent drafts open only over data the server has confirmed for this viewer, so a
    // reload still answering cannot show the previous viewer's drafts before its viewer check.
    annotationsOpen: annotationsOpen && urlRestored && reviewData !== null,
    commentTargetUnavailable: Boolean(linkedCommentTarget && (linkedCommentTarget.type !== drawerSelection?.type ||
      ![drawerSelection?.id, drawerTargetCode].some(id => id?.toLowerCase() === linkedCommentTarget.id.toLowerCase()))),
    setAnnotationsOpen,
    notificationsOpen,
    setNotificationsOpen,
    unreadNotificationsCount,
    setUnreadNotificationsCount,
    agentGuideOpen,
    setAgentGuideOpen,
    pushModalOpen,
    setPushModalOpen,
    passwordModalOpen,
    setPasswordModalOpen,
    contractsOpen,
    setContractsOpen,
    devCollabOpen,
    setDevCollabOpen,
    quickJumpOpen,
    setQuickJumpOpen,
    specialSpecsOpen,
    setSpecialSpecsOpen,
    canEditSpec,
    logsModalTab,
    setLogsModalTab,
    toolsMenuOpen,
    setToolsMenuOpen,
    accountMenuOpen,
    setAccountMenuOpen,
    topbarMenuRef,
    pinMode,
    setPinMode,
    pendingPin,
    setPendingPin,
    annotations,
    setAnnotations,
    annotationCount,
    annotationsLoading, annotationsError, linkedAnnotation,
    statusMenu,
    setStatusMenu,
    pendingStatusSync,
    setPendingStatusSync,
    statusSyncSubmitting,
    setStatusSyncSubmitting,
    pageQueryParams,
    setPageQueryParams,
    showToast,
    reloadReviewData,
    prdFailure, retryPrd: () => setPrdAttempt(n => n + 1),
    fetchAnnotations,
    versions,
    scopedRequirements,
    scopedPages,
    endpoints,
    pageDirectory,
    firstDirectoryPage,
    milestones,
    contracts,
    apiDocs,
    updateRecords,
    statusHistory,
    activeSnapshot,
    guestViewMode,
    effectiveViewMode,
    filteringCurrentPages,
    canViewPrd,
    canDownloadPrd,
    canViewStatusLogs,
    hideStatus,
    canChangeStatus,
    allowedReviewStatuses,
    allowedVersionStatuses,
    canUseDevPrompt,
    promptMode,
    canViewContracts,
    canViewDevIssues,
    watermarkText,
    authorName,
    authorRole,
    activePage,
    activeRequirement,
    activeEndpoint,
    siblingPages,
    relatedPageVersions,
    pageAnnotations,
    drawerSelection,
    drawerTargetTitle,
    drawerTargetCode,
    handleSwitchMode,
    handleSelectTarget,
    handleSelectStatus,
    handleConfirmStatusSync,
    handleDownloadPrd,
    handleCapturePin,
    handleLogout,
  };
}

export type ReviewSiteModel = ReturnType<typeof useReviewSiteModel>;
