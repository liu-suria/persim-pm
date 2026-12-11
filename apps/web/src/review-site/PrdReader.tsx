import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { ArrowUp, Crosshair } from 'lucide-react';
import { useViewport } from '../hooks/useViewport';
import { copyText } from '../lib/clipboard';
import { smoothScroll } from '../motion';
import { ApiError } from '../lib/api-types';
import { saveTextFile } from '../lib/download';
import { useStoredChoice } from '../lib/storage';
import { useFlash } from '../hooks/useFlash';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { usePrdReadingProgress } from './usePrdReadingProgress';
import { usePrdCommentComposer } from './PrdCommentComposer';
import { PrdTocDrawer, PrdTocSidebar } from './PrdTableOfContents';
import { fetchReviewRequirementContent } from './review-api';
import { WatermarkOverlay } from './WatermarkOverlay';
import type { ReviewAnnotation, ReviewRequirement } from './types';
import {
  type FontSizePreset,
  FONT_SIZE_PRESETS,
  computeReadingStats,
} from './prd-reader-helpers';
import { usePrdPinInteractions } from './prd-reader/usePrdPinInteractions';
import { PrdReaderHeader } from './prd-reader/PrdReaderHeader';
import { PrdDocumentPaper } from './prd-reader/PrdDocumentPaper';
import { PrdAnnotationsPanel } from './prd-reader/PrdAnnotationsPanel';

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
  annotations,
  setAnnotations,
  annotationsLoading,
  annotationsError,
  fetchAnnotations,
  linkedAnnotationId,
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

  const [copied, flashCopied, setCopied] = useFlash(false);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);

  const openAnnotationsPanel = useCallback(() => setAnnotationsOpen(true), []);

  const pins = usePrdPinInteractions({
    projectId,
    requirementId: requirement.id,
    readOnly,
    defaultAuthorName,
    authorRole,
    markdown,
    linkedAnnotationId,
    annotations,
    setAnnotations,
    chapters,
    onScrollToChapter: handleScrollToChapter,
    scrollContainerRef,
    articleRef,
    composerRef,
    onOpenAnnotations: openAnnotationsPanel,
  });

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
        if (!controller.signal.aborted) {
          setError(e instanceof ApiError ? `PRD 加载失败，请重试（${e.message}）` : e.message || 'PRD 加载失败，请重试');
        }
      });
    return () => controller.abort();
  }, [projectId, requirement.id, attempt, readOnly]);

  useLayoutEffect(() => {
    document.title = `${requirement.code} · ${requirement.title} · PRD`;
  }, [requirement.code, requirement.title]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    if (window.opener) {
      window.close();
    }
    const url = new URL(window.location.href);
    for (const key of ['prd', 'annotation', 'comments']) url.searchParams.delete(key);
    url.searchParams.set('view', 'requirements');
    url.searchParams.set('req', requirement.id);
    window.location.href = url.toString();
  }, [onClose, requirement.id]);

  // Escape key support (kept in PrdReader.tsx per module-exports.test.ts allowlist)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (activeTag === 'textarea' || activeTag === 'input') {
        (document.activeElement as HTMLElement).blur();
        return;
      }
      if (pins.pinMode) {
        pins.setPinMode(false);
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
  }, [pins.pinMode, pins.setPinMode, annotationsOpen, handleClose]);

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

  const composer = usePrdCommentComposer({
    projectId,
    requirementId: requirement.id,
    readOnly,
    pendingPin: pins.pendingPin,
    authorName: defaultAuthorName,
    authorRole,
    reviewSource,
    snapshotId,
    setAnnotations,
    fetchAnnotations,
    onCreated: pins.setActivePinId,
  });

  const documentBody = useMemo(
    () => markdown ? <MarkdownRenderer content={markdown} brandColor={brandColor} fontSize={fontSize} /> : null,
    [markdown, brandColor, fontSize],
  );
  const readingStats = useMemo(() => computeReadingStats(markdown ?? ''), [markdown]);
  const activeFontPreset = useMemo(
    () => FONT_SIZE_PRESETS.find((p) => p.id === fontSize) ?? FONT_SIZE_PRESETS[1],
    [fontSize]
  );

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-[#f7f4ef] text-ink">
      {watermarkText && <WatermarkOverlay text={watermarkText} />}

      <PrdReaderHeader
        requirement={requirement}
        hideStatus={hideStatus}
        hasChapters={chapters.length > 0}
        tocCollapsed={tocCollapsed}
        canDownloadPrd={canDownloadPrd}
        hasMarkdown={Boolean(markdown)}
        hasDownloadHandler={Boolean(onDownloadPrd)}
        copied={copied}
        fontSize={fontSize}
        readOnly={readOnly}
        pinMode={pins.pinMode}
        annotationsOpen={annotationsOpen}
        annotationCount={pins.requirementAnnotations.length}
        openAnnotationCount={pins.openAnnotationCount}
        onClose={handleClose}
        onToggleToc={() => setTocCollapsed((v) => !v)}
        onDownload={handleDownload}
        onCopyMarkdown={() => void handleCopyMarkdown()}
        onSelectFontSize={handleSelectFontSize}
        onTogglePinMode={() => {
          pins.setPinMode((v) => !v);
          if (pins.pendingPin) pins.setPendingPin(null);
        }}
        onToggleAnnotations={() => setAnnotationsOpen((v) => !v)}
      />

      {/* Top Reading Progress Bar */}
      <div className="relative h-[2px] w-full shrink-0 bg-[#efe8df]">
        <div
          ref={progressFill}
          className="h-full origin-left"
          style={{ backgroundColor: brandColor, transform: 'scaleX(0)' }}
        />
      </div>

      {/* Pin Mode Guidance Banner */}
      {pins.pinMode && !readOnly && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-5">
          <div className="flex items-center gap-2">
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              <strong>选择批注位置</strong> · 点击需要讨论的段落
            </span>
          </div>
          <button
            type="button"
            onClick={() => pins.setPinMode(false)}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100"
          >
            退出打点
          </button>
        </div>
      )}

      {/* Main Editorial Reading Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!tocCollapsed && chapters.length > 0 && (
          <PrdTocSidebar toc={toc} pinCounts={pins.chapterPinCounts} brandColor={brandColor} projectName={projectName} />
        )}

        {/* Center Comfortable Reading Column */}
        <div
          ref={scrollContainerRef}
          className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8"
        >
          <div className="mx-auto max-w-[820px]">
            {chapters.length > 0 && <PrdTocDrawer toc={toc} pinCounts={pins.chapterPinCounts} brandColor={brandColor} />}

            <PrdDocumentPaper
              projectName={projectName}
              requirement={requirement}
              hideStatus={hideStatus}
              readingStats={readingStats}
              chapterCount={chapters.length}
              error={error}
              markdown={markdown}
              articleRef={articleRef}
              articleFontClass={activeFontPreset.articleClass}
              pinMode={pins.pinMode}
              documentBody={documentBody}
              positionedOpenPins={pins.positionedOpenPins}
              activePinId={pins.activePinId}
              brandColor={brandColor}
              onRetry={() => retry((n) => n + 1)}
              onArticleClickForPin={pins.handleArticleClickForPin}
              onSelectGutterPin={(pinId) => {
                pins.setActivePinId(pinId);
                setAnnotationsOpen(true);
              }}
            />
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
            <PrdAnnotationsPanel
              requirement={requirement}
            requirementAnnotations={pins.requirementAnnotations}
            openAnnotationCount={pins.openAnnotationCount}
            visibleAnnotations={pins.visibleAnnotations}
            positionedOpenPins={pins.positionedOpenPins}
            readOnly={readOnly}
            pinMode={pins.pinMode}
            canPin={Boolean(markdown)}
            statusFilter={pins.statusFilter}
            statusError={pins.statusError}
            annotationsLoading={annotationsLoading}
            annotationsError={annotationsError}
            activePinId={pins.activePinId}
            busyAnnotationId={pins.busyAnnotationId}
            brandColor={brandColor}
            openThreads={pins.openThreads}
            composer={composer}
            pendingPin={pins.pendingPin}
            composerRef={composerRef}
            defaultAuthorName={defaultAuthorName}
            onTogglePinMode={() => {
              pins.setPinMode(v => !v);
              if (isMobile) setAnnotationsOpen(false);
            }}
            onClose={() => setAnnotationsOpen(false)}
            onFilter={pins.setStatusFilter}
            onRefresh={() => void fetchAnnotations()}
            onToggleThread={(annId, nextOpen) =>
              pins.setOpenThreads((prev) => ({ ...prev, [annId]: nextOpen }))
            }
            onToggleStatus={(ann) => void pins.handleToggleAnnotationStatus(ann)}
            onLocate={(ann) => {
              if (isMobile) setAnnotationsOpen(false);
              requestAnimationFrame(() => pins.handleJumpToPin(ann));
            }}
            readReplyDraft={(annId) => pins.replyDrafts.read(annId)}
            writeReplyDraft={(annId, text) => pins.replyDrafts.write(annId, text)}
            onReply={pins.handleAddComment}
            onClearPin={() => pins.setPendingPin(null)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
