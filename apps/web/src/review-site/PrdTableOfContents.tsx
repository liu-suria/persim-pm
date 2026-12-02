import { List, Search, X } from 'lucide-react';
import type { usePrdReadingProgress } from './usePrdReadingProgress';

type Toc = ReturnType<typeof usePrdReadingProgress>;
interface TocProps {
  toc: Toc;
  /** Open comments per chapter title. */
  pinCounts: Map<string, number>;
  brandColor: string;
}

/** The chapter list: indented by heading level, the current chapter marked, open comments counted. */
export function PrdTocLinks({ toc, pinCounts, brandColor }: TocProps) {
  return (
    <>
      {toc.filteredChapters.length === 0 ? (
  <div className="px-3 py-6 text-center text-xs text-[#a8a29e]">未找到匹配章节</div>
) : (
  toc.filteredChapters.map((ch) => {
    const isActive = toc.activeChapterId === ch.id;
    const indent = Math.max(0, ch.level - toc.minChapterLevel) * 14;
    const pinCount = pinCounts.get(ch.text) ?? 0;
    return (
      <button
        key={ch.id}
        type="button"
        onClick={() => toc.scrollToChapter(ch.id)}
        className={[
          'group flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] leading-snug transition',
          isActive
            ? 'bg-subtle font-semibold text-ink'
            : 'text-ink-secondary hover:bg-[#f7f4ef] hover:text-ink',
        ].join(' ')}
        style={{ paddingLeft: 10 + indent }}
        title={ch.text}
      >
        <span className="flex min-w-0 items-start gap-1.5">
          <span
            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full transition"
            style={{
              backgroundColor: isActive ? brandColor : '#D6CBC0',
            }}
          />
          <span className="line-clamp-2 break-words">{ch.text}</span>
        </span>
        {pinCount > 0 && (
          <span
            className="mt-0.5 inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-semibold text-amber-800"
            title={`该章节有 ${pinCount} 条待处理评论`}
          >
            {pinCount}
          </span>
        )}
      </button>
    );
  })
)}
    </>
  );
}

/** Wide screens: the chapter sidebar with a filter (six or more chapters) and reading progress. */
export function PrdTocSidebar({ projectName, ...props }: TocProps & { projectName: string }) {
  const { toc, pinCounts, brandColor } = props;
  return (
    <aside className="hidden w-[280px] shrink-0 flex-col border-r border-[#e6dfd7] bg-[#fbf9f5] lg:flex xl:w-[300px]">
      <div className="flex items-center justify-between border-b border-[#efe8df] px-4 py-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-ink-secondary">
          <List className="h-3.5 w-3.5" />
          章节目录
        </span>
        <span className="rounded bg-[#f1eae0] px-1.5 py-0.5 text-[10.5px] font-medium text-ink-muted">
          {toc.chapters.length}
        </span>
      </div>
      {toc.chapters.length >= 6 && (
        <div className="border-b border-[#efe8df] px-3 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#a8a29e]" />
            <input
              type="text"
              value={toc.tocQuery}
              onChange={(e) => toc.setTocQuery(e.target.value)}
              placeholder="筛选章节…"
              className="h-7 w-full rounded-md border border-[#e6dfd7] bg-white pr-7 pl-7 text-xs text-ink placeholder:text-[#a8a29e] focus:border-[#a89f93] focus:outline-none"
            />
            {toc.tocQuery && (
              <button
                type="button"
                onClick={() => toc.setTocQuery('')}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-[#a8a29e] hover:text-ink-secondary"
                aria-label="清空章节筛选"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}
      <nav
        aria-label="章节目录"
        className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3"
      >
        <PrdTocLinks toc={toc} pinCounts={pinCounts} brandColor={brandColor} />
      </nav>
      <div className="border-t border-[#efe8df] px-4 py-2.5 text-[11px] text-ink-muted">
        <div className="truncate font-medium text-ink-secondary">{projectName}</div>
        <div className="mt-0.5 flex items-center justify-between text-[#a8a29e]">

          <span>{toc.readPercent}%</span>
        </div>
      </div>
    </aside>
  );
}

/** Narrow screens: the chapter list folded above the document. */
export function PrdTocDrawer({ toc, pinCounts, brandColor }: TocProps) {
  return (
    <details className="mb-4 rounded-xl border border-[#e6dfd7] bg-white px-4 py-3 shadow-xs lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-[#44403C]">
          <span className="inline-flex items-center gap-1.5">
            <List className="h-3.5 w-3.5" />
            章节目录 ({toc.chapters.length})
          </span>
          <span className="text-[11px] font-normal text-ink-muted">点击展开</span>
        </summary>
        <nav className="mt-2.5 max-h-60 space-y-0.5 overflow-y-auto border-t border-[#f1eae0] pt-2">
          <PrdTocLinks toc={toc} pinCounts={pinCounts} brandColor={brandColor} />
        </nav>
      </details>
  );
}
