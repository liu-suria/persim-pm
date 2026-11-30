import { getDisplayAnchorText } from './prd-reader-helpers';
import { openPrdReader } from './prdLink';
import { AnnotationClusterPanel } from './AnnotationClusterPanel';
import { AnnotationCommentThread } from './AnnotationCommentThread';
import { AnnotationComposerForm } from './AnnotationComposerForm';
import {
  visibleReviewAnnotations, ANNOTATION_CATEGORIES,
  matchesSelection, postReviewReply, prototypePinScope,
  normalizeReviewAnnotation,
  type AnnotationCategory,
} from './annotation-utils';
import { formatMonthDayTime } from '../lib/format';

export { normalizeReviewAnnotation } from './annotation-utils';
import { type Dispatch, type SetStateAction, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  FileText,
  Globe,
  Layers,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useReviewStatusConfig } from './statusConfig';
import type {
  MainSelection,
  PendingPin,
  ReviewAnnotation,
  ReviewAnnotationComment,
  ReviewPage,
  ReviewRequirement,
  SelectionTarget,
} from './types';

import { useLinkedItemFocus } from '../lib/focus-linked-item';

interface AnnotationDrawerProps {
  linkedId?: string;
  canViewPrd: boolean;
  targetUnavailable: boolean;
  open: boolean;
  onClose: () => void;
  projectId: string;
  brandColor: string;
  selection: SelectionTarget | null;
  targetTitle: string;
  targetCode?: string;
  requirements?: ReviewRequirement[];
  pages?: ReviewPage[];
  isGuest?: boolean;
  defaultAuthorName: string;
  authorRole: string;
  activeSnapshot?: { id: string; versionLabel: string } | null;
  pendingPin?: PendingPin | null;
  onClearPendingPin?: () => void;
  annotations: ReviewAnnotation[];
  setAnnotations: Dispatch<SetStateAction<ReviewAnnotation[]>>;
  fetchAnnotations: () => Promise<void>;
  loading: boolean;
  error: string;
  onSelectTarget?: (target: MainSelection, entryScope?: string) => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

const formatTime = formatMonthDayTime;

function renderStatusPill(status: string) {
  if (status === 'resolved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <CheckCircle2 className="h-3 w-3" />
        已完成
      </span>
    );
  }
  if (status === 'dismissed') {
    return (
      <span className="inline-flex items-center rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500">
        已忽略
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
      <Clock className="h-3 w-3" />
      待处理
    </span>
  );
}

export function AnnotationDrawer({
  open,
  onClose,
  projectId,
  brandColor,
  selection,
  targetTitle,
  targetCode,
  requirements = [],
  pages = [],
  isGuest = false,
  defaultAuthorName,
  authorRole,
  activeSnapshot,
  pendingPin,
  onClearPendingPin,
  annotations, setAnnotations, fetchAnnotations, loading, error, linkedId, canViewPrd, targetUnavailable,
  onSelectTarget,
  onNotify,
}: AnnotationDrawerProps) {
  const focus = useLinkedItemFocus();
  const { dictionaries } = useReviewStatusConfig();
  const categoryItems = useMemo(() => {
    const custom = dictionaries?.annotationCategories?.filter(c => c.enabled !== false);
    if (custom && custom.length > 0) {
      return custom.map(c => ({
        id: c.key as AnnotationCategory,
        label: c.label,
        bgColor: c.bgColor,
        textColor: c.textColor,
        borderColor: c.borderColor,
        activeClass: '',
      }));
    }
    return ANNOTATION_CATEGORIES.map(c => ({
      ...c,
      bgColor: undefined as string | undefined,
      textColor: undefined as string | undefined,
      borderColor: undefined as string | undefined,
    }));
  }, [dictionaries?.annotationCategories]);
  // Scope & status filters (global by default)
  // v2.13: opened from a page or requirement → start on that item's comments; from home → all.
  const [scopeTab, setScopeTab] = useState<'all' | 'current'>(() =>
    selection && (selection.type === 'page' || selection.type === 'requirement') ? 'current' : 'all'
  );
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'all'>('all');

  useEffect(() => {
    if (open && linkedId) { setScopeTab('all'); setStatusFilter('all'); }
  }, [open, linkedId]);

  // Create form
  const [authorName, setAuthorName] = useState(defaultAuthorName);
  const [category, setCategory] = useState<AnnotationCategory>('feedback');
  const draftKey = pendingPin ? `page:${pendingPin.pageId}` : selection ? `${selection.type}:${selection.id}` : 'project';
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const content = drafts[draftKey] ?? '';
  const latestDraft = useRef({ draftKey, content, category, pendingPin });
  useLayoutEffect(() => { latestDraft.current = { draftKey, content, category, pendingPin }; }, [draftKey, content, category, pendingPin]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Edit / delete / status mutation state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Threaded comments state
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setAuthorName(prev => (prev.trim() ? prev : defaultAuthorName));
  }, [defaultAuthorName]);

