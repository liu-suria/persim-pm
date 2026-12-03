import { useLinkedItemFocus } from '../../lib/focus-linked-item';
import { confirmMessage } from '../../components/ui/feedback';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowRightCircle, ExternalLink, RefreshCw, Tag, Trash2 } from 'lucide-react';
import type { PageItem } from '@persim/shared';
import { api, type AnnotationItem } from '../../lib/api';
import { CATEGORY_OPTIONS, circledIndex } from './constants';
import { Button } from '../../components/ui/Button';
import { errorText } from '@persim/shared';
import { workbenchRoleLabel } from '../../lib/labels';

interface WorkOrderAnnotationsCardProps {
  focusId?: string;
  signedInName?: string | null;
  annotations: AnnotationItem[];
  openCount: number;
  allPages: PageItem[];
  selectedPageId: string;
  activePinId: string | null;
  loading: boolean;
  converting: boolean;
  onSelectPin: (id: string) => void;
  onSelectPage: (pageId: string) => void;
  onRefresh?: () => void;
  onConvertToWorkOrder: () => void;
  onAnnotationsChange: Dispatch<SetStateAction<AnnotationItem[]>>;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function WorkOrderAnnotationsCard({
  signedInName, focusId,
  annotations,
  openCount,
  allPages,
  selectedPageId,
  activePinId,
  loading,
  converting,
  onSelectPin,
  onSelectPage,
  onRefresh,
  onConvertToWorkOrder,
  onAnnotationsChange,
  onNotify,
}: WorkOrderAnnotationsCardProps) {
  const focus = useLinkedItemFocus();
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingAnnText, setEditingAnnText] = useState('');
  const [annCommentDrafts, setAnnCommentDrafts] = useState<Record<string, string>>({});
  const [annCommentBusyId, setAnnCommentBusyId] = useState<string | null>(null);

  const handleToggleAnnotationStatus = async (ann: AnnotationItem) => {
    const nextStatus = ann.status === 'open' ? 'resolved' : 'open';
    try {
      const updated = await api.updateAnnotation(ann.id, { status: nextStatus });
      onAnnotationsChange((prev) => prev.map((a) => (a.id === ann.id ? updated : a)));
      onNotify(nextStatus === 'resolved' ? '评论已标记完成' : '评论已重新打开', 'info');
    } catch (err) {
      onNotify(errorText(err, '更新评论状态失败'), 'error');
    }
  };

  const handleSaveAnnotationEdit = async (ann: AnnotationItem) => {
    const trimmed = editingAnnText.trim();
    if (!trimmed) return;
    try {
      const updated = await api.updateAnnotation(ann.id, { content: trimmed });
      onAnnotationsChange((prev) => prev.map((a) => (a.id === ann.id ? updated : a)));
      setEditingAnnId(null);
      setEditingAnnText('');
      onNotify('评论内容已修改', 'success');
    } catch (err) {
      onNotify(errorText(err, '修改评论失败'), 'error');
    }
  };

  const handleDeleteAnnotation = async (ann: AnnotationItem) => {
    if (!(await confirmMessage('确定删除这条评论吗？'))) return;
    try {
      await api.deleteAnnotation(ann.id);
      onAnnotationsChange((prev) => prev.filter((a) => a.id !== ann.id));
      onNotify('评论已删除', 'info');
    } catch (err) {
      onNotify(errorText(err, '删除评论失败'), 'error');
    }
  };

