import type { RefObject } from 'react';
import { Loader2, MapPin } from 'lucide-react';
import { PrdCommentCard } from '../PrdCommentCard';
import { PrdCommentComposer, type usePrdCommentComposer } from '../PrdCommentComposer';
import { PrdCommentsPanelHeader } from '../PrdCommentsPanelHeader';
import type { PendingPin } from '../prd-reader-helpers';
import type { ReviewAnnotation, ReviewRequirement } from '../types';

interface PrdAnnotationsPanelProps {
  requirement: ReviewRequirement;
  requirementAnnotations: ReviewAnnotation[];
  openAnnotationCount: number;
  visibleAnnotations: ReviewAnnotation[];
  positionedOpenPins: ReviewAnnotation[];
  readOnly: boolean;
  pinMode: boolean;
  canPin: boolean;
  statusFilter: 'all' | 'open' | 'resolved';
  statusError: string;
  annotationsLoading: boolean;
  annotationsError: string;
  activePinId: string | null;
  busyAnnotationId: string | null;
  brandColor: string;
  openThreads: Record<string, boolean>;
  composer: ReturnType<typeof usePrdCommentComposer>;
  pendingPin: PendingPin | null;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  defaultAuthorName: string;
  onTogglePinMode: () => void;
  onClose: () => void;
  onFilter: (filter: 'all' | 'open' | 'resolved') => void;
  onRefresh: () => void;
  onToggleThread: (annId: string, nextOpen: boolean) => void;
  onToggleStatus: (ann: ReviewAnnotation) => void;
  onLocate: (ann: ReviewAnnotation) => void;
  readReplyDraft: (annId: string) => string;
  writeReplyDraft: (annId: string, text: string) => void;
  onReply: (ann: ReviewAnnotation, text: string) => Promise<void>;
  onClearPin: () => void;
}

export function PrdAnnotationsPanel({
  requirement,
  requirementAnnotations,
  openAnnotationCount,
  visibleAnnotations,
  positionedOpenPins,
  readOnly,
  pinMode,
  canPin,
  statusFilter,
  statusError,
  annotationsLoading,
  annotationsError,
  activePinId,
  busyAnnotationId,
  brandColor,
  openThreads,
  composer,
  pendingPin,
  composerRef,
  defaultAuthorName,
  onTogglePinMode,
  onClose,
  onFilter,
  onRefresh,
  onToggleThread,
  onToggleStatus,
  onLocate,
  readReplyDraft,
  writeReplyDraft,
  onReply,
  onClearPin,
}: PrdAnnotationsPanelProps) {
  return (
    <aside
      id="prd-comment-panel"
      aria-label="PRD 评论"
      className="relative flex h-full w-full max-w-[360px] shrink-0 flex-col border-l border-[#e6dfd7] bg-white shadow-[-4px_0_16px_rgba(28,25,23,0.04)]"
    >
        <PrdCommentsPanelHeader
          total={requirementAnnotations.length}
          openCount={openAnnotationCount}
          resolvedCount={requirementAnnotations.filter((a) => a.status === 'resolved').length}
          readOnly={readOnly}
          pinMode={pinMode}
          canPin={canPin}
          onTogglePinMode={onTogglePinMode}
          onClose={onClose}
          filter={statusFilter}
          onFilter={onFilter}
          loading={annotationsLoading}
          onRefresh={onRefresh}
        />

        {/* Pins List */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {statusError && <p role="alert" className="text-xs text-rose-700">{statusError}</p>}
          {annotationsError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {annotationsError}{' '}
              <button type="button" className="ml-2 underline" onClick={onRefresh}>
                重试
              </button>
            </div>
          )}

          {annotationsLoading && requirementAnnotations.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-xs text-ink-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在加载评论…
            </div>
          ) : !annotationsError && visibleAnnotations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#e6dfd7] bg-canvas px-4 py-10 text-center">
              <MapPin className="mx-auto mb-2 h-5 w-5 text-stone-400" />
              <p className="text-xs font-medium text-ink-secondary">
                {statusFilter === 'all' ? (
                  '暂无评论'
                ) : (
                  <>
                    当前筛选下暂无评论。
                    <button className="underline" onClick={() => onFilter('all')}>
                      清空筛选
                    </button>
                  </>
                )}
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
                <PrdCommentCard
                  key={ann.id}
                  ann={ann}
                  requirementId={requirement.id}
                  pinNumber={positionedOpenPins.findIndex((p) => p.id === ann.id) + 1}
                  isSelected={activePinId === ann.id}
                  readOnly={readOnly}
                  busy={busyAnnotationId === ann.id}
                  brandColor={brandColor}
                  threadOpen={threadOpen}
                  onToggleThread={() => onToggleThread(ann.id, !threadOpen)}
                  onToggleStatus={() => onToggleStatus(ann)}
                  onLocate={() => onLocate(ann)}
                  replyDraft={readReplyDraft(ann.id)}
                  onReplyDraft={text => writeReplyDraft(ann.id, text)}
                  onReply={(text) => onReply(ann, text)}
                />
              );
            })
          )}
        </div>

        {!readOnly && (
          <PrdCommentComposer
            composer={composer}
            pendingPin={pendingPin}
            onClearPin={onClearPin}
            textareaRef={composerRef}
            requirementCode={requirement.code}
            defaultAuthorName={defaultAuthorName}
          />
        )}
      </aside>
  );
}
