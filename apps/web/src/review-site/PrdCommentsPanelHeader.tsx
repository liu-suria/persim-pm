import { Crosshair, MapPin, RefreshCw, X } from 'lucide-react';

export type PrdCommentFilter = 'all' | 'open' | 'resolved';

/** Top of the PRD comments panel: title and count, pin mode, close, the status filter and refresh. */
export function PrdCommentsPanelHeader({
  total, openCount, resolvedCount, readOnly, pinMode, canPin, onTogglePinMode, onClose, filter, onFilter, loading, onRefresh,
}: {
  total: number;
  openCount: number;
  resolvedCount: number;
  readOnly: boolean;
  pinMode: boolean;
  canPin: boolean;
  onTogglePinMode: () => void;
  onClose: () => void;
  filter: PrdCommentFilter;
  onFilter: (filter: PrdCommentFilter) => void;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-[#efe8df] px-4 py-3">
    <div className="flex items-center gap-2">
      <MapPin className="h-4 w-4 text-review-700" />
      <h2 className="text-sm font-semibold text-ink">PRD 评论</h2>
      <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
        {total}
      </span>
    </div>
    <div className="flex items-center gap-1">
      {!readOnly && (
        <button
          type="button"
          onClick={onTogglePinMode}
          disabled={!canPin}
          className={[
            'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition disabled:opacity-50',
            pinMode
              ? 'border-amber-500 bg-amber-500 text-white'
              : 'border-[#e6dfd7] bg-[#fbf9f5] text-ink-secondary hover:bg-subtle hover:text-ink',
          ].join(' ')}
          title="在文档正文点击打点"
        >
          <Crosshair className="h-3 w-3" />
          <span>{pinMode ? '退出打点' : '正文打点'}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition hover:bg-subtle hover:text-ink"
        aria-label="收起评论面板"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  </div>

  <div className="flex items-center justify-between border-b border-[#f1eae0] bg-[#fbf9f5] px-4 py-2">
    <div className="flex items-center gap-1">
      {(
        [
          { id: 'all', label: `全部 (${total})` },
          { id: 'open', label: `待处理 (${openCount})` },
          {
            id: 'resolved',
            label: `已完成 (${resolvedCount})`,
          },
        ] as const
      ).map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onFilter(tab.id)}
          className={[
            'rounded-md px-2 py-1 text-[11.5px] font-medium transition',
            filter === tab.id
              ? 'bg-white text-ink shadow-2xs ring-1 ring-[#e6dfd7]'
              : 'text-ink-muted hover:text-ink',
          ].join(' ')}
        >
          {tab.label}
        </button>
      ))}
    </div>
    <button aria-label="刷新评论"
      type="button"
      onClick={onRefresh}
      disabled={loading}
      className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:bg-[#efe8df] hover:text-ink"
      title="刷新评论"
    >
      <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
    </button>
  </div>
    </>
  );
}
