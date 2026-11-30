import { AnnotationClusterPanel } from './AnnotationClusterPanel';
import { AnnotationCommentThread } from './AnnotationCommentThread';
import { formatMonthDayTime } from '../lib/format';
import { type Dispatch, type SetStateAction, useEffect, useMemo, useState, type FormEvent } from 'react';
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
  onSelectTarget?: (target: MainSelection) => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

function parsePinFromAnchor(anchorText: string): { xPct: number; yPct: number } | null {
  const m = anchorText.match(/pin:(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const xPct = Number(m[1]);
  const yPct = Number(m[2]);
  if (Number.isNaN(xPct) || Number.isNaN(yPct)) return null;
  return { xPct, yPct };
}

function normalizeComment(raw: Record<string, unknown>): ReviewAnnotationComment {
  return {
    id: String(raw.id ?? ''),
    annotationId: String(raw.annotationId ?? raw.annotation_id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    authorName: String(raw.authorName ?? raw.author_name ?? '成员'),
    authorRole: (raw.authorRole ?? raw.author_role ?? null) as string | null,
    content: String(raw.content ?? ''),
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizeReviewAnnotation(raw: Record<string, unknown>): ReviewAnnotation {
  const targetType = String(raw.targetType ?? raw.target_type ?? 'page');
  const pageId = (raw.pageId ?? raw.page_id ?? null) as string | null;
  const workOrderId = (raw.workOrderId ?? raw.work_order_id ?? null) as string | null;
  const targetId = (raw.targetId ?? raw.target_id ?? null) as string | null;
  const anchorText = String(raw.anchorText ?? raw.anchor_text ?? '');
  const rawX = raw.xPct ?? raw.x_pct;
  const rawY = raw.yPct ?? raw.y_pct;
  const parsedPin = parsePinFromAnchor(anchorText);
  const xPct =
    rawX !== null && rawX !== undefined && !Number.isNaN(Number(rawX))
      ? Number(rawX)
      : parsedPin?.xPct ?? null;
  const yPct =
    rawY !== null && rawY !== undefined && !Number.isNaN(Number(rawY))
      ? Number(rawY)
      : parsedPin?.yPct ?? null;
  const rawComments = Array.isArray(raw.comments)
    ? (raw.comments as Array<Record<string, unknown>>).map(normalizeComment)
    : [];

  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    pageId,
    workOrderId,
    targetType,
    targetId: targetId ?? pageId ?? (anchorText || null),
    category: String(raw.category ?? 'feedback'),
    anchorText,
    xPct,
    yPct,
    content: String(raw.content ?? ''),
    status: String(raw.status ?? 'open'),
    authorName: String(raw.authorName ?? raw.author_name ?? '评审人'),
    authorRole: (raw.authorRole ?? raw.author_role ?? null) as string | null,
    comments: rawComments,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: (raw.updatedAt ?? raw.updated_at ?? null) as string | null,
  };
}

function matchesSelection(ann: ReviewAnnotation, selection: SelectionTarget | null): boolean {
  if (!selection) return true;
  if (selection.type === 'page') {
    return (
      ann.pageId === selection.id ||
      (ann.targetType === 'page' && ann.targetId === selection.id)
    );
  }
  const cleanAnchor = (ann.anchorText ?? '').replace(/^requirement:/, '');
  return (
    (ann.targetType === 'requirement' &&
      (ann.targetId === selection.id || cleanAnchor === selection.id)) ||
    cleanAnchor === selection.id
  );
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

type AnnotationCategory = 'feedback' | 'question' | 'blocker' | 'copy' | (string & {});

const ANNOTATION_CATEGORIES: Array<{
  id: AnnotationCategory;
  label: string;
  activeClass: string;
}> = [
  { id: 'feedback', label: '建议', activeClass: 'border-[#0f172a] bg-[#0f172a] text-white' },
  { id: 'question', label: '问题', activeClass: 'border-sky-600 bg-sky-600 text-white' },
  { id: 'blocker', label: '阻塞 Bug', activeClass: 'border-rose-600 bg-rose-600 text-white' },
  { id: 'copy', label: '文案', activeClass: 'border-violet-600 bg-violet-600 text-white' },
];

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
  annotations, setAnnotations, fetchAnnotations, loading, error, linkedId,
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
  const [content, setContent] = useState('');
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
  const [commentSubmittingId, setCommentSubmittingId] = useState<string | null>(null);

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

  const visibleAnnotations = useMemo(() => {
    const list =
      statusFilter === 'all'
        ? scopeFiltered
        : scopeFiltered.filter(a =>
            statusFilter === 'open' ? a.status === 'open' : a.status === 'resolved'
          );
    // Show open first, newest first within each group
    return [...list].sort((a, b) => {
      if (a.status === 'open' && b.status !== 'open') return -1;
      if (a.status !== 'open' && b.status === 'open') return 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [scopeFiltered, statusFilter]);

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

  const handleJumpToTarget = (navTarget: MainSelection | null) => {
    if (!navTarget || !onSelectTarget) return;
    onSelectTarget(navTarget);
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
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
      setContent('');
      onClearPendingPin?.();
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

  const handleAddComment = async (ann: ReviewAnnotation) => {
    const text = (commentDrafts[ann.id] ?? '').trim();
    if (!text || commentSubmittingId) return;
    setCommentSubmittingId(ann.id);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(ann.id)}/comments`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: text,
            authorName: authorName.trim() || defaultAuthorName || '评审人',
            authorRole,
          }),
        }
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `发送评论失败 (${res.status})`);
      }
      const data = (await res.json()) as { annotation?: Record<string, unknown> };
      if (data.annotation) {
        const updated = normalizeReviewAnnotation(data.annotation);
        setAnnotations(prev => prev.map(item => (item.id === ann.id ? updated : item)));
      }
      // Clear only what was sent; anything typed while it was in flight stays.
      setCommentDrafts(prev => ({ ...prev, [ann.id]: (prev[ann.id] ?? '').trim() === text ? '' : prev[ann.id] }));
      setExpandedComments(prev => ({ ...prev, [ann.id]: true }));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '发送评论失败', 'err');
    } finally {
      setCommentSubmittingId(null);
    }
  };

  if (!open) return null;

  const openCountInScope = scopeFiltered.filter(a => a.status === 'open').length;
  const resolvedCountInScope = scopeFiltered.filter(a => a.status === 'resolved').length;

  return (
    <div className="ui-overlay ui-overlay-right fixed inset-0 z-50 flex justify-end">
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
          {!isGuest && ['admin','pm'].includes(authorRole.toLowerCase()) && (
            <AnnotationClusterPanel key={projectId} projectId={projectId}
              visibleIds={new Set(visibleAnnotations.map(annotation => annotation.id))}
              onConverted={fetchAnnotations} />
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
                        onClick={() => handleJumpToTarget(target.navTarget)}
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
                      submitting={commentSubmittingId === ann.id}
                      onSubmit={() => handleAddComment(ann)}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* New Annotation Form */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-[#e2e8f0] bg-white px-4 py-3.5 space-y-2.5"
        >
          {/* Context Pill showing where this new annotation will attach */}
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748b]">
            <div className="flex items-center gap-1.5 min-w-0">
              {selection ? (
                <>
                  {selection.type === 'page' ? (
                    <Layers className="h-3.5 w-3.5 shrink-0 text-[#0284c7]" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[#7c3aed]" />
                  )}
                  <span className="truncate">
                    提交到：{targetCode ? `${targetCode} · ` : ''}
                    {targetTitle}
                  </span>
                </>
              ) : (
                <>
                  <Globe className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
                  <span>提交到：项目全局评论</span>
                </>
              )}
            </div>
            {pendingPin && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                <Crosshair className="h-2.5 w-2.5" />
                {pendingPin.pageCode ? `${pendingPin.pageCode} ${pendingPin.pageTitle ?? ''} · ` : ''}
                {Math.round(pendingPin.xPct)}%, {Math.round(pendingPin.yPct)}%
                <button
                  type="button"
                  onClick={onClearPendingPin}
                  className="ml-0.5 hover:text-amber-900"
                  aria-label="清除坐标"
                >
                  ×
                </button>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={authorName}
              onChange={e => setAuthorName(e.target.value)}
              placeholder="署名"
              className="w-28 shrink-0 rounded-lg border border-[#d6dee6] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
            />
            <span className="text-[11px] text-[#94a3b8]">提交后工单与 AI 助手自动可见</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {categoryItems.map(cat => {
              const isSelected = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                    isSelected
                      ? cat.activeClass || 'shadow-2xs ring-1 ring-[#0f172a]/20'
                      : 'border-[#d6dee6] bg-[#f8fafc] text-[#475569] hover:border-[#94a3b8] hover:text-[#0f172a]'
                  }`}
                  style={
                    isSelected && cat.bgColor
                      ? {
                          backgroundColor: cat.borderColor || cat.textColor || '#0f172a',
                          color: '#ffffff',
                          borderColor: cat.borderColor || cat.textColor || '#0f172a',
                        }
                      : undefined
                  }
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <textarea
            rows={2}
            value={content}
            onChange={e => {
              setContent(e.target.value);
              if (submitError) setSubmitError(null);
            }}
            placeholder={
              selection
                ? '输入针对当前页面/需求的修改建议或评论...'
                : '输入针对本项目的全局评论...'
            }
            className="w-full resize-none rounded-lg border border-[#d6dee6] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#0f172a] focus:bg-white focus:outline-none"
          />

          {submitError && (
            <div className="text-xs font-medium text-rose-600">{submitError}</div>
          )}

          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={submitting || !content.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              发表评论
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
