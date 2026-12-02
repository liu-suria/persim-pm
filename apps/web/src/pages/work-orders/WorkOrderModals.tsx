import { useRef, useState, type FormEvent } from 'react';
import { api, type WorkOrderLessonItem } from '../../lib/api';
import { confirmMessage } from '../../components/ui/feedback';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { Lightbulb, RefreshCw, Scissors, X } from 'lucide-react';
import type { PageItem } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

export interface ReworkWorkOrderModalProps {
  open: boolean;
  orderTitle: string;
  openAnnotationCount: number;
  reworkNote: string;
  busy: boolean;
  onChangeNote: (val: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function ReworkWorkOrderModal({
  open,
  orderTitle,
  openAnnotationCount,
  reworkNote,
  busy,
  onChangeNote,
  onSubmit,
  onClose,
}: ReworkWorkOrderModalProps) {
  if (!open) return null;
  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={() => !busy && onClose()}
      />
      <form
        onSubmit={onSubmit}
        className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-amber-600" />
            <span>发起 AI 返工</span>
          </h3>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={onClose} />
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed">
            将为协作工单「<span className="font-semibold">{orderTitle}</span>」发起返工，并自动附带当前{' '}
            <span className="font-bold text-brand">{openAnnotationCount}</span> 条未解决的 原型画布评论给 AI。
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">
              本轮返工整体说明（可选）
            </label>
            <textarea
              rows={4}
              autoFocus
              value={reworkNote}
              onChange={(e) => onChangeNote(e.target.value)}
              placeholder="补充本轮返工的重点要求、优先级或验收预期（将连同 原型画布打点评论一并发送给 AI）..."
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="warning"
            icon={RefreshCw}
            loading={busy}
            type="submit"
            disabled={busy || (openAnnotationCount === 0 && !reworkNote.trim())}
            title={openAnnotationCount === 0 && !reworkNote.trim() ? '没有未处理的评论，请先填写返工说明' : undefined}
          >
            <span>带着 {openAnnotationCount} 条评论发起返工</span>
          </Button>
        </div>
      </form>
    </div>
  );
}

export interface RescopeWorkOrderModalProps {
  open: boolean;
  title: string;
  goal: string;
  reason: string;
  reqPages: Array<Pick<PageItem, "id" | "code" | "title">>;
  keepPageIds: string[];
  busy: boolean;
  onChangeTitle: (val: string) => void;
  onChangeGoal: (val: string) => void;
  onChangeReason: (val: string) => void;
  onChangeKeepPageIds: (updater: (prev: string[]) => string[]) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

export function RescopeWorkOrderModal({
  open,
  title,
  goal,
  reason,
  reqPages,
  keepPageIds,
  busy,
  onChangeTitle,
  onChangeGoal,
  onChangeReason,
  onChangeKeepPageIds,
  onSubmit,
  onClose,
}: RescopeWorkOrderModalProps) {
  if (!open) return null;
  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={() => !busy && onClose()}
      />
      <form
        onSubmit={onSubmit}
        className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <Scissors className="w-4 h-4 text-amber-600" />
            <span>范围调整</span>
          </h3>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={onClose} />
        </div>
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">协作工单标题 *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => onChangeTitle(e.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">调整后交付目标</label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => onChangeGoal(e.target.value)}
              placeholder="明确本期保留的核心交付目标与削减内容..."
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
            />
          </div>

          {reqPages.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-stone-700">
                  本期保留页面（取消勾选的页面将移出本期并标记为已废弃）
                </label>
                <span className="text-[11px] text-stone-400 font-mono">
                  保留 {keepPageIds.length}/{reqPages.length}
                </span>
              </div>
              <div className="rounded-xl border border-line bg-canvas/50 p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                {reqPages.map((pg) => {
                  const checked = keepPageIds.includes(pg.id);
                  return (
                    <label
                      key={pg.id}
                      className="flex items-center gap-2 text-xs text-stone-800 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-white"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onChangeKeepPageIds((prev) =>
                            e.target.checked
                              ? [...prev, pg.id]
                              : prev.filter((id) => id !== pg.id)
                          )
                        }
                        className="rounded border-stone-300 text-brand focus:ring-brand"
                      />
                      <span className="font-mono text-[11px] text-brand">{pg.code}</span>
                      <span className="truncate">{pg.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              调整原因（可选，将记录在协作时间线）
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => onChangeReason(e.target.value)}
              placeholder="例如：首期优先上线主流程，统计报表延后至下个迭代"
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>
        </div>
        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button variant="warning" loading={busy} type="submit" disabled={busy}>
            <span>确认调整范围</span>
          </Button>
        </div>
      </form>
    </div>
  );
}

export function CaptureLessonModal({projectId, orderId, orderTitle, onClose}: {
  projectId: string;
  orderId: string;
  orderTitle: string;
  onClose: () => void;
}) {
  const initialTitle = orderTitle + ' · 复盘经验';
  const [title, onChangeTitle] = useState(initialTitle);
  const [category, onChangeCategory] = useState('workflow');
  const [summary, onChangeSummary] = useState('');
  const [saved, setSaved] = useState<WorkOrderLessonItem | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const dirty = !saved && (title !== initialTitle || category !== 'workflow' || Boolean(summary));
  useUnsavedChangesGuard('work-order-lesson', dirty, '工单复盘经验');
  const close = async () => {
    if (pending.current) return;
    if (!dirty || await confirmMessage('放弃这份尚未保存的复盘经验？', {confirmLabel:'放弃修改', cancelLabel:'继续填写'})) onClose();
  };
  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current || saved || !title.trim() || !summary.trim()) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      setSaved(await api.createLesson({projectId,workOrderId:orderId,title:title.trim(),category,summary:summary.trim()}));
    } catch (err) {
      setError(errorText(err, '复盘保存失败，请重试'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={() => void close()}
      />
      <form
        role="dialog" aria-modal="true" aria-label="沉淀复盘经验"
        onSubmit={onSubmit}
        className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-brand" />
            <span>沉淀复盘经验</span>
          </h3>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={() => void close()} />
        </div>
        {saved ? <div role="status" className="space-y-2 p-5">
          <p className="font-semibold">复盘经验已保存</p>
          <p>{saved.title}</p><p className="whitespace-pre-wrap">{saved.summary}</p>
          <p className="text-xs text-stone-600">可在产品方法库的「复盘与采纳」查看。</p>
        </div> : <fieldset disabled={busy} className="p-5 space-y-4">
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">经验标题 *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => onChangeTitle(e.target.value)}
                placeholder="例如：移动端支付弹窗必须包含超时兜底态"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">分类</label>
              <select
                value={category}
                onChange={(e) => onChangeCategory(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                <option value="workflow">协作流程</option>
                <option value="prd">PRD 规范</option>
                <option value="prototype">原型设计</option>
                <option value="api">接口契约</option>
                <option value="qa">验收质量</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              复盘总结与可执行建议 *
            </label>
            <textarea
              rows={5}
              required
              value={summary}
              onChange={(e) => onChangeSummary(e.target.value)}
              placeholder="记录本次返工/验收中暴露的问题、根因以及下次可直接复用的规则..."
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
            />
          </div>
        </fieldset>}
        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex justify-end gap-2">
          <Button disabled={busy} onClick={() => void close()}>
            {saved ? '返回工单' : '取消'}
          </Button>
          {!saved && <Button
            variant="primary"
            loading={busy}
            type="submit"
            disabled={busy || !title.trim() || !summary.trim()}
          >
            <span>保存到经验库</span>
          </Button>}
        </div>
      </form>
    </div>
  );
}