  // If user drops a pin on canvas, switch to current tab so they see context clearly
  useEffect(() => {
    if (pendingPin && selection) {
      setScopeTab('current');
    }
  }, [pendingPin, selection]);

  const pageMap = useMemo(() => {
    const m = new Map<string, ReviewPage>();
    for (const p of pages) m.set(p.id, p);
    return m;
  }, [pages]);

  const reqMap = useMemo(() => {
    const m = new Map<string, ReviewRequirement>();
    for (const r of requirements) m.set(r.id, r);
    return m;
  }, [requirements]);

  // Canvas pins only belong to currently selected page
  const currentTargetAnnotations = useMemo(
    () => (selection ? annotations.filter(a => matchesSelection(a, selection)) : []),
    [annotations, selection]
  );

  // Global open annotations count for topbar badge
  const globalOpenCount = useMemo(
    () => annotations.filter(a => a.status === 'open').length,
    [annotations]
  );

  const scopeFiltered = useMemo(() => {
    if (scopeTab === 'current' && selection) {
      return currentTargetAnnotations;
    }
    return annotations;
  }, [annotations, currentTargetAnnotations, scopeTab, selection]);

  const visibleAnnotations = useMemo(
    () => visibleReviewAnnotations(scopeFiltered, statusFilter),
    [scopeFiltered, statusFilter]
  );

  const resolveAnnotationTarget = (ann: ReviewAnnotation): {
    label: string;
    kind: 'page' | 'requirement' | 'project';
    navTarget: MainSelection | null;
  } => {
    if (ann.pageId) {
      const pg = pageMap.get(ann.pageId);
      return {
        label: pg ? `${pg.code} · ${pg.title}` : `页面 ${ann.pageId}`,
        kind: 'page',
        navTarget: { type: 'page', id: ann.pageId },
      };
    }
    const cleanAnchor = (ann.anchorText ?? '').replace(/^requirement:/, '');
    const reqId =
      ann.targetType === 'requirement'
        ? (reqMap.has(cleanAnchor) ? cleanAnchor : ann.targetId ?? cleanAnchor)
        : null;
    if (reqId && reqMap.has(reqId)) {
      const req = reqMap.get(reqId)!;
      return {
        label: `${req.code} · ${req.title}`,
        kind: 'requirement',
        navTarget: { type: 'requirement', id: req.id, tab: 'overview' },
      };
    }
    if (reqId) {
      return {
        label: `需求 ${reqId}`,
        kind: 'requirement',
        navTarget: { type: 'requirement', id: reqId, tab: 'overview' },
      };
    }
    return {
      label: '项目全局评论',
      kind: 'project',
      navTarget: null,
    };
  };

