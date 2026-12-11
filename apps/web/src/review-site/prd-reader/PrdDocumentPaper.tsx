import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';
import { BookOpen, Clock, FileText, Hash, Loader2, RefreshCw } from 'lucide-react';
import { formatTimestamp } from '../../lib/format';
import { PriorityBadge, ReviewStatusBadge } from '../badges';
import type { ReviewAnnotation, ReviewRequirement } from '../types';

interface PrdDocumentPaperProps {
  projectName: string;
  requirement: ReviewRequirement;
  hideStatus: boolean;
  readingStats: { wordCount: number; readMinutes: number };
  chapterCount: number;
  error: string;
  markdown: string | null;
  articleRef: RefObject<HTMLElement | null>;
  articleFontClass: string;
  pinMode: boolean;
  documentBody: ReactNode;
  positionedOpenPins: ReviewAnnotation[];
  activePinId: string | null;
  brandColor: string;
  onRetry: () => void;
  onArticleClickForPin: (e: ReactMouseEvent<HTMLElement>) => void;
  onSelectGutterPin: (pinId: string) => void;
}

export function PrdDocumentPaper({
  projectName,
  requirement,
  hideStatus,
  readingStats,
  chapterCount,
  error,
  markdown,
  articleRef,
  articleFontClass,
  pinMode,
  documentBody,
  positionedOpenPins,
  activePinId,
  brandColor,
  onRetry,
  onArticleClickForPin,
  onSelectGutterPin,
}: PrdDocumentPaperProps) {
  return (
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
            <FileText className="h-3.5 w-3.5 text-stone-400" />
            约 {readingStats.wordCount.toLocaleString()} 字
          </span>
          {readingStats.readMinutes > 0 && (
            <span className="inline-flex items-center gap-1">
              <BookOpen className="h-3.5 w-3.5 text-stone-400" />
              预计阅读 {readingStats.readMinutes} 分钟
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Hash className="h-3.5 w-3.5 text-stone-400" />
            {chapterCount} 个章节
          </span>
          {requirement.updatedAt && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-stone-400" />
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
            onClick={onRetry}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重新加载
          </button>
        </div>
      ) : markdown === null ? (
        <div className="flex flex-col items-center justify-center py-16 text-sm text-ink-muted">
          <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-stone-400" />
          <span>正在加载需求文档正文…</span>
        </div>
      ) : !markdown ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#e6dfd7] bg-canvas py-16 text-center">
          <FileText className="mb-2 h-6 w-6 text-stone-400" />
          <p className="text-sm font-medium text-ink-secondary">暂无 PRD 正文内容</p>
          <p className="mt-1 text-xs text-ink-muted">该需求尚未生成或同步 Markdown 文档</p>
        </div>
      ) : (
        <div className="relative">
          <article
            ref={articleRef}
            onClick={onArticleClickForPin}
            className={[
              'min-w-0 break-words [&_[data-review-anchor]]:bg-amber-100 [&_[data-review-anchor]]:rounded [&_h1]:scroll-mt-20 [&_h2]:scroll-mt-20 [&_h3]:scroll-mt-20 [&_h4]:scroll-mt-20',
              articleFontClass,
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
                    onClick={() => onSelectGutterPin(pin.id)}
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
  );
}
