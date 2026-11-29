import { visibleSearchText } from '@persim/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EndpointItem, PageItem, RequirementItem } from '@persim/shared';
import {
  api, ApiError,
  type AnnotationItem,
  type WorkOrderBriefResult,
  type WorkOrderCommentItem,
  type WorkOrderItem,
} from '../../lib/api';
import { matchesStatusFilter, type ListStatusFilter } from './WorkOrderListView';
import type { DetailWorkspaceTab, WorkOrdersPageProps } from './types';

/** Data, selection, preview and form state of the AI work-order (协作工单) page, plus its loaders. */
export function useWorkOrdersState({
  project,
  initialWorkOrderId,
  openCreateOnMount,
  createForRequirementId,
  createForPageId,
  onOpenRequirementWorkspace,
  onNotify,
  onProjectStatsChanged,
  currentUserName,
}: WorkOrdersPageProps) {
  const [workOrders, setWorkOrders] = useState<WorkOrderItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [allPages, setAllPages] = useState<PageItem[]>([]);
  const [loading, setLoading] = useState(true);

  // List vs Detail View routing state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ListStatusFilter>('all');
  const [activeDetailId, setActiveDetailId] = useState<string | null>(initialWorkOrderId ?? null);

  // Detail workspace layout state
  const [detailTab, setDetailTab] = useState<DetailWorkspaceTab>('discussion');

  // New work order modal
  const [createModalOpen, setCreateModalOpen] = useState(
    Boolean(openCreateOnMount || createForRequirementId)
  );
  const [autoConfirmOnAccept, setAutoConfirmOnAccept] = useState(true);

  useEffect(() => {
    if (initialWorkOrderId) {
      setActiveDetailId(initialWorkOrderId);
    }
  }, [initialWorkOrderId]);

  // v2.7.14: keep the open detail in the URL (?wo=) so refresh / shared links reopen it.
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (activeDetailId) url.searchParams.set('wo', activeDetailId);
      else url.searchParams.delete('wo');
      const next = `${url.pathname}${url.search}${url.hash}`;
      if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(window.history.state, '', next);
      }
    } catch {
      /* non-browser environment */
    }
  }, [activeDetailId]);

  useEffect(() => {
    if (openCreateOnMount || createForRequirementId) {
      setCreateModalOpen(true);
    }
  }, [openCreateOnMount, createForRequirementId]);

  // Target page and annotations
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [loadingAnnotations, setLoadingAnnotations] = useState(false);
  // Which order's annotations are actually loaded: until then "no open pins" is unknown, not zero.
  const [annotationsLoadedFor, setAnnotationsLoadedFor] = useState<string | null>(null);
  const [activePinId, setActivePinId] = useState<string | null>(null);

  // Linked Requirement PRD draft
  const [prdContent, setPrdContent] = useState<string>('');
  const [prdUpdatedAt, setPrdUpdatedAt] = useState<string | null>(null);
  const [loadingPrd, setLoadingPrd] = useState(false);

  const [convertingAnnotations, setConvertingAnnotations] = useState(false);

  // Rework / Accept / Status / Delete actions
  const [reworkModalOpen, setReworkModalOpen] = useState(false);
  const [reworkNote, setReworkNote] = useState('');
  const [reworkBusy, setReworkBusy] = useState(false);
  const [acceptBusy, setAcceptBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState(false);

  // Work order comments timeline
  const [comments, setComments] = useState<WorkOrderCommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(currentUserName || '产品经理');
  const [submittingComment, setSubmittingComment] = useState(false);

  // Dynamic AI Handoff Brief (copy + preview modal)
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefCopied, setBriefCopied] = useState(false);
  const [briefPreviewOpen, setBriefPreviewOpen] = useState(false);
  const [briefPreviewMode, setBriefPreviewMode] = useState<'relay' | 'full'>('full');
  const [briefData, setBriefData] = useState<WorkOrderBriefResult | null>(null);
  const [stageActionBusy, setStageActionBusy] = useState<string | null>(null);

  // Batch Accept awaiting_review work orders
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchAccepting, setBatchAccepting] = useState(false);

  // Rescope modal
  const [rescopeModalOpen, setRescopeModalOpen] = useState(false);
  const [rescopeTitle, setRescopeTitle] = useState('');
  const [rescopeGoal, setRescopeGoal] = useState('');
  const [rescopeKeepPageIds, setRescopeKeepPageIds] = useState<string[]>([]);
  const [rescopeReason, setRescopeReason] = useState('');
  // v2.14.x: the page set and its revision as the dialog opened; the server rejects the save if either moved.
  const [rescopeRevision, setRescopeRevision] = useState<string | null>(null);
  const [rescopePages, setRescopePages] = useState<Array<{ id: string; code: string; title: string }>>([]);
  const [rescopeBusy, setRescopeBusy] = useState(false);

  // Capture Lesson modal
  const [lessonModalOpen, setLessonModalOpen] = useState(false);
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonCategory, setLessonCategory] = useState('workflow');
  const [lessonSummary, setLessonSummary] = useState('');
  const [lessonBusy, setLessonBusy] = useState(false);

  const [loadStatus, setLoadStatus] = useState<'unloaded' | 'ready' | 'failed'>('unloaded');
  const requestId = useRef(0);
  const notify = useRef(onNotify);
  useEffect(() => { notify.current = onNotify; }, [onNotify]);
  const loadData = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);

    // Fire auxiliary metadata reads in parallel without blocking primary work-order list rendering
    const auxPromise = Promise.allSettled([
      api.listRequirements(project.id),
      api.listEndpoints(project.id),
      api.listProjectPages(project.id),
    ]);

    let ordersOk = false;
    try {
      const orders = await api.listWorkOrders(project.id);
      if (current !== requestId.current) return;
      ordersOk = true;
      setWorkOrders(orders);
      setLoadStatus('ready');
      setActiveDetailId(prev => orders.some(o => o.id === prev) ? prev : null);
    } catch (error) {
      if (current !== requestId.current) return;
      setLoadStatus('failed');
      notify.current(error instanceof Error ? error.message : '工单列表加载失败', 'error');
    } finally {
      if (current === requestId.current) setLoading(false);
    }

    const [reqsRes, epsRes, pagesRes] = await auxPromise;
    if (current !== requestId.current) return;
    const auxFailure = [reqsRes, epsRes, pagesRes].find(
      (r): r is PromiseRejectedResult => r.status === 'rejected'
    );
    if (reqsRes.status === 'fulfilled') setRequirements(reqsRes.value);
    if (epsRes.status === 'fulfilled') setEndpoints(epsRes.value);
    if (pagesRes.status === 'fulfilled') setAllPages(pagesRes.value);
    if (ordersOk && auxFailure) {
      setLoadStatus('failed');
      notify.current(
        auxFailure.reason instanceof Error ? auxFailure.reason.message : '工单辅助数据加载失败',
        'error'
      );
    }
  }, [project.id]);

  useEffect(() => {
    setLoadStatus('unloaded');
    setWorkOrders([]);
    setRequirements([]);
    setEndpoints([]);
    setAllPages([]);
    void loadData();
    return () => { ++requestId.current; };
  }, [loadData]);

  // Escape key closes topmost open modal/overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lessonModalOpen && !lessonBusy) {
        setLessonModalOpen(false);
      } else if (rescopeModalOpen && !rescopeBusy) {
        setRescopeModalOpen(false);
      } else if (reworkModalOpen && !reworkBusy) {
        setReworkModalOpen(false);
      } else if (briefPreviewOpen) {
        setBriefPreviewOpen(false);
      } else if (createModalOpen) {
        setCreateModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    lessonModalOpen,
    lessonBusy,
    rescopeModalOpen,
    rescopeBusy,
    reworkModalOpen,
    reworkBusy,
    briefPreviewOpen,
    createModalOpen,
  ]);

  const selectedOrder = useMemo(
    () => workOrders.find((w) => w.id === activeDetailId) ?? null,
    [workOrders, activeDetailId]
  );

  const linkedRequirement = useMemo(
    () =>
      selectedOrder?.requirementId
        ? requirements.find((r) => r.id === selectedOrder.requirementId) ?? null
        : null,
    [selectedOrder, requirements]
  );

  // v2.7.14: the stage only offers pages this order is about (its page, its requirement's pages
  // and pages it delivered). Falling back to the project's first page let PMs pin annotations on
  // an unrelated requirement's page. Orders with no target at all may still browse every page.
  const stagePages = useMemo(() => {
    if (!selectedOrder) return [];
    const ids = new Set<string>();
    if (selectedOrder.pageId) ids.add(selectedOrder.pageId);
    for (const output of selectedOrder.pipeline?.outputs ?? []) {
      if (output.type === 'page') ids.add(output.id);
    }
    return allPages.filter(
      (p) => ids.has(p.id) || (selectedOrder.requirementId && p.requirementId === selectedOrder.requirementId)
    );
  }, [selectedOrder, allPages]);

  // Reset order-specific UI state ONLY when switching project or work order (not when auxiliary page metadata arrives)
  useEffect(() => {
    setActivePinId(null);
    setBriefData(null);
    setBriefCopied(false);
    setDetailTab('discussion');
  }, [project.id, selectedOrder?.id]);

  // Reconcile selectedPageId separately when eligible stage pages change, preserving any still-valid selection
  useEffect(() => {
    if (!selectedOrder) return;
    setSelectedPageId((prev) => {
      if (prev && stagePages.some((p) => p.id === prev)) return prev;
      if (selectedOrder.pageId && stagePages.some((p) => p.id === selectedOrder.pageId)) {
        return selectedOrder.pageId;
      }
      return stagePages[0]?.id ?? '';
    });
  }, [selectedOrder?.id, selectedOrder?.pageId, stagePages]);

  // Load PRD draft for linked requirement
  useEffect(() => {
    const reqId = selectedOrder?.requirementId;
    if (!activeDetailId || !reqId) {
      setPrdContent('');
      setPrdUpdatedAt(null);
      return;
    }
    let cancelled = false;
    setLoadingPrd(true);
    api
      .getDraft('requirement_prd', reqId)
      .then((draft) => {
        if (!cancelled) {
          setPrdContent(draft?.current?.content ?? '');
          setPrdUpdatedAt(draft?.current?.updatedAt ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPrdContent('');
          setPrdUpdatedAt(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPrd(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDetailId, selectedOrder?.requirementId]);

  // v2.14.1: each load is numbered; only the latest one for the order on screen may write state, so a slow
  // response for order A can never land on order B (or overwrite a newer refresh of the same order).
  const annotationsSeqRef = useRef(0);
  const commentsSeqRef = useRef(0);
  const annotationsOrderRef = useRef<string | null>(null);
  const commentsOrderRef = useRef<string | null>(null);
  // The order on screen right now; a callback captured for another order (e.g. an action that finishes
  // after the person moved on) must not load or write anything.
  const activeOrderIdRef = useRef<string | null>(null);
  activeOrderIdRef.current = selectedOrder?.id ?? null;

  // Load ALL annotations for selected work order & its target requirement across all pages
  const loadAnnotations = useCallback(async () => {
    if ((selectedOrder?.id ?? null) !== activeOrderIdRef.current) return;
    const seq = ++annotationsSeqRef.current;
    if (!selectedOrder) {
      setAnnotations([]);
      return;
    }
    if (annotationsOrderRef.current !== selectedOrder.id) {
      annotationsOrderRef.current = selectedOrder.id;
      setAnnotations([]);
    }
    setLoadingAnnotations(true);
    try {
      const list = await api
        .listAnnotations({
          projectId: project.id,
          workOrderId: selectedOrder.id,
          requirementId: selectedOrder.requirementId || undefined,
          includeUnassigned: true,
        })
        .catch((error) => error instanceof ApiError && [401,403,404].includes(error.status) ? [] : null);
      if (seq !== annotationsSeqRef.current) return;
      // A failed refresh keeps the last good list instead of blanking it.
      if (list) {
        setAnnotations(list);
        setAnnotationsLoadedFor(selectedOrder.id);
      }
    } finally {
      if (seq === annotationsSeqRef.current) setLoadingAnnotations(false);
    }
  }, [project.id, selectedOrder]);

  useEffect(() => {
    void loadAnnotations();
  }, [loadAnnotations]);

  const loadComments = useCallback(async () => {
    if ((selectedOrder?.id ?? null) !== activeOrderIdRef.current) return;
    const seq = ++commentsSeqRef.current;
    if (!selectedOrder) {
      setComments([]);
      return;
    }
    if (commentsOrderRef.current !== selectedOrder.id) {
      commentsOrderRef.current = selectedOrder.id;
      setComments([]);
    }
    setLoadingComments(true);
    try {
      const list = await api.listWorkOrderComments(selectedOrder.id).catch(() => null);
      if (seq !== commentsSeqRef.current) return;
      if (list) setComments(list);
    } finally {
      if (seq === commentsSeqRef.current) setLoadingComments(false);
    }
  }, [selectedOrder]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workOrders.filter((w) => {
      if (!matchesStatusFilter(w.status, statusFilter)) return false;
      if (!q) return true;
      return (
        w.title.toLowerCase().includes(q) ||
        // The list shows the title and the first non-empty goal / brief / description as plain text;
        // searching for what is on screen must find them too.
        visibleSearchText(w.title).includes(q.replace(/\s+/g, ' ')) ||
        visibleSearchText(w.goal, w.brief, w.description).includes(q.replace(/\s+/g, ' ')) ||
        (w.code ?? '').toLowerCase().includes(q) ||
        (w.goal ?? '').toLowerCase().includes(q) ||
        (w.brief ?? '').toLowerCase().includes(q) ||
        (w.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [workOrders, searchQuery, statusFilter]);

  const openAnnotations = useMemo(
    () => annotations.filter((a) => a.status === 'open'),
    [annotations]
  );

  const awaitingReviewOrders = useMemo(
    () => workOrders.filter((w) => w.status === 'awaiting_review' || w.status === 'submitted'),
    [workOrders]
  );

  // v2.14.1: deliverables = the requirement's pages plus the order's own target page and every page it
  // produced (cross-requirement outputs and orders without a requirement used to show "no pages yet").
  const selectedOrderReqPages = stagePages;

  useEffect(() => {
    const validIds = new Set(awaitingReviewOrders.map((w) => w.id));
    setSelectedBatchIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [awaitingReviewOrders]);

  const toggleBatchSelect = (id: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return {
    activeOrderIdRef,
    project, initialWorkOrderId, createForRequirementId, createForPageId, onOpenRequirementWorkspace,
    onNotify, onProjectStatsChanged, workOrders, setWorkOrders, requirements, setRequirements,
    endpoints, setEndpoints, allPages, setAllPages, stagePages, loadStatus, loading, setLoading, searchQuery, setSearchQuery,
    statusFilter, setStatusFilter, activeDetailId, setActiveDetailId, detailTab, setDetailTab,
    createModalOpen, setCreateModalOpen, autoConfirmOnAccept, setAutoConfirmOnAccept, selectedPageId, setSelectedPageId,
    annotations, setAnnotations, loadingAnnotations, setLoadingAnnotations, annotationsLoadedFor, activePinId, setActivePinId,
    prdContent, setPrdContent, prdUpdatedAt, setPrdUpdatedAt, loadingPrd,
    setLoadingPrd, convertingAnnotations, setConvertingAnnotations, reworkModalOpen, setReworkModalOpen, reworkNote, setReworkNote,
    reworkBusy, setReworkBusy, acceptBusy, setAcceptBusy, statusBusy, setStatusBusy, deletingOrder,
    setDeletingOrder, comments, setComments, loadingComments, setLoadingComments, commentText,
    setCommentText, commentAuthor, setCommentAuthor, submittingComment, setSubmittingComment,
    signedInName: currentUserName ?? null,
    briefBusy, setBriefBusy, briefCopied, setBriefCopied, briefPreviewOpen, setBriefPreviewOpen,
    briefPreviewMode, setBriefPreviewMode, briefData, setBriefData, stageActionBusy,
    setStageActionBusy, selectedBatchIds, setSelectedBatchIds, batchAccepting, setBatchAccepting,
    rescopeModalOpen, setRescopeModalOpen, rescopeTitle, setRescopeTitle, rescopeGoal, setRescopeGoal,
    rescopeKeepPageIds, setRescopeKeepPageIds, rescopeReason, setRescopeReason, rescopeBusy,
    rescopeRevision, setRescopeRevision, rescopePages, setRescopePages,
    setRescopeBusy, lessonModalOpen, setLessonModalOpen, lessonTitle, setLessonTitle, lessonCategory,
    setLessonCategory, lessonSummary, setLessonSummary, lessonBusy, setLessonBusy, loadData,
    selectedOrder, linkedRequirement, loadAnnotations, loadComments, filteredOrders, openAnnotations,
    awaitingReviewOrders, selectedOrderReqPages, toggleBatchSelect,
  };
}

export type WorkOrdersState = ReturnType<typeof useWorkOrdersState>;
