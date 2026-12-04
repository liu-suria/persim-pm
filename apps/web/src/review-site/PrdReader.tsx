import { useViewport } from '../hooks/useViewport';


import { copyText } from '../lib/clipboard';

import { smoothScroll } from '../motion';
import { usePrdReadingProgress } from './usePrdReadingProgress';
import { PrdCommentComposer, usePrdCommentComposer } from './PrdCommentComposer';
import { PrdCommentCard } from './PrdCommentCard';
import { PrdTocDrawer, PrdTocSidebar } from './PrdTableOfContents';
import { PrdCommentsPanelHeader } from './PrdCommentsPanelHeader';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type MouseEvent as ReactMouseEvent,
} from 'react';

import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  Clock,
  Copy,
  Crosshair,
  Download,
  FileText,
  Hash,
  Loader2,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  X,
} from 'lucide-react';

import { visibleReviewAnnotations, matchesSelection } from './annotation-utils';

import { ApiError } from '../lib/api-types';

import { fetchReviewRequirementContent } from './review-api';
import { replyToReviewAnnotation, toggleReviewAnnotationStatus } from './app/useReviewAnnotations';

import { PriorityBadge, ReviewStatusBadge } from './badges';

import { MarkdownRenderer } from '../components/MarkdownRenderer';

import { WatermarkOverlay } from './WatermarkOverlay';

import type { ReviewAnnotation, ReviewRequirement } from './types';
import { type FontSizePreset, type PendingPin, FONT_SIZE_PRESETS, extractHeadingFromAnchor, getDisplayAnchorText, computeReadingStats } from './prd-reader-helpers';
import { formatTimestamp } from '../lib/format';
import { saveTextFile } from '../lib/download';
import { useStoredChoice } from '../lib/storage';
import { useFlash } from '../hooks/useFlash';
import { useTabDrafts } from './review-session';

/** v2.13: honour prefers-reduced-motion for programmatic scrolling. */



interface PrdReaderProps {
  projectId: string;
  projectName: string;
  requirement: ReviewRequirement;
  brandColor?: string;
  canDownloadPrd?: boolean;
  /** v2.14.0: project hides review statuses from this reader (same as the rest of the review site). */
  hideStatus?: boolean;
  onDownloadPrd?: (requirement: ReviewRequirement) => void;
  readOnly?: boolean;
  defaultAuthorName?: string;
  authorRole?: string;
  reviewSource?: 'live' | 'snapshot';
  snapshotId?: string | null;
  watermarkText?: string;
  annotations: ReviewAnnotation[];
  setAnnotations: Dispatch<SetStateAction<ReviewAnnotation[]>>;
  annotationsLoading: boolean;
  annotationsError: string;
  fetchAnnotations: () => Promise<void>;
  linkedAnnotationId: string;
  onClose?: () => void;
}

