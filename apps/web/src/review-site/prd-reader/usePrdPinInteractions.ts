import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { replyToReviewAnnotation, toggleReviewAnnotationStatus } from '../app/useReviewAnnotations';
import { matchesSelection, visibleReviewAnnotations } from '../annotation-utils';
import {
  extractHeadingFromAnchor,
  type PendingPin,
} from '../prd-reader-helpers';
import { useTabDrafts } from '../review-session';
import type { ReviewAnnotation } from '../types';
import { computePinFromArticleClick, locateAndScrollToPin } from './prd-pin-dom';

interface UsePrdPinInteractionsParams {
  projectId: string;
  requirementId: string;
  readOnly: boolean;
  defaultAuthorName: string;
  authorRole: string;
  markdown: string | null;
  linkedAnnotationId: string;
  annotations: ReviewAnnotation[];
  setAnnotations: Dispatch<SetStateAction<ReviewAnnotation[]>>;
  chapters: Array<{ id: string; text: string }>;
  onScrollToChapter: (chapterId: string) => void;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  articleRef: RefObject<HTMLElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  onOpenAnnotations: () => void;
}

export function usePrdPinInteractions({
  projectId,
  requirementId,
  readOnly,
  defaultAuthorName,
  authorRole,
  markdown,
  linkedAnnotationId,
  annotations,
  setAnnotations,
  chapters,
  onScrollToChapter,
  scrollContainerRef,
  articleRef,
  composerRef,
  onOpenAnnotations,
}: UsePrdPinInteractionsParams) {
  const [pinMode, setPinMode] = useState(false);
  // The paragraph a draft comment is pinned to is part of the draft: kept in the tab's review session
  // with its text, so a reader remounted while the session is re-read sends it to the same place.
  const pinDrafts = useTabDrafts(`${projectId}:prd-comment-pin`);
  const savedPin = pinDrafts.read(requirementId);
  const pendingPin = useMemo<PendingPin | null>(() => {
    try { return savedPin ? (JSON.parse(savedPin) as PendingPin) : null; } catch { return null; }
  }, [savedPin]);
  const setPendingPin = (pin: PendingPin | null) =>
    pinDrafts.write(requirementId, pin ? JSON.stringify(pin) : '');

  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [busyAnnotationId, setBusyAnnotationId] = useState<string | null>(null);
  // v2.14.1 (A11): reply threads, same as the review drawer.
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  const replyDrafts = useTabDrafts(`${projectId}:prd-reply`);

  const requirementAnnotations = useMemo(
    () => annotations.filter((ann) => matchesSelection(ann, { type: 'requirement', id: requirementId })),
    [annotations, requirementId]
  );

  const openAnnotationCount = useMemo(
    () => requirementAnnotations.filter((ann) => ann.status === 'open').length,
    [requirementAnnotations]
  );

  const visibleAnnotations = useMemo(
    () => visibleReviewAnnotations(requirementAnnotations, statusFilter),
    [requirementAnnotations, statusFilter]
  );

  const chapterPinCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ann of requirementAnnotations) {
      if (ann.status !== 'open') continue;
      const heading = extractHeadingFromAnchor(ann.anchorText);
      if (heading) counts.set(heading, (counts.get(heading) ?? 0) + 1);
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

  const handleArticleClickForPin = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (!pinMode || readOnly) return;
      const article = articleRef.current;
      if (!article) return;

      e.preventDefault();
      e.stopPropagation();

      setPendingPin(computePinFromArticleClick(article, e.target as HTMLElement | null));
      setPinMode(false);
      onOpenAnnotations();
      window.setTimeout(() => composerRef.current?.focus(), 60);
    },
    [pinMode, readOnly, articleRef, composerRef, onOpenAnnotations]
  );

  const handleJumpToPin = useCallback(
    (ann: ReviewAnnotation) => {
      setActivePinId(ann.id);
      const container = scrollContainerRef.current;
      const article = articleRef.current;
      if (!container || !article) return;
      locateAndScrollToPin({
        container,
        article,
        ann,
        requirementId,
        chapters,
        onScrollToChapter,
      });
    },
    [chapters, onScrollToChapter, requirementId, scrollContainerRef, articleRef]
  );

  const followedPin = useRef('');
  useEffect(() => {
    if (!markdown || !linkedAnnotationId || followedPin.current === linkedAnnotationId) return;
    const annotation = requirementAnnotations.find(item => item.id === linkedAnnotationId);
    if (!annotation) return;
    followedPin.current = linkedAnnotationId;
    handleJumpToPin(annotation);
  }, [markdown, linkedAnnotationId, requirementAnnotations, handleJumpToPin]);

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

  const handleAddComment = async (ann: ReviewAnnotation, text: string) => {
    const sent = replyDrafts.receipt(ann.id);
    await replyToReviewAnnotation(projectId, ann, text, defaultAuthorName || '项目成员', authorRole, setAnnotations);
    replyDrafts.clearIfUnchanged(sent);
  };

  return {
    pinMode,
    setPinMode,
    pendingPin,
    setPendingPin,
    activePinId,
    setActivePinId,
    statusError,
    statusFilter,
    setStatusFilter,
    busyAnnotationId,
    openThreads,
    setOpenThreads,
    replyDrafts,
    requirementAnnotations,
    openAnnotationCount,
    visibleAnnotations,
    chapterPinCounts,
    positionedOpenPins,
    handleArticleClickForPin,
    handleJumpToPin,
    handleToggleAnnotationStatus,
    handleAddComment,
  };
}