  const handleAddAnnotationComment = async (ann: AnnotationItem) => {
    const text = (annCommentDrafts[ann.id] ?? '').trim();
    if (!text || annCommentBusyId) return;
    setAnnCommentBusyId(ann.id);
    try {
      const updated = await api.addAnnotationComment(ann.id, {
        content: text,
        authorName: signedInName?.trim() || workbenchRoleLabel('pm'),
        authorRole: 'pm',
      });
      onAnnotationsChange((prev) => prev.map((a) => (a.id === ann.id ? updated : a)));
      setAnnCommentDrafts((prev) => ({ ...prev, [ann.id]: '' }));
    } catch (err) {
      onNotify(errorText(err, '发送回复失败'), 'error');
    } finally {
      setAnnCommentBusyId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
      <div className="px-4 py-3 border-b border-stone-100 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-brand" />
          <span>原型打点评论列表</span>
          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-brand-soft text-brand-ink">
            {openCount} 待处理 / {annotations.length}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {onRefresh && (
            <Button
              size="xs"
              icon={RefreshCw}
              loading={loading}
              disabled={loading}
              onClick={onRefresh}
              title="从原型评审页同步最新打点评论"
            >
              <span>刷新评论</span>
            </Button>
          )}
          {openCount > 0 && selectedPageId && (
            <Button
              variant="primary"
              size="xs"
              icon={ArrowRightCircle}
              loading={converting}
              disabled={converting}
              onClick={onConvertToWorkOrder}
              title="将当前需求待处理评论打包生成新的协作工单"
            >
              <span>评论转协作工单</span>
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-6 text-center text-xs text-stone-400">加载评论中...</div>
      ) : annotations.length === 0 ? (
        <div className="p-6 text-center space-y-1.5">
          <div className="text-xs font-semibold text-stone-600">当前暂无原型打点评论</div>
          <p className="text-[11px] text-stone-400">
            点击上方「打开原型去打点」在新标签页打点，完成后点「刷新评论」同步回本单。
          </p>
        </div>
      ) : (
        <div className="divide-y divide-stone-100 max-h-[480px] overflow-y-auto">
          {annotations.map((ann, idx) => {
            const catMeta = CATEGORY_OPTIONS.find((c) => c.value === ann.category);
            const isActive = activePinId === ann.id;
            const isResolved = ann.status === 'resolved';
            const isEditing = editingAnnId === ann.id;
            const linkedPage = ann.pageId
              ? allPages.find((p) => p.id === ann.pageId)
              : null;
            const annComments = ann.comments ?? [];
            return (
              <div
                key={ann.id}
                ref={ann.id===focusId ? focus : undefined}
                tabIndex={ann.id===focusId ? -1 : undefined}
                onClick={() => onSelectPin(ann.id)}
                className={`p-3.5 space-y-2 transition ${
                  isActive ? 'bg-brand-soft/60' : 'hover:bg-canvas'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-xs font-bold ${
                        isResolved ? 'text-emerald-600' : 'text-brand'
                      }`}
                    >
                      {circledIndex(idx)}
                    </span>
                    {linkedPage && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPage(linkedPage.id);
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200/70 hover:bg-sky-100 transition cursor-pointer"
                        title="在新标签页打开该原型页面查看定位"
                      >
                        <span>
                          {linkedPage.code} · {linkedPage.title}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </button>
                    )}
                    {!linkedPage && ann.targetType === 'requirement' && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200/70">
                        需求评论
                      </span>
                    )}
                    {catMeta && (
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${catMeta.badge}`}
                      >
                        {catMeta.label}
                      </span>
                    )}
                    {ann.elementTag && (
                      <span className="text-[10px] font-mono text-stone-400">
                        &lt;{ann.elementTag}&gt;
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => void handleToggleAnnotationStatus(ann)}
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-lg border transition ${
                        isResolved
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      {isResolved ? '已完成' : '标记完成'}
                    </button>
                    <Button
                      size="xs"
                      onClick={() => {
                        setEditingAnnId(ann.id);
                        setEditingAnnText(ann.content || ann.body);
                      }}
                    >
                      修改
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDeleteAnnotation(ann)}
                      title="删除评论"
                    />
                  </div>
                </div>

                {isEditing ? (
                  <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
                    <textarea
                      rows={2}
                      value={editingAnnText}
                      onChange={(e) => setEditingAnnText(e.target.value)}
                      className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAnnId(null);
                          setEditingAnnText('');
                        }}
                        className="px-2 py-0.5 text-[11px] text-stone-500 hover:text-stone-800"
                      >
                        取消
                      </button>
                      <Button variant="primary" size="xs" onClick={() => void handleSaveAnnotationEdit(ann)}>
                        保存
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p
                    className={`text-xs leading-relaxed ${
                      isResolved ? 'text-stone-400 line-through' : 'text-stone-800'
                    }`}
                  >
                    {ann.content || ann.body}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 text-[10px] text-stone-400">
                  <span className="truncate font-mono">
                    {ann.cssSelector || ann.selector || ''}
                  </span>
                  <span className="shrink-0 font-medium text-stone-500">
                    {ann.authorName || ann.author || '评审人'}
                  </span>
                </div>

                {/* Threaded comments on this annotation */}
                <div
                  className="pt-1.5 border-t border-stone-100 space-y-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {annComments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg bg-stone-50 px-2.5 py-1.5 text-[11px] text-stone-700"
                    >
                      <span className="font-semibold text-stone-900 mr-1.5">
                        {c.authorName}:
                      </span>
                      <span>{c.content}</span>
                    </div>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={annCommentDrafts[ann.id] ?? ''}
                      onChange={(e) =>
                        setAnnCommentDrafts((prev) => ({
                          ...prev,
                          [ann.id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddAnnotationComment(ann);
                        }
                      }}
                      placeholder="回复该评论..."
                      className="flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-800 placeholder:text-stone-400 focus:border-brand focus:outline-none"
                    />
                    <Button
                      variant="primary"
                      size="xs"
                      disabled={
                        annCommentBusyId === ann.id ||
                        !(annCommentDrafts[ann.id] ?? '').trim()
                      }
                      onClick={() => void handleAddAnnotationComment(ann)}
                    >
                      回复
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
