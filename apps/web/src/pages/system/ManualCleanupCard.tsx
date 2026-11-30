import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FolderX, RefreshCw, ShieldAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { formatDateTime } from './format';

type CleanupStatusFilter = 'pending' | 'resolved' | 'all';
type CleanupItem = Awaited<ReturnType<typeof api.listManualCleanup>>['items'][number];

const KIND_LABELS: Record<string, string> = {
  page_journal: '页面事务日志',
  page_dir: '页面原型目录',
  project_dir: '项目资产目录',
  attachment: '工单附件',
  orphan_asset: '孤儿资源',
};

export function ManualCleanupCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [status, setStatus] = useState<CleanupStatusFilter>('pending');
  const [items, setItems] = useState<CleanupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [dispositions, setDispositions] = useState<Record<number, 'cleaned' | 'retained'>>({});
  const [resolvingId, setResolvingId] = useState<number | null>(null);

  const loadItems = useCallback(
    async (filter: CleanupStatusFilter, manual = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.listManualCleanup({ status: filter, limit: 100 });
        setItems(res.items);
        if (manual) onNotify(`已刷新人工清理队列（${res.items.length} 条）`, 'info');
      } catch (err) {
        const msg = err instanceof Error ? err.message : '读取人工清理队列失败';
        setErrorMsg(msg);
        if (manual) onNotify(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void loadItems(status, false);
  }, [status, loadItems]);

  const handleResolve = async (item: CleanupItem) => {
    const note = (notes[item.id] ?? '').trim();
    const disposition = dispositions[item.id] ?? 'cleaned';
    if (!note) {
      onNotify('请先填写人工核对记录后再提交处置', 'error');
      return;
    }
    setResolvingId(item.id);
    try {
      await api.resolveManualCleanup(item.id, { disposition, note });
      onNotify(
        disposition === 'cleaned' ? '已标记为已手动清理并解除路径占用' : '已标记为确认保留',
        'success'
      );
      setNotes((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      await loadItems(status, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '提交人工清理处置失败', 'error');
    } finally {
      setResolvingId(null);
    }
  };

  const pendingCount = items.filter((it) => it.disposition === null).length;

  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FolderX className="h-4 w-4 text-amber-600" />
            <h3 className="text-sm font-semibold text-stone-900">磁盘人工清理队列</h3>
            {status !== 'resolved' && pendingCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                <ShieldAlert className="h-3 w-3" />
                {pendingCount} 条待处置
              </span>
            )}
          </div>
          <p className="text-xs text-stone-500">
            当磁盘文件或事务目录自动回收失败时会登记到此清单；未处置记录会保护同名项目 slug 与便携包导入不被静默覆盖。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
            {(
              [
                ['pending', '待处置'],
                ['resolved', '已处置'],
                ['all', '全部'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatus(val)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  status === val ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            loading={loading}
            onClick={() => void loadItems(status, true)}
          >
            刷新
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {!loading && !errorMsg && items.length === 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{status === 'pending' ? '当前无待人工清理的磁盘残留项。' : '当前筛选条件下暂无记录。'}</span>
        </div>
      )}

      {items.length > 0 && (
        <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
          {items.map((item) => {
            const isPending = item.disposition === null;
            const disposition = dispositions[item.id] ?? 'cleaned';
            const note = notes[item.id] ?? '';
            return (
              <div key={item.id} className="space-y-2 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-700">
                      {KIND_LABELS[item.kind] ?? item.kind}
                    </span>
                    <code className="rounded bg-stone-50 px-1.5 py-0.5 font-mono text-[11px] text-stone-800">
                      {item.root}/{item.relativePath}
                    </code>
                    {item.sourceId && (
                      <span className="text-stone-400">来源：{item.sourceId}</span>
                    )}
                  </div>
                  <span className="text-stone-400">登记于 {formatDateTime(item.recordedAt)}</span>
                </div>

                <div className="text-stone-600">原因：{item.reason || '自动回收未完成'}</div>

                {isPending ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select
                      aria-label={`清理项 ${item.id} 处置方式`}
                      value={disposition}
                      onChange={(e) =>
                        setDispositions((prev) => ({
                          ...prev,
                          [item.id]: e.target.value === 'retained' ? 'retained' : 'cleaned',
                        }))
                      }
                      className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs text-stone-800"
                    >
                      <option value="cleaned">已手动清理（解除路径保护）</option>
                      <option value="retained">确认保留（归档记录）</option>
                    </select>
                    <input
                      type="text"
                      aria-label={`清理项 ${item.id} 核对记录`}
                      value={note}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="填写核对记录（例如：已确认磁盘目录为空并手工删除）"
                      className="min-w-[240px] flex-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-800 placeholder:text-stone-400"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      loading={resolvingId === item.id}
                      disabled={resolvingId !== null}
                      onClick={() => void handleResolve(item)}
                    >
                      确认处置
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-stone-500">
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                      {item.disposition === 'cleaned' ? '已手动清理' : '已确认保留'}
                    </span>
                    {item.note && <span>记录：{item.note}</span>}
                    {item.resolvedBy && <span>处置人：{item.resolvedBy}</span>}
                    {item.resolvedAt && <span>时间：{formatDateTime(item.resolvedAt)}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
