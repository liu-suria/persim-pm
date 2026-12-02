import { CheckCircle2, Clock, MapPin } from 'lucide-react';
import { brandBadgeStyle } from '../lib/brand';
import { formatTimestamp } from '../lib/format';
import { AnnotationCommentThread } from './AnnotationCommentThread';
import { getCategoryMeta, getDisplayAnchorText } from './prd-reader-helpers';
import type { ReviewAnnotation } from './types';

/** One comment in the PRD comments panel: pin number, category, status, anchor, text and reply thread. */
export function PrdCommentCard({
  ann, requirementId, pinNumber, isSelected, readOnly, busy, brandColor, threadOpen,
  onToggleThread, onToggleStatus, onLocate, replyDraft, onReplyDraft, onReply,
}: {
  ann: ReviewAnnotation;
  requirementId: string;
  /** Position among the open pins in the document gutter; 0 when it has none. */
  pinNumber: number;
  isSelected: boolean;
  readOnly: boolean;
  busy: boolean;
  brandColor: string;
  threadOpen: boolean;
  onToggleThread: () => void;
  onToggleStatus: () => void;
  onLocate: () => void;
  replyDraft: string;
  onReplyDraft: (text: string) => void;
  onReply: (text: string) => Promise<void>;
}) {
  const cat = getCategoryMeta(ann.category);
  const isResolved = ann.status === 'resolved';
  const anchorDisplay = getDisplayAnchorText(ann.anchorText, requirementId);
  return (
    <div
                              className={[
          'rounded-xl border p-3 transition-colors',
          isSelected
            ? 'border-amber-400 bg-amber-50/30 ring-1 ring-amber-200'
            : isResolved
              ? 'border-[#efe8df] bg-[#faf8f5] opacity-80 hover:border-[#dfd7cd]'
              : 'border-[#e6dfd7] bg-white shadow-2xs hover:border-[#d4c8ba]',
        ].join(' ')}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {pinNumber > 0 && (
              <span
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                style={brandBadgeStyle(isSelected ? brandColor : '#f59e0b')}
              >
                #{pinNumber}
              </span>
            )}
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${cat.pillClass}`}
            >
              {cat.label}
            </span>
            {isResolved ? (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700">
                <CheckCircle2 className="h-3 w-3" />
                已完成
              </span>
            ) : (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700">
                <Clock className="h-3 w-3" />
                待处理
              </span>
            )}
          </div>
          {!readOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                onToggleStatus();
              }}
              className="text-[11px] font-medium text-ink-muted transition hover:text-ink disabled:opacity-50"
            >
              {isResolved ? '重开' : '标记完成'}
            </button>
          )}
        </div>
        {anchorDisplay && (
          <button type="button" title="定位原文" onClick={() => {
            onLocate();
          }} className="mt-2 flex w-full items-start gap-1.5 rounded-md border border-[#efe8df] bg-[#fbf9f5] px-2 py-1.5 text-left text-[11.5px] leading-snug text-ink-secondary hover:border-[#d4c8ba]">
            <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
            <span className="line-clamp-2">{anchorDisplay}</span>
          </button>
        )}
        <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-[#292524]">
          {ann.content}
        </p>
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
          <span className="truncate font-medium text-ink-secondary">
            {ann.authorName}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {formatTimestamp(ann.createdAt)}
            {(!readOnly || (ann.comments?.length ?? 0) > 0) && (
              <button
                type="button"
                aria-expanded={threadOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleThread();
                }}
                className="font-medium text-ink-secondary transition hover:text-ink"
              >
                {(ann.comments?.length ?? 0) > 0 ? `回复 ${ann.comments!.length}` : '回复'}
              </button>
            )}
          </span>
        </div>
        {threadOpen && (
          <AnnotationCommentThread
            comments={ann.comments ?? []}
            canReply={!readOnly}
            brandColor={brandColor}
            draft={replyDraft}
            onDraftChange={onReplyDraft}
            onSubmit={onReply}
          />
        )}
      </div>
  );
}