export function PrdReader({
  projectId,
  projectName,
  requirement,
  brandColor = '#059669',
  canDownloadPrd = true,
  hideStatus = false,
  onDownloadPrd,
  readOnly = false,
  defaultAuthorName = '项目成员',
  authorRole = 'reviewer',
  reviewSource,
  snapshotId,
  watermarkText,
  annotations, setAnnotations, annotationsLoading, annotationsError, fetchAnnotations, linkedAnnotationId,
  onClose,
}: PrdReaderProps) {
  const { isMobile } = useViewport();
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);

  // TOC & reading state
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const toc = usePrdReadingProgress(articleRef, scrollContainerRef, markdown);
  const { chapters, scrollToChapter: handleScrollToChapter, progressFill, showBackToTop } = toc;
  const [tocCollapsed, setTocCollapsed] = useState(false);
  const [fontSize, handleSelectFontSize] = useStoredChoice<FontSizePreset>('suria_prd_font_size', ['sm', 'md', 'lg'], 'md');

  // Header actions & pinning state
  const [copied, flashCopied, setCopied] = useFlash(false);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [pinMode, setPinMode] = useState(false);
  // The paragraph a draft comment is pinned to is part of the draft: kept in the tab's review session
  // with its text, so a reader remounted while the session is re-read sends it to the same place.
  const pinDrafts = useTabDrafts(`${projectId}:prd-comment-pin`);
  const savedPin = pinDrafts.read(requirement.id);
  const pendingPin = useMemo<PendingPin | null>(() => {
    try { return savedPin ? (JSON.parse(savedPin) as PendingPin) : null; } catch { return null; }
  }, [savedPin]);
  const setPendingPin = (pin: PendingPin | null) => pinDrafts.write(requirement.id, pin ? JSON.stringify(pin) : '');
  const [activePinId, setActivePinId] = useState<string | null>(null);

  // Inline pins state
  const [statusError, setStatusError] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [busyAnnotationId, setBusyAnnotationId] = useState<string | null>(null);



  // Fetch PRD markdown
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setMarkdown(null);
    const isInternalLive =
      !readOnly && typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/');
    fetchReviewRequirementContent(projectId, requirement.id, { live: isInternalLive, signal: controller.signal })
      .then((data) => {
        if (data.previewMarkdown === null) throw new Error('当前账号无权阅读此 PRD');
        if (!controller.signal.aborted) {
          setMarkdown(
            String(data.previewMarkdown)
              .replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '')
              .trim()
          );
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof ApiError ? `PRD 加载失败，请重试（${e.message}）` : e.message || 'PRD 加载失败，请重试');
      });
    return () => controller.abort();
  }, [projectId, requirement.id, attempt]);

  useLayoutEffect(() => {
    document.title = `${requirement.code} · ${requirement.title} · PRD`;
  }, [requirement.code, requirement.title]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    // Try closing if opened in a dedicated tab; otherwise return to requirement overview
    if (window.opener) {
      window.close();
    }
    const url = new URL(window.location.href);
    for (const key of ['prd', 'annotation', 'comments']) url.searchParams.delete(key);
    url.searchParams.set('view', 'requirements');
    url.searchParams.set('req', requirement.id);
    window.location.href = url.toString();
  }, [onClose, requirement.id]);

  // Escape key support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (activeTag === 'textarea' || activeTag === 'input') {
        (document.activeElement as HTMLElement).blur();
        return;
      }
      if (pinMode) {
        setPinMode(false);
        return;
      }
      if (annotationsOpen) {
        setAnnotationsOpen(false);
        return;
      }
      // v2.13: Esc only peels off layers; it never closes the reader itself (people press Esc to
      // drop a text selection and would lose their place).
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinMode, annotationsOpen, handleClose]);


  const handleCopyMarkdown = async () => {
    if (!markdown) return;
    if (!(await copyText(markdown))) {
      setCopied(false);
      return;
    }
    flashCopied(true);
  };

  const handleDownload = () => {
    if (!canDownloadPrd) return;
    if (onDownloadPrd) {
      onDownloadPrd(requirement);
      return;
    }
    if (!markdown) return;
    saveTextFile(markdown, `${requirement.code || requirement.id}-${requirement.title}.md`, 'text/markdown;charset=utf-8');
  };

  const requirementAnnotations = useMemo(
    () => annotations.filter((ann) => matchesSelection(ann, { type: 'requirement', id: requirement.id })),
    [annotations, requirement.id]
  );

  const openAnnotationCount = useMemo(
    () => requirementAnnotations.filter((ann) => ann.status === 'open').length,
    [requirementAnnotations]
  );

  const visibleAnnotations = useMemo(
    () => visibleReviewAnnotations(requirementAnnotations, statusFilter),
    [requirementAnnotations, statusFilter]
  );

  const handleArticleClickForPin = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (!pinMode || readOnly) return;
      const article = articleRef.current;
      if (!article) return;

      e.preventDefault();
      e.stopPropagation();

      const target = e.target as HTMLElement | null;
      const block =
        target?.closest('p, li, h1, h2, h3, h4, blockquote, tr, pre') ?? target ?? article;
      const rawText = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
      const excerpt = rawText.length > 84 ? `${rawText.slice(0, 84)}…` : rawText || '当前文档位置';

      const articleRect = article.getBoundingClientRect();
      const blockRect = block.getBoundingClientRect();
      const relativeY = Math.max(0, blockRect.top - articleRect.top + Math.min(blockRect.height / 2, 24));
      const yPct =
        articleRect.height > 0
          ? Math.min(99, Math.max(0.5, Math.round((relativeY / articleRect.height) * 1000) / 10))
          : 0;

      // Find nearest preceding heading
      const headingEls = [...article.querySelectorAll('h1,h2,h3')];
      let nearestHeading: { id: string; text: string } | undefined;
      for (const h of headingEls) {
        if (h === block || (h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
          nearestHeading = { id: h.id, text: (h.textContent ?? '').trim() };
        }
      }

      const anchorText = nearestHeading?.text
        ? `[${nearestHeading.text}] ${excerpt}`
        : excerpt;

      setPendingPin({
        anchorText,
        headingId: nearestHeading?.id,
        headingText: nearestHeading?.text,
        excerpt,
        yPct,
      });
      setPinMode(false);
      setAnnotationsOpen(true);
      window.setTimeout(() => composerRef.current?.focus(), 60);
    },
    [pinMode, readOnly]
  );

  const handleJumpToPin = useCallback(
    (ann: ReviewAnnotation) => {
      setActivePinId(ann.id);
      const container = scrollContainerRef.current;
      const article = articleRef.current;
      if (!container || !article) return;

      const excerpt = getDisplayAnchorText(ann.anchorText, requirement.id)?.replace(/^\[[^\]]+\]\s*/, '').replace(/…$/, '').trim();
      const blocks = [...article.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, blockquote, tr, pre')];
      const matching = excerpt ? blocks.filter(block => (block.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(excerpt)) : [];
      // A repeated sentence can appear under several headings. Preserve its original relative position.
      const expectedTop = article.getBoundingClientRect().top + article.offsetHeight * (ann.yPct ?? 0) / 100;
      const block = matching.sort((a, b) => Math.abs(a.getBoundingClientRect().top - expectedTop) - Math.abs(b.getBoundingClientRect().top - expectedTop))[0];
      article.querySelector('[data-review-anchor]')?.removeAttribute('data-review-anchor');
      if (block) {
        block.dataset.reviewAnchor = ann.id;
        block.tabIndex = -1;
        block.focus({ preventScroll: true });
        block.scrollIntoView({ behavior: smoothScroll(), block: 'center' });
        return;
      }

      // Earlier pins may only contain coordinates.
      if (typeof ann.yPct === 'number' && ann.yPct > 0) {
        const containerRect = container.getBoundingClientRect();
        const articleRect = article.getBoundingClientRect();
        const articleOffsetTop = articleRect.top - containerRect.top + container.scrollTop;
        const targetScrollTop = Math.max(
          0,
          articleOffsetTop + (article.scrollHeight * ann.yPct) / 100 - container.clientHeight * 0.3
        );
        container.scrollTo({ top: targetScrollTop, behavior: smoothScroll() });
        return;
      }

      // Fallback: match heading title from anchorText
      const headingTitle = extractHeadingFromAnchor(ann.anchorText);
      if (headingTitle) {
        const match = chapters.find((ch) => ch.text === headingTitle);
        if (match) {
          handleScrollToChapter(match.id);
        }
      }
    },
    [chapters, requirement.id]
  );

  const followedPin = useRef('');
  useEffect(() => {
    if (!markdown || !linkedAnnotationId || followedPin.current === linkedAnnotationId) return;
    const annotation = requirementAnnotations.find(item => item.id === linkedAnnotationId);
    if (!annotation) return;
    followedPin.current = linkedAnnotationId;
    handleJumpToPin(annotation);
  }, [markdown, linkedAnnotationId, requirementAnnotations, handleJumpToPin]);

  const composer = usePrdCommentComposer({
    projectId, requirementId: requirement.id, readOnly, pendingPin,
    authorName: defaultAuthorName, authorRole, reviewSource, snapshotId, setAnnotations, fetchAnnotations, onCreated: setActivePinId,
  });

  const handleToggleAnnotationStatus = async (ann: ReviewAnnotation) => {
    if (readOnly || busyAnnotationId) return;
    setBusyAnnotationId(ann.id);
    setStatusError('');
    try {
      await toggleReviewAnnotationStatus(projectId, ann, setAnnotations);
    } catch (err) {
      setStatusError(err instanceof Error ? `更新状态失败：${err.message}` : '更新状态失败');
    } finally {
      setBusyAnnotationId(null);
    }
  };

  // v2.14.1 (A11): reply threads, same as the review drawer.
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  const replyDrafts = useTabDrafts(`${projectId}:prd-reply`);
  const handleAddComment = async (ann: ReviewAnnotation, text: string) => {
    const sent = replyDrafts.receipt(ann.id);
    await replyToReviewAnnotation(projectId, ann, text, defaultAuthorName || '项目成员', authorRole, setAnnotations);
    replyDrafts.clearIfUnchanged(sent);
  };

  const documentBody = useMemo(
    () => markdown ? <MarkdownRenderer content={markdown} brandColor={brandColor} fontSize={fontSize} /> : null,
    [markdown, brandColor, fontSize],
  );
  const readingStats = useMemo(() => computeReadingStats(markdown ?? ''), [markdown]);


  const chapterPinCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ann of requirementAnnotations) {
      if (ann.status !== 'open') continue;
      const heading = extractHeadingFromAnchor(ann.anchorText);
      if (heading) {
        counts.set(heading, (counts.get(heading) ?? 0) + 1);
      }
    }
    return counts;
  }, [requirementAnnotations]);


  const positionedOpenPins = useMemo(
    () =>
      requirementAnnotations
        .filter((ann) => ann.status === 'open' && typeof ann.yPct === 'number' && ann.yPct > 0)
        .sort((a, b) => (a.yPct ?? 0) - (b.yPct ?? 0)),
    [requirementAnnotations]
  );

  const activeFontPreset = useMemo(
    () => FONT_SIZE_PRESETS.find((p) => p.id === fontSize) ?? FONT_SIZE_PRESETS[1],
    [fontSize]
  );

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-[#f7f4ef] text-ink">
      {watermarkText && <WatermarkOverlay text={watermarkText} />}

      {/* Clean Sticky Top Header */}
      <header className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b border-[#e6dfd7] bg-white/95 px-4 py-2.5 shadow-[0_1px_4px_rgba(68,45,20,0.03)] backdrop-blur-sm max-sm:flex-wrap max-sm:gap-y-1 sm:px-5">
        {/* Left: Back + Requirement Identity + Status/Priority */}
        <div className="flex min-w-0 items-center gap-2.5 max-sm:w-full">
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-secondary transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink"
            title="返回需求总览"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">返回</span>
          </button>

          <div className="hidden h-4 w-px shrink-0 bg-[#e6dfd7] sm:block" />

          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded-md border border-[#e6dfd7] bg-canvas px-2 py-0.5 font-mono text-[11.5px] font-semibold text-ink-secondary">
              {requirement.code}
            </span>
            <h1 className="truncate text-[14.5px] font-semibold text-ink sm:text-[15px]">
              {requirement.title}
            </h1>
            <div className="hidden items-center gap-1.5 md:flex">
              {!hideStatus && <ReviewStatusBadge status={requirement.status} kind="requirement" compact />}
              <PriorityBadge priority={requirement.priority} compact />
            </div>
          </div>
        </div>

        {/* Right: Action Buttons */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {chapters.length > 0 && (
            <button
              type="button"
              onClick={() => setTocCollapsed((v) => !v)}
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-secondary transition hover:bg-canvas hover:text-ink lg:inline-flex"
              title={tocCollapsed ? '展开章节目录' : '收起章节目录'}
            >
              {tocCollapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
              <span>目录</span>
            </button>
          )}

          {canDownloadPrd && (
            <button
              type="button"
              onClick={handleDownload}
              disabled={!markdown && !onDownloadPrd}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-[#44403C] transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              title="下载 Markdown 文档"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">下载 PRD</span>
            </button>
          )}

          {/* v2.14.0: copying the full text is taking the PRD out — same permission as download. */}
          {canDownloadPrd && (
          <button
            type="button"
            onClick={() => void handleCopyMarkdown()}
            disabled={!markdown}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-[#44403C] transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            title="复制 PRD Markdown 全文"
          >
            {copied ? (
              <>
                <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                <span className="text-emerald-700">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">复制全文</span>
              </>
            )}
          </button>
          )}

          {/* Font Size Switcher */}
          <div
            className="hidden h-8 items-center rounded-lg border border-[#e6dfd7] bg-[#fbf9f5] p-0.5 md:inline-flex"
            title="调整正文字号"
          >
            {FONT_SIZE_PRESETS.map((preset) => {
              const active = fontSize === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectFontSize(preset.id)}
                  className={[
                    'inline-flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold transition',
                    active
                      ? 'bg-white text-ink shadow-2xs ring-1 ring-[#e6dfd7]'
                      : 'text-ink-muted hover:text-ink',
                  ].join(' ')}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setPinMode((v) => !v);
                if (pendingPin) setPendingPin(null);
              }}
              disabled={!markdown}
              className={[
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                pinMode
                  ? 'border-amber-500 bg-amber-500 text-white shadow-xs'
                  : 'border-[#e6dfd7] bg-white text-[#44403C] hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink',
              ].join(' ')}
              title={pinMode ? '点击退出打点模式 (Esc)' : '开启打点评论模式，点击文档任意段落打点'}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>{pinMode ? '退出打点' : '打点评论'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setAnnotationsOpen((v) => !v)}
            className={[
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition',
              annotationsOpen
                ? 'border-transparent text-white shadow-xs'
                : 'border-[#e6dfd7] bg-white text-[#44403C] hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink',
            ].join(' ')}
            style={annotationsOpen ? { backgroundColor: 'var(--review-solid, #ab4429)' } : undefined}
            aria-expanded={annotationsOpen}
            aria-controls="prd-comment-panel"
            title="查看或发表 PRD 评论"
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>评论 ({requirementAnnotations.length})</span>
            {!annotationsOpen && openAnnotationCount > 0 && (
              <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
                {openAnnotationCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleClose}
            className="hidden h-8 w-8 items-center justify-center rounded-lg border border-[#e6dfd7] bg-white text-ink-muted transition hover:bg-canvas hover:text-ink sm:inline-flex"
            title="关闭阅读器"
            aria-label="关闭阅读器"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Top Reading Progress Bar */}
      <div className="relative h-[2px] w-full shrink-0 bg-[#efe8df]">
        <div
          ref={progressFill}
          className="h-full origin-left"
          style={{ backgroundColor: brandColor, transform: 'scaleX(0)' }}
        />
      </div>

      {/* Pin Mode Guidance Banner */}
      {pinMode && !readOnly && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-5">
          <div className="flex items-center gap-2">
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              <strong>选择批注位置</strong> · 点击需要讨论的段落
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPinMode(false)}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100"
          >
            退出打点
          </button>
        </div>
      )}

      {/* Main Editorial Reading Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!tocCollapsed && chapters.length > 0 && (
          <PrdTocSidebar toc={toc} pinCounts={chapterPinCounts} brandColor={brandColor} projectName={projectName} />
        )}

        {/* Center Comfortable Reading Column */}
        <div
          ref={scrollContainerRef}
          className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8"
        >
          <div className="mx-auto max-w-[820px]">
            {chapters.length > 0 && <PrdTocDrawer toc={toc} pinCounts={chapterPinCounts} brandColor={brandColor} />}

            {/* Warm Paper Container */}
            <div className="rounded-xl border border-[#e6dfd7] bg-white px-6 py-8 shadow-xs sm:px-10">
              {/* Document Meta Header */}
              <div className="mb-7 border-b border-[#efe8df] pb-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  <span>{projectName}</span>
                  <span className="text-[#d6cbc0]">/</span>
                  <span>需求文档 (PRD)</span>
                  <span className="text-[#d6cbc0]">/</span>
                  <span className="font-mono font-semibold text-ink-secondary">
                    {requirement.code}
                  </span>
                </div>

                <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-ink sm:text-[28px] sm:leading-snug">
                  {requirement.title}
                </h1>

                <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                  {!hideStatus && <ReviewStatusBadge status={requirement.status} kind="requirement" />}
                  <PriorityBadge priority={requirement.priority} />
                  {requirement.confirmedVersion > 0 && (
                    <span className="inline-flex items-center rounded border border-[#e6dfd7] bg-canvas px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                      v{requirement.confirmedVersion}
                    </span>
                  )}
                </div>

                {requirement.previewSource === 'draft' && (
                  <div
                    role="note"
                    className="mt-3.5 rounded-md border border-[#f59e0b] bg-[#fffbeb] px-3 py-2 text-xs leading-relaxed text-[#92400e]"
                  >
                    <strong className="font-bold">未定稿 · 内部草稿</strong>
                    ：此需求尚未确认定稿，以下内容仅对内部成员可见，客户与访客链接看不到。
                  </div>
                )}

                {/* Reading Stats */}
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <FileText className="h-3.5 w-3.5 text-[#a8a29e]" />
                    约 {readingStats.wordCount.toLocaleString()} 字
                  </span>
                  {readingStats.readMinutes > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="h-3.5 w-3.5 text-[#a8a29e]" />
                      预计阅读 {readingStats.readMinutes} 分钟
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Hash className="h-3.5 w-3.5 text-[#a8a29e]" />
                    {chapters.length} 个章节
                  </span>
                  {requirement.updatedAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-[#a8a29e]" />
                      更新于 {formatTimestamp(requirement.updatedAt)}
                    </span>
                  )}
                </div>
              </div>

              {/* PRD Body */}
              {error ? (
                <div
                  role="alert"
                  className="flex flex-col items-center justify-center rounded-xl border border-rose-200 bg-rose-50/60 px-6 py-10 text-center"
                >
                  <p className="text-sm font-medium text-rose-700">{error}</p>
                  <button
                    type="button"
                    onClick={() => retry((n) => n + 1)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重新加载
                  </button>
                </div>
              ) : markdown === null ? (
                <div className="flex flex-col items-center justify-center py-16 text-sm text-ink-muted">
                  <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-[#a8a29e]" />
                  <span>正在加载需求文档正文…</span>
                </div>
              ) : !markdown ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#e6dfd7] bg-canvas py-16 text-center">
                  <FileText className="mb-2 h-6 w-6 text-[#a8a29e]" />
                  <p className="text-sm font-medium text-ink-secondary">暂无 PRD 正文内容</p>
                  <p className="mt-1 text-xs text-ink-muted">该需求尚未生成或同步 Markdown 文档</p>
                </div>
              ) : (
                <div className="relative">
                  <article
                    ref={articleRef}
                    onClick={handleArticleClickForPin}
                    className={[
                      'min-w-0 break-words [&_[data-review-anchor]]:bg-amber-100 [&_[data-review-anchor]]:rounded [&_h1]:scroll-mt-20 [&_h2]:scroll-mt-20 [&_h3]:scroll-mt-20 [&_h4]:scroll-mt-20',
                      activeFontPreset.articleClass,
                      pinMode
                        ? 'cursor-crosshair select-none [&_blockquote:hover]:rounded [&_blockquote:hover]:bg-amber-50/90 [&_h1:hover]:rounded [&_h1:hover]:bg-amber-50/90 [&_h2:hover]:rounded [&_h2:hover]:bg-amber-50/90 [&_h3:hover]:rounded [&_h3:hover]:bg-amber-50/90 [&_h4:hover]:rounded [&_h4:hover]:bg-amber-50/90 [&_li:hover]:rounded [&_li:hover]:bg-amber-50/90 [&_p:hover]:rounded [&_p:hover]:bg-amber-50/90 [&_pre:hover]:ring-2 [&_pre:hover]:ring-amber-300 [&_tr:hover]:bg-amber-50/90'
                        : '',
                    ].join(' ')}
                  >
                    {documentBody}
                  </article>

                  {/* Right-Gutter Positioned Pin Markers */}
                  {positionedOpenPins.length > 0 && (
                    <div className="pointer-events-none absolute inset-y-0 -right-7 hidden w-6 sm:block">
                      {positionedOpenPins.map((pin, idx) => {
                        const isSelected = activePinId === pin.id;
                        return (
                          <button
                            key={pin.id}
                            type="button"
                            onClick={() => {
                              setActivePinId(pin.id);
                              setAnnotationsOpen(true);
                            }}
                            style={{
                              top: `${pin.yPct}%`,
                              backgroundColor: isSelected ? brandColor : '#f59e0b',
                            }}
                            className={[
                              'pointer-events-auto absolute left-0 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[10px] font-bold text-white shadow-sm ring-2 ring-white transition hover:scale-110',
                              isSelected ? 'scale-110 ring-amber-200' : '',
                            ].join(' ')}
                            title={`#${idx + 1} ${pin.authorName}: ${pin.content}`}
                          >
                            {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Floating Back-to-Top Button */}
          {showBackToTop && (
            <button
              type="button"
              onClick={() =>
                scrollContainerRef.current?.scrollTo({ top: 0, behavior: smoothScroll() })
              }
              className={`fixed right-6 bottom-6 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#e6dfd7] bg-white/95 text-ink-secondary shadow-md backdrop-blur-xs transition hover:border-[#d4c8ba] hover:bg-white hover:text-ink ${
                annotationsOpen ? 'max-md:hidden md:right-[24rem]' : ''
              }`}
              title="回到顶部"
              aria-label="回到顶部"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Right Collapsible Inline PRD Pins Panel */}
        {annotationsOpen && (
          <div className={isMobile ? 'ui-overlay ui-overlay-right fixed inset-0 z-30 flex justify-end' : 'contents'} data-no-dirty-guard>
            {isMobile && <div className="absolute inset-0 bg-black/20" aria-hidden="true" onClick={() => setAnnotationsOpen(false)} />}
          <aside id="prd-comment-panel" aria-label="PRD 评论" className="relative flex h-full w-full max-w-[360px] shrink-0 flex-col border-l border-[#e6dfd7] bg-white shadow-[-4px_0_16px_rgba(28,25,23,0.04)]">
            <PrdCommentsPanelHeader total={requirementAnnotations.length} openCount={openAnnotationCount}
              resolvedCount={requirementAnnotations.filter((a) => a.status === 'resolved').length} readOnly={readOnly}
              pinMode={pinMode} canPin={Boolean(markdown)}
              onTogglePinMode={() => { setPinMode(v => !v); if (isMobile) setAnnotationsOpen(false); }}
              onClose={() => setAnnotationsOpen(false)} filter={statusFilter} onFilter={setStatusFilter}
              loading={annotationsLoading} onRefresh={() => void fetchAnnotations()} />

            {/* Pins List */}
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
              {statusError && <p role="alert" className="text-xs text-rose-700">{statusError}</p>}
              {annotationsError && (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {annotationsError} <button type="button" className="ml-2 underline" onClick={() => void fetchAnnotations()}>重试</button>
                </div>
              )}

              {annotationsLoading && requirementAnnotations.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-xs text-ink-muted">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在加载评论…
                </div>
              ) : !annotationsError && visibleAnnotations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#e6dfd7] bg-canvas px-4 py-10 text-center">
                  <MapPin className="mx-auto mb-2 h-5 w-5 text-[#a8a29e]" />
                  <p className="text-xs font-medium text-ink-secondary">
                    {statusFilter === 'all' ? '暂无评论' : <>当前筛选下暂无评论。<button className="underline" onClick={() => setStatusFilter('all')}>清空筛选</button></>}
                  </p>
                  {!readOnly && (
                    <p className="mt-1 text-[11.5px] text-ink-muted">
                      点击上方「打点评论」可在任意段落精准打点，或直接在下方输入
                    </p>
                  )}
                </div>
              ) : (
                visibleAnnotations.map((ann) => {
                  // Threads with replies start open so an answer is never hidden behind a click.
                  const threadOpen = openThreads[ann.id] ?? (ann.comments?.length ?? 0) > 0;
                  return (
                    <PrdCommentCard key={ann.id} ann={ann} requirementId={requirement.id}
                      pinNumber={positionedOpenPins.findIndex((p) => p.id === ann.id) + 1}
                      isSelected={activePinId === ann.id} readOnly={readOnly} busy={busyAnnotationId === ann.id}
                      brandColor={brandColor} threadOpen={threadOpen}
                      onToggleThread={() => setOpenThreads((prev) => ({ ...prev, [ann.id]: !threadOpen }))}
                      onToggleStatus={() => void handleToggleAnnotationStatus(ann)}
                      onLocate={() => {
                        if (isMobile) setAnnotationsOpen(false);
                        requestAnimationFrame(() => handleJumpToPin(ann));
                      }}
                      replyDraft={replyDrafts.read(ann.id)}
                      onReplyDraft={text => replyDrafts.write(ann.id, text)}
                      onReply={(text) => handleAddComment(ann, text)} />
                  );
                })
              )}
            </div>

            {!readOnly && (
              <PrdCommentComposer composer={composer} pendingPin={pendingPin} onClearPin={() => setPendingPin(null)}
                textareaRef={composerRef} requirementCode={requirement.code} defaultAuthorName={defaultAuthorName} />
            )}
          </aside>
          </div>
        )}
      </div>
    </div>
  );
}
