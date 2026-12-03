import type { PageGraphEdge, PageGraphNode, PageLinkKind } from '@persim/shared';
import { Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';

const LINK_TYPE_META: Record<PageLinkKind, { label: string; cls: string }> = {
  same_end: { label: '页面跳转', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  // Legacy rows only: new cross-endpoint links are no longer accepted.
  cross_end: { label: '跨端流转', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  modal_sub: { label: '弹窗/子页', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
};

const ORIGIN_LABEL: Record<string, string> = {
  manual: '手动补线',
  auto_scan: '自动扫描',
  ai_declared: 'AI 标注',
};

/**
 * One jump in the node inspector. `upstream` shows the page that links here (green); `downstream` shows
 * where this page goes (amber, or rose when the target no longer exists). Manual links can be deleted.
 */
export function PageEdgeCard({ edge, direction, other, readOnly, deleting, onOpen, onDelete }: {
  edge: PageGraphEdge;
  direction: 'upstream' | 'downstream';
  /** The page at the other end, when it is in the graph. */
  other?: PageGraphNode;
  readOnly: boolean;
  deleting: boolean;
  onOpen: (nodeId: string) => void;
  onDelete: () => void;
}) {
  const meta = LINK_TYPE_META[edge.linkType] ?? LINK_TYPE_META.same_end;
  const up = direction === 'upstream';
  const broken = !up && edge.broken;
  const frame = up ? 'border-emerald-200/80 bg-emerald-50/30' : broken ? 'border-rose-200 bg-rose-50/40' : 'border-amber-200/80 bg-amber-50/30';
  const code = up ? other?.code || edge.sourcePageId : other?.code || edge.targetCode || '未知目标';
  const title = up ? other?.title || '未知页面' : other?.title || (broken ? '目标页面不存在（断链）' : '已过滤页面');
  return (
    <div className={`rounded-xl border p-2.5 flex items-start justify-between gap-2 ${frame}`}>
      <button
        type="button"
        disabled={!up && !other}
        onClick={() => other && onOpen(other.id)}
        className={`text-left min-w-0 flex-1 space-y-1 ${up ? '' : 'disabled:cursor-default'}`}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`font-mono text-[10px] font-semibold ${up ? 'text-emerald-800' : 'text-amber-800'}`}>{code}</span>
          <span className="text-xs font-semibold text-stone-900 truncate">{title}</span>
          {broken && (
            <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-rose-100 text-rose-700">断链</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
          <span className={`px-1.5 py-0.2 rounded border font-medium ${meta.cls}`}>{meta.label}</span>
          {edge.triggerLabel && <span className="text-stone-600">触发：{edge.triggerLabel}</span>}
          <span className="text-stone-400">· {ORIGIN_LABEL[edge.origin] ?? edge.origin}</span>
        </div>
        {edge.paramsNote && <div className="text-[10px] text-stone-500">参数：{edge.paramsNote}</div>}
      </button>
      {edge.origin === 'manual' && !readOnly && (
        <Button variant="danger" icon={Trash2} loading={deleting} iconOnly className="shrink-0" disabled={deleting}
          onClick={onDelete} title="删除手动连线" />
      )}
    </div>
  );
}