  const handleJumpToTarget = (ann: ReviewAnnotation, navTarget: MainSelection | null) => {
    if (navTarget?.type === 'requirement' && canViewPrd && ((ann.yPct ?? 0) > 0 || getDisplayAnchorText(ann.anchorText, navTarget.id))) {
      openPrdReader(navTarget.id, ann.id);
      return;
    }
    if (!navTarget || !onSelectTarget) return;
    onSelectTarget(navTarget, prototypePinScope(ann.anchorText));
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || isGuest) return;
    const trimmedContent = content.trim();
    const trimmedAuthor = authorName.trim() || defaultAuthorName || '评审人';
    if (!trimmedContent) {
      setSubmitError('请输入具体的评论');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const isPage = selection?.type === 'page';
      const isReq = selection?.type === 'requirement';
      const targetPageId = pendingPin?.pageId ?? (isPage ? selection.id : null);
      const isPageTarget = Boolean(targetPageId);
      const pinAnchor =
        isPageTarget && pendingPin
          ? `${pendingPin.entryCode ? `${pendingPin.entryCode} · ` : ''}pin:${pendingPin.xPct.toFixed(1)},${pendingPin.yPct.toFixed(1)}`
          : isReq
            ? selection.id
            : '';

      const payload = {
        targetType: isPageTarget ? 'page' : isReq ? 'requirement' : 'project',
        targetId: targetPageId ?? (selection ? selection.id : null),
        pageId: targetPageId,
        anchorText: pinAnchor,
        xPct: isPageTarget && pendingPin ? pendingPin.xPct : 0,
        yPct: isPageTarget && pendingPin ? pendingPin.yPct : 0,
        content: trimmedContent,
        authorName: trimmedAuthor,
        authorRole,
        category,
      };

      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `提交失败 (${res.status})`);
      }

      const data = (await res.json()) as { annotation?: Record<string, unknown> };
      if (data.annotation) {
        const created = normalizeReviewAnnotation(data.annotation);
        if (pendingPin && (created.xPct === null || created.xPct === 0)) {
          created.xPct = pendingPin.xPct;
          created.yPct = pendingPin.yPct;
        }
        setAnnotations(prev => [...prev, created]);
      } else {
        await fetchAnnotations();
      }
      const latest = latestDraft.current;
      if (latest.draftKey !== draftKey || (latest.pendingPin === pendingPin && latest.category === category)) {
        setDrafts(prev => prev[draftKey] === content ? { ...prev, [draftKey]: '' } : prev);
      }
      if (latest.draftKey === draftKey && latest.content === content && latest.pendingPin === pendingPin && latest.category === category) {
        onClearPendingPin?.();
      }
      onNotify?.('评论已提交');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '发表评论失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (ann: ReviewAnnotation) => {
    if (isGuest || busyId) return;
    const nextStatus = ann.status === 'resolved' ? 'open' : 'resolved';
    setBusyId(ann.id);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(ann.id)}`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `更新状态失败 (${res.status})`);
      }
      const data = (await res.json()) as { annotation?: Record<string, unknown> };
      if (data.annotation) {
        const updated = normalizeReviewAnnotation(data.annotation);
        setAnnotations(prev => prev.map(item => (item.id === ann.id ? updated : item)));
      }
      onNotify?.(nextStatus === 'resolved' ? '已标记为完成' : '已重新打开');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '更新状态失败', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (ann: ReviewAnnotation) => {
    const trimmed = editingText.trim();
    if (!trimmed || busyId) return;
    setBusyId(ann.id);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(ann.id)}`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: trimmed }),
        }
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `修改失败 (${res.status})`);
      }
      const data = (await res.json()) as { annotation?: Record<string, unknown> };
      if (data.annotation) {
        const updated = normalizeReviewAnnotation(data.annotation);
        setAnnotations(prev => prev.map(item => (item.id === ann.id ? updated : item)));
      }
      setEditingId(null);
      setEditingText('');
      onNotify?.('评论已修改');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '修改失败', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ann: ReviewAnnotation) => {
    if (isGuest || busyId) return;
    setBusyId(ann.id);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(ann.id)}`,
        {
          method: 'DELETE',
          credentials: 'include',
        }
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `删除失败 (${res.status})`);
      }
      setAnnotations(prev => prev.filter(item => item.id !== ann.id));
      setConfirmDeleteId(null);
      onNotify?.('评论已删除');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除失败', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddComment = async (ann: ReviewAnnotation, text: string) => {
    const updated = await postReviewReply(projectId, ann.id, text, authorName.trim() || defaultAuthorName || '评审人', authorRole);
    setAnnotations(prev => prev.map(item => item.id === ann.id ? updated : item));
    setCommentDrafts(prev => prev[ann.id]?.trim() === text ? { ...prev, [ann.id]: '' } : prev);
  };

  if (!open) return null;

  const openCountInScope = scopeFiltered.filter(a => a.status === 'open').length;
  const resolvedCountInScope = scopeFiltered.filter(a => a.status === 'resolved').length;

  return (
    <div className="ui-overlay ui-overlay-right fixed inset-0 z-50 flex justify-end" data-no-dirty-guard>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#0f172a]/25 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* 480px Drawer Panel */}
      <aside
        role="dialog"
        aria-label="全局评论"
        className="relative z-10 flex h-full w-full max-w-[480px] flex-col border-l border-[#d6dee6] bg-[#f8fafc] shadow-2xl"
      >
        {targetUnavailable ? (
          <div className="space-y-3 p-5">
            <h2 className="font-semibold">无法打开评论位置</h2>
            <p role="status" className="text-sm text-ink-secondary">所选页面或需求已失效，或不在当前账号的可见范围。</p>
            <button type="button" className="rounded border border-line px-3 py-1.5 text-sm" onClick={onClose}>关闭评论</button>
          </div>
        ) : <>
        {/* Drawer Header */}
        <div className="border-b border-[#e2e8f0] bg-white px-5 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquarePlus className="h-4 w-4 shrink-0 text-review-700" />
              <h2 className="text-base font-bold text-[#0f172a]">评论</h2>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                {globalOpenCount} 待处理
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#64748b] transition-colors hover:bg-[#f1f5f9] hover:text-[#0f172a]"
              aria-label="关闭评论"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scope Tabs + Status Filters */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#f1f5f9] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setScopeTab('all')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  scopeTab === 'all'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b] hover:text-[#0f172a]'
                }`}
              >
                全部评论 ({annotations.length})
              </button>
              {selection && (
                <button
                  type="button"
                  onClick={() => setScopeTab('current')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    scopeTab === 'current'
                      ? 'bg-white text-[#0f172a] shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  当前位置 ({currentTargetAnnotations.length})
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-1 text-[11px]">
              {(
                [
                  { id: 'all', label: `全部 ${scopeFiltered.length}` },
                  { id: 'open', label: `待处理 ${openCountInScope}` },
                  { id: 'resolved', label: `已完成 ${resolvedCountInScope}` },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-full px-2 py-0.5 font-medium transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#0f172a] text-white'
                      : 'bg-[#f1f5f9] text-[#64748b] hover:bg-[#e2e8f0]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Annotations List */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
          {!error && !isGuest && ['admin','pm'].includes(authorRole.toLowerCase()) && (
            <AnnotationClusterPanel key={projectId} projectId={projectId}
              visibleIds={new Set(visibleAnnotations.filter(a => a.status === 'open' && !a.workOrderId).map(a => a.id))}
              onConverted={(ids, workOrderId) => {
                setAnnotations(prev => prev.map(a => ids.includes(a.id) ? { ...a, workOrderId } : a));
                return fetchAnnotations();
              }} />
          )}
          {linkedId && !loading && !error && !annotations.some(a=>a.id===linkedId) && <p role="status">所选批注已失效或不在当前可见范围。</p>}
          {loading && annotations.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#64748b]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载评论...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
              {error} <button type="button" onClick={() => void fetchAnnotations()}>重试</button>
            </div>
          ) : visibleAnnotations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-white px-5 py-10 text-center">
              <MessageSquarePlus className="mx-auto mb-2.5 h-8 w-8 text-[#cbd5e1]" />
              <div className="text-sm font-medium text-[#334155]">暂无符合条件的评论</div>
              <p className="mt-1 text-xs text-[#64748b]">
                {scopeTab !== 'all' || statusFilter !== 'all'
                  ? <button className="underline" onClick={() => { setScopeTab('all'); setStatusFilter('all'); }}>清空筛选</button>
                  : '可在下方提交评论，也可以在原型页面打点。'}
              </p>
            </div>
          ) : (
            visibleAnnotations.map(ann => {
              const target = resolveAnnotationTarget(ann);
              const comments = ann.comments ?? [];
              const isEditing = editingId === ann.id;
              const isConfirmDelete = confirmDeleteId === ann.id;
              const isBusy = busyId === ann.id;
              const showComments = expandedComments[ann.id] ?? comments.length > 0;
              const hasPin =
                ann.xPct !== null &&
                ann.xPct !== undefined &&
                ann.yPct !== null &&
                ann.yPct !== undefined &&
                (ann.xPct > 0 || ann.yPct > 0);

              return (
                <div
                  key={ann.id}
                  ref={ann.id===linkedId ? focus : undefined}
                  tabIndex={ann.id===linkedId ? -1 : undefined}
                  className={`rounded-xl border bg-white p-3.5 shadow-2xs transition-colors ${
                    ann.status === 'resolved'
                      ? 'border-[#e2e8f0] opacity-80'
                      : 'border-[#d6dee6]'
                  }`}
                >
                  {/* Top row: Clickable Target Jump Badge + Status */}
                  <div className="mb-2 flex items-center justify-between gap-2">
                    {target.navTarget ? (
                      <button
                        type="button"
                        onClick={() => handleJumpToTarget(ann, target.navTarget)}
                        title="点击跳转到对应页面/需求"
                        className="group inline-flex min-w-0 max-w-[72%] items-center gap-1.5 rounded-md bg-[#f1f5f9] px-2 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#e2e8f0] hover:text-[#0f172a]"
                      >
                        {target.kind === 'page' ? (
                          <Layers className="h-3 w-3 shrink-0 text-[#0284c7]" />
                        ) : (
                          <FileText className="h-3 w-3 shrink-0 text-[#7c3aed]" />
                        )}
                        <span className="truncate">{target.label}</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0 text-[#64748b] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#f1f5f9] px-2 py-1 text-[11px] font-medium text-[#64748b]">
                        <Globe className="h-3 w-3" />
                        {target.label}
                      </span>
                    )}
                    <div className="shrink-0">{renderStatusPill(ann.status)}</div>
                  </div>

                  {/* Author & Pin meta */}
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-[#64748b]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-[#1e293b] truncate">
                        {ann.authorName}
                      </span>
                      {hasPin && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                          <Crosshair className="h-2.5 w-2.5" />
                          {Math.round(ann.xPct!)}%, {Math.round(ann.yPct!)}%
                        </span>
                      )}
                    </div>
                    <span className="shrink-0">{formatTime(ann.createdAt)}</span>
                  </div>

                  {/* Content or Inline Edit */}
                  {isEditing ? (
                    <div className="mt-2 space-y-2">
                      <textarea
                        rows={3}
                        value={editingText}
                        onChange={e => setEditingText(e.target.value)}
                        className="w-full resize-none rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
                        autoFocus
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditingText('');
                          }}
                          className="rounded-md px-2.5 py-1 text-[11px] font-medium text-[#64748b] hover:bg-[#f1f5f9]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !editingText.trim()}
                          onClick={() => void handleSaveEdit(ann)}
                          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                          style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p
                      className={`whitespace-pre-wrap text-[13px] leading-relaxed ${
                        ann.status === 'resolved'
                          ? 'text-[#64748b] line-through'
                          : 'text-[#1e293b]'
                      }`}
                    >
                      {ann.content}
                    </p>
                  )}

                  {ann.workOrderId && <p className="mt-1 text-xs text-[#475569]">已关联工单 · {ann.workOrderId}</p>}

                  {/* Action Toolbar (Member-only mutations + Comments toggle) */}
                  {!isEditing && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#f1f5f9] pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedComments(prev => ({
                            ...prev,
                            [ann.id]: !showComments,
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        评论{comments.length > 0 ? ` (${comments.length})` : ''}
                      </button>

                      {!isGuest && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleStatus(ann)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                              ann.status === 'resolved'
                                ? 'text-[#475569] hover:bg-[#f1f5f9]'
                                : 'text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {ann.status === 'resolved' ? (
                              <>
                                <RotateCcw className="h-3 w-3" />
                                重新打开
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3 w-3" />
                                标记完成
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingId(ann.id);
                              setEditingText(ann.content);
                              setConfirmDeleteId(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                          >
                            <Pencil className="h-3 w-3" />
                            修改
                          </button>

                          {isConfirmDelete ? (
                            <div className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-1.5 py-0.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(ann)}
                                className="text-[11px] font-semibold text-rose-600 hover:underline"
                              >
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-[11px] text-[#64748b] hover:text-[#0f172a]"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(ann.id)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              删除
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Threaded Comments Area (shared with the PRD reader) */}
                  {showComments && (
                    <AnnotationCommentThread
                      comments={comments}
                      canReply={!isGuest}
                      brandColor={brandColor}
                      draft={commentDrafts[ann.id] ?? ''}
                      onDraftChange={(text) => setCommentDrafts(prev => ({ ...prev, [ann.id]: text }))}
                      onSubmit={text => handleAddComment(ann, text)}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* New Annotation Form */}
        <AnnotationComposerForm
          selection={selection}
          targetTitle={targetTitle}
          targetCode={targetCode}
          pendingPin={pendingPin}
          onClearPendingPin={onClearPendingPin}
          authorName={authorName}
          onAuthorNameChange={setAuthorName}
          category={category}
          onCategoryChange={setCategory}
          categoryItems={categoryItems}
          content={content}
          onContentChange={value => {
            setDrafts(prev => ({ ...prev, [draftKey]: value }));
            if (submitError) setSubmitError(null);
          }}
          submitError={submitError}
          submitting={submitting}
          onSubmit={handleSubmit}
        />
        </>}
      </aside>
    </div>
  );
}
