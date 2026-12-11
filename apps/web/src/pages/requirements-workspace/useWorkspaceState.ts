import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compareRequirementListOrder,
  gradePrdMarkdown,
  type DraftPair,
  type EndpointItem,
  type RequirementItem,
  type StatusItemConfig,
} from '@persim/shared';
import type { DraftLintResult } from '@persim/shared';
import { ApiError, api, type RequirementConsistencyResult } from '../../lib/api';
import { useViewport } from '../../hooks/useViewport';
import { useUnsavedChanges, useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { STATUS_META } from './RequirementFormModal';
import { DEFAULT_PAGE_HTML, type MilestoneWithContent, type PageWithOrder, type RequirementsWorkspacePageProps, type WorkspaceTab } from './types';
import { errorText } from '@persim/shared';

/** State, derived selections and loaders of the requirements workspace. */
export function useWorkspaceState({
  project,
  initialRequirementId, initialFlowId, initialFlowsTab, onSelect,
  initialPageId,
  onOpenIdeaWizard,
  onCreateWorkOrderForRequirement,
  onOpenPublish,
  onNotify,
  onProjectStatsChanged,
}: RequirementsWorkspacePageProps) {
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const { isMobile } = useViewport();

  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [endpointFilter, setEndpointFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedReqId, setSelectedReqId] = useState<string | null>(initialRequirementId ?? null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(
    Boolean(initialRequirementId || initialPageId)
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialPageId ? 'pages' : initialFlowsTab ? 'flows' : 'overview');

  // Quick create requirement inline
  const [creatingReq, setCreatingReq] = useState(false);
  const [newReqTitle, setNewReqTitle] = useState('');

  // PRD Draft + Milestones
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [prdDraft, setPrdDraft] = useState<DraftPair | null>(null);
  const [prdContent, setPrdContent] = useState('');
  const [prdNote, setPrdNote] = useState('');
  const [prdMilestones, setPrdMilestones] = useState<MilestoneWithContent[]>([]);
  const [prdEditorMode, setPrdEditorMode] = useState<'edit' | 'preview' | 'split'>('preview');
  const [savingPrd, setSavingPrd] = useState(false);
  const [confirmingPrd, setConfirmingPrd] = useState(false);

  // Pages (Prototypes)
  const [pages, setPages] = useState<PageWithOrder[]>([]);
  // v2.7.6: custom review statuses are written into the lifecycle column; label them from the
  // project status config instead of falling back to "草稿".
  const [customReqStatuses, setCustomReqStatuses] = useState<StatusItemConfig[]>([]);
  useEffect(() => {
    let cancelled = false;
    api
      .getProjectStatusConfigs(project.id)
      .then(res => {
        if (!cancelled) setCustomReqStatuses(res.statusConfigs.requirement ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [project.id]);
  const resolveReqStatus = useCallback(
    (status: string): { label: string; cls: string; colors?: { bgColor: string; textColor: string; borderColor: string } } => {
      const custom = customReqStatuses.find(it => it.key === status);
      if (custom) {
        return {
          label: custom.shortLabel || custom.label,
          cls: '',
          colors: { bgColor: custom.bgColor, textColor: custom.textColor, borderColor: custom.borderColor },
        };
      }
      const builtin = STATUS_META[status];
      if (builtin) return builtin;
      return { label: status || '待梳理', cls: 'bg-stone-100 text-stone-600' };
    },
    [customReqStatuses]
  );
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [createPageModalOpen, setCreatePageModalOpen] = useState(false);
  const [lineageModalOpen, setLineageModalOpen] = useState(false);
  const [menuPathsByEndpoint, setMenuPathsByEndpoint] = useState<Record<string, string[]>>({});
  const [pageDraft, setPageDraft] = useState<DraftPair | null>(null);
  const [pageHtml, setPageHtml] = useState('');
  const [pageMilestones, setPageMilestones] = useState<MilestoneWithContent[]>([]);
  const [reorderingPageId, setReorderingPageId] = useState<string | null>(null);
  const [savingPage, setSavingPage] = useState(false);
  const [confirmingPage, setConfirmingPage] = useState(false);

  // Edit/Create/Delete Requirement & Page, and Diff Modal
  const [createReqModalOpen, setCreateReqModalOpen] = useState(false);
  const [editReqModalOpen, setEditReqModalOpen] = useState(false);
  const [editReqAutoAiMode, setEditReqAutoAiMode] = useState<'fill_empty' | 'polish_all' | 'from_prd' | null>(null);
  const [deletingReq, setDeletingReq] = useState(false);
  const [editPageModalOpen, setEditPageModalOpen] = useState(false);
  const [deletingPage, setDeletingPage] = useState(false);
  const [diffModalKind, setDiffModalKind] = useState<null | 'prd' | 'page'>(null);

  // Auto-Lint feedback & Consistency Check Modal
  const [prdLintFeedback, setPrdLintFeedback] = useState<DraftLintResult | null>(null);
  const [pageLintFeedback, setPageLintFeedback] = useState<DraftLintResult | null>(null);
  const [consistencyModalOpen, setConsistencyModalOpen] = useState(false);
  const [consistencyLoading, setConsistencyLoading] = useState(false);
  const [consistencyResult, setConsistencyResult] = useState<RequirementConsistencyResult | null>(null);
  const [consistencyError, setConsistencyError] = useState<string | null>(null);

  // Batch Confirm All Milestones
  const [batchConfirmModalOpen, setBatchConfirmModalOpen] = useState(false);
  const [copyHumanizerOpen, setCopyHumanizerOpen] = useState(false);
  const [batchConfirmNote, setBatchConfirmNote] = useState('');
  const [batchConfirming, setBatchConfirming] = useState(false);
  // v2.14.x: what will be confirmed, as the server sees it; the confirm call echoes exactly this list back.
  const [batchChecklist, setBatchChecklist] = useState<import('@persim/shared').FinalizationItem[] | null>(null);
  const [batchArchitectureFindings, setBatchArchitectureFindings] = useState<import('@persim/shared').ArchitectureFinding[]>([]);
  const [batchChecklistError, setBatchChecklistError] = useState<string | null>(null);
  const [batchChangedIds, setBatchChangedIds] = useState<string[]>([]);
  const [batchPublishBanner, setBatchPublishBanner] = useState<{
    confirmedCount: number;
    skippedCount: number;
    publicDomain: string | null;
  } | null>(null);

  const sequence = useRef({ list: 0, req: 0, page: 0 });
  const [loadError, setLoadError] = useState({ list: '', req: '', page: '' });
  const [pageLoading, setPageLoading] = useState(false);
  const [conflict, setConflict] = useState<{ kind: 'req' | 'page'; id: string; latest: DraftPair } | null>(
    null
  );
  // Retain the original base revision with unsaved input across in-workspace navigation.
  const localEdits = useRef(new Map<string, { base: DraftPair; text: string; note: string }>());
  const [localEditCount, setLocalEditCount] = useState(0);
  useUnsavedChangesGuard(`requirements-workspace:${project.id}`, localEditCount > 0, '需求工作台未保存草稿');

  const refreshMenuPaths = useCallback(async () => {
    try {
      const res = await api.getMenuPaths(project.id);
      setMenuPathsByEndpoint(res.menuPathsByEndpoint ?? {});
    } catch {
      // non-fatal
    }
  }, [project.id]);

  const routeSelection = useRef({ initialRequirementId, initialPageId });
  routeSelection.current = { initialRequirementId, initialPageId };
  const loadList = useCallback(async () => {
    const request = ++sequence.current.list;
    setLoadError((e) => ({ ...e, list: '' }));
    setLoadingList(true);
    try {
      const [eps, reqs] = await Promise.all([
        api.listEndpoints(project.id),
        api.listRequirements(project.id),
      ]);
      if (request !== sequence.current.list) return;
      setEndpoints(eps);
      setRequirements(reqs);
      void refreshMenuPaths();
      setSelectedReqId((prev) => {
        if (prev && reqs.some((r) => r.id === prev)) return prev;
        const { initialRequirementId } = routeSelection.current;
        if (initialRequirementId && reqs.some((r) => r.id === initialRequirementId)) {
          return initialRequirementId;
        }
        return reqs[0]?.id ?? null;
      });
    } catch (error) {
      if (request === sequence.current.list)
        setLoadError((e) => ({ ...e, list: errorText(error, '需求列表读取失败') }));
    } finally {
      if (request === sequence.current.list) setLoadingList(false);
    }
  }, [project.id]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const lastFlowsRoute=useRef(initialFlowsTab);
  useEffect(() => {
    if (initialFlowsTab && !initialPageId) setActiveTab('flows');
    else if (lastFlowsRoute.current && !initialPageId) setActiveTab(tab=>tab==='flows'?'overview':tab);
    lastFlowsRoute.current=initialFlowsTab;
  }, [initialFlowsTab,initialPageId,initialFlowId]);
  const previousRoute = useRef({ initialRequirementId, initialPageId });
  useEffect(() => {
    if (initialRequirementId) {
      setSelectedReqId(initialRequirementId);
      setMobileDetailOpen(true);
    } else if (previousRoute.current.initialRequirementId) {
      setSelectedReqId(requirements[0]?.id ?? null);
      setMobileDetailOpen(false);
    }
    previousRoute.current.initialRequirementId = initialRequirementId;
  }, [initialRequirementId]);

  useEffect(() => {
    if (initialPageId) {
      setActiveTab('pages');
      setSelectedPageId(initialPageId);
      setMobileDetailOpen(true);
    } else if (previousRoute.current.initialPageId) {
      setActiveTab('overview');
    }
    previousRoute.current.initialPageId = initialPageId;
  }, [initialPageId]);

  const selectedReq = useMemo(
    () => requirements.find((r) => r.id === selectedReqId) ?? null,
    [requirements, selectedReqId]
  );

  const selectRequirement = async (id: string | null) => {
    if ((activeTab === 'overview' || activeTab === 'flows') && id !== selectedReqId && !await confirmLeaveIfDirty('切换需求')) return;
    setSelectedReqId(id);
    if (id) onSelect?.(id);
  };
  const selectTab = async (tab: WorkspaceTab) => {
    if ((activeTab === 'overview' || activeTab === 'flows') && tab !== activeTab && !await confirmLeaveIfDirty('切换标签')) return;
    setActiveTab(tab);
    if (!selectedReqId) return;
    if (tab === 'pages' && selectedPageId) onSelect?.(selectedReqId, selectedPageId);
    else if (tab==='flows') onSelect?.(selectedReqId,undefined,'flows');
    else if (initialPageId || initialFlowsTab) {
      previousRoute.current.initialPageId = undefined;
      onSelect?.(selectedReqId);
    }
  };
  const selectPage = (id: string | null, reqId = selectedReqId) => {
    setSelectedPageId(id);
    if (reqId) onSelect?.(reqId, id ?? undefined);
  };

  const currentSelection = useRef({ req: selectedReqId, page: selectedPageId });
  currentSelection.current = { req: selectedReqId, page: selectedPageId };
  const loadedEditor = useRef({ req: '', page: '' });

  function editText(kind: 'req' | 'page', text: string, note = '') {
    const id = currentSelection.current[kind];
    const draft = kind === 'req' ? prdDraft : pageDraft;
    if (!id || loadedEditor.current[kind] !== id || !draft) return;
    const key = kind + ':' + id;
    if (text === (draft.current?.content ?? (kind === 'page' ? DEFAULT_PAGE_HTML : '')) && !note)
      localEdits.current.delete(key);
    else localEdits.current.set(key, { base: draft, text, note });
    setLocalEditCount(localEdits.current.size);
    if (kind === 'req') {
      setPrdContent(text);
      setPrdNote(note);
    } else setPageHtml(text);
  }

  function acknowledgeSave(kind: 'req' | 'page', id: string, sent: string, saved: DraftPair) {
    const key = kind + ':' + id;
    const edit = localEdits.current.get(key);
    if (edit?.text === sent) localEdits.current.delete(key);
    else if (edit) edit.base = saved;
    setLocalEditCount(localEdits.current.size);
  }

  async function reportWriteError(error: unknown, kind: 'req' | 'page', id: string, fallback: string) {
    if (currentSelection.current[kind] !== id) return;
    if (error instanceof ApiError && error.status === 409) {
      try {
        const latest = await api.getDraft(kind === 'req' ? 'requirement_prd' : 'page_html', id);
        if (currentSelection.current[kind] === id) setConflict({ kind, id, latest });
      } catch {
        // Keep the local buffer and the old base. A later retry can load the conflict.
      }
    }
    onNotify(errorText(error, fallback), 'error');
  }

  // Load selected requirement's PRD draft, milestones, and pages
  const loadRequirementWorkspace = useCallback(
    async (reqId: string) => {
      if (currentSelection.current.req !== reqId) return;
      const request = ++sequence.current.req;
      loadedEditor.current.req = '';
      setLoadError((e) => ({ ...e, req: '' }));
      setLoadingWorkspace(true);
      try {
        const [draft, ms, pageList] = await Promise.all([
          api.getDraft('requirement_prd', reqId),
          api.listMilestones('requirement_prd', reqId),
          api.listPages(reqId)
        ]);
        if (request !== sequence.current.req || currentSelection.current.req !== reqId) return;
        loadedEditor.current.req = reqId;
        const edit = localEdits.current.get('req:' + reqId);
        setPrdDraft(edit?.base ?? draft);
        setPrdContent(edit?.text ?? draft.current?.content ?? '');
        setPrdNote(edit?.note ?? '');
        setPrdMilestones(Array.isArray(ms) ? ms : []);
        const safePages = Array.isArray(pageList) ? pageList : [];
        setPages(safePages);
        setSelectedPageId((prev) => {
          if (prev && safePages.some((p) => p.id === prev)) return prev;
          const { initialPageId } = routeSelection.current;
          if (initialPageId && safePages.some((p) => p.id === initialPageId)) return initialPageId;
          return safePages[0]?.id ?? null;
        });
      } catch (error) {
        if (request === sequence.current.req && currentSelection.current.req === reqId)
          setLoadError((e) => ({ ...e, req: errorText(error, '需求内容读取失败') }));
      } finally {
        if (request === sequence.current.req && currentSelection.current.req === reqId)
          setLoadingWorkspace(false);
      }
    },
    []
  );

  useEffect(() => {
    setConflict(null);
    setBatchPublishBanner(null);
    setPrdLintFeedback(null);
    setConsistencyResult(null);
    setConsistencyError(null);
    if (!selectedReqId) {
      setPrdDraft(null);
      setPrdContent('');
      setPrdMilestones([]);
      setPages([]);
      setSelectedPageId(null);
      return;
    }
    void loadRequirementWorkspace(selectedReqId);
  }, [selectedReqId, loadRequirementWorkspace]);

  // Load selected page's HTML draft & milestones
  const loadPageWorkspace = useCallback(async (pageId: string) => {
    const reqId = currentSelection.current.req;
    if (currentSelection.current.page !== pageId) return;
    const request = ++sequence.current.page;
    const current = () =>
      request === sequence.current.page &&
      currentSelection.current.page === pageId &&
      currentSelection.current.req === reqId;
    loadedEditor.current.page = '';
    setPageLoading(true);
    setLoadError((e) => ({ ...e, page: '' }));
    try {
      const [draft, ms] = await Promise.all([
        api.getDraft('page_html', pageId),
        api.listMilestones('page_html', pageId)
      ]);
      if (!current()) return;
      loadedEditor.current.page = pageId;
      const edit = localEdits.current.get('page:' + pageId);
      setPageDraft(edit?.base ?? draft);
      setPageHtml(edit?.text ?? draft.current?.content ?? DEFAULT_PAGE_HTML);
      setPageMilestones(ms);
    } catch (error) {
      if (current())
        setLoadError((e) => ({ ...e, page: errorText(error, '页面内容读取失败') }));
    } finally {
      if (current()) setPageLoading(false);
    }
  }, []);

  useEffect(() => {
    setConflict(c=>c?.kind==='page'? null:c);
    setPageLintFeedback(null);
    if (!selectedPageId) {
      setPageDraft(null);
      setPageHtml('');
      setPageMilestones([]);
      return;
    }
    void loadPageWorkspace(selectedPageId);
  }, [selectedPageId, loadPageWorkspace]);

  const filteredRequirements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requirements.filter((r) => {
      if (endpointFilter !== 'all') {
        const epIds =
          r.endpointIds && r.endpointIds.length > 0
            ? r.endpointIds
            : r.endpointId
              ? [r.endpointId]
              : [];
        if (!epIds.includes(endpointFilter)) return false;
      }
      if (statusFilter !== 'all') {
        const effectiveStatus = r.reviewStatus || r.status;
        if (effectiveStatus !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        (r.title || '').toLowerCase().includes(q) ||
        (r.code || '').toLowerCase().includes(q) ||
        (r.summary || '').toLowerCase().includes(q)
      );
    }).sort(compareRequirementListOrder);
  }, [requirements, endpointFilter, statusFilter, searchQuery]);

  // Live CPO 9-State Grading (instant client-side via @persim/shared)
  const prdGrade = useMemo(() => gradePrdMarkdown(prdContent), [prdContent]);

  const selectedPage = useMemo(
    () => pages.find((p) => p.id === selectedPageId && p.requirementId === selectedReqId) ?? null,
    [pages, selectedPageId, selectedReqId]
  );

  return {
    project, initialRequirementId, initialPageId, initialFlowId, onSelect, onOpenIdeaWizard, onCreateWorkOrderForRequirement, onOpenPublish,
    onNotify, onProjectStatsChanged, endpoints, setEndpoints, requirements, setRequirements,
    loadingList, setLoadingList, endpointFilter, setEndpointFilter, statusFilter, setStatusFilter,
    searchQuery, setSearchQuery, selectedReqId, setSelectedReqId: selectRequirement, mobileDetailOpen,
    setMobileDetailOpen, activeTab, setActiveTab, selectTab, creatingReq, setCreatingReq, newReqTitle,
    setNewReqTitle, loadingWorkspace, setLoadingWorkspace, prdDraft, setPrdDraft, prdContent,
    setPrdContent, prdNote, setPrdNote, prdMilestones, setPrdMilestones, prdEditorMode,
    setPrdEditorMode, savingPrd, setSavingPrd, confirmingPrd, setConfirmingPrd, pages, setPages,
    customReqStatuses, setCustomReqStatuses, selectedPageId, setSelectedPageId: selectPage,
    createPageModalOpen, setCreatePageModalOpen, lineageModalOpen,
    setLineageModalOpen, menuPathsByEndpoint, setMenuPathsByEndpoint, pageDraft, setPageDraft,
    pageHtml, setPageHtml, pageMilestones, setPageMilestones, reorderingPageId,
    setReorderingPageId, savingPage, setSavingPage, confirmingPage, setConfirmingPage,
    createReqModalOpen, setCreateReqModalOpen, editReqModalOpen, setEditReqModalOpen,
    editReqAutoAiMode, setEditReqAutoAiMode, deletingReq, setDeletingReq, editPageModalOpen,
    setEditPageModalOpen, deletingPage, setDeletingPage, diffModalKind, setDiffModalKind,
    prdLintFeedback, setPrdLintFeedback, pageLintFeedback, setPageLintFeedback, consistencyModalOpen,
    setConsistencyModalOpen, consistencyLoading, setConsistencyLoading, consistencyResult,
    setConsistencyResult, consistencyError, setConsistencyError, batchConfirmModalOpen,
    setBatchConfirmModalOpen, copyHumanizerOpen,
    setCopyHumanizerOpen, batchConfirmNote, setBatchConfirmNote, batchConfirming, setBatchConfirming,
    batchChecklist, setBatchChecklist, batchArchitectureFindings, setBatchArchitectureFindings, batchChecklistError, setBatchChecklistError, batchChangedIds, setBatchChangedIds,
    batchPublishBanner, setBatchPublishBanner, loadError, setLoadError, pageLoading, setPageLoading,
    conflict, setConflict, isMobile, resolveReqStatus, sequence, localEdits, refreshMenuPaths,
    loadList, selectedReq, currentSelection, loadedEditor, loadRequirementWorkspace, loadPageWorkspace,
    filteredRequirements, prdGrade, selectedPage, editText,
    acknowledgeSave, reportWriteError,
  };
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>;
