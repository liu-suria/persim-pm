import { useState, type FormEvent } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { RequirementItem } from '@persim/shared';
import { errorText } from '@persim/shared';
import { api, type PageGraphNode } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useMountedRef } from '../../hooks/useMountedRef';

/**
 * Starts a revision of a graph page: copies its prototype into a page of the chosen requirement (by
 * default another requirement than the source's) and records the source. The source page is untouched.
 */
export function ClonePageModal({ node, requirements, upstreamCount, downstreamCount, onClose, onCreated, onError, busyRef, pageActive }: {
  node: PageGraphNode;
  requirements: RequirementItem[];
  upstreamCount: number;
  downstreamCount: number;
  onClose: () => void;
  onCreated: (requirementId: string, page: { id: string; code: string }) => void;
  onError: (message: string) => void;
  /** Set while a clone is in flight, so the page does not close the dialog under it. */
  busyRef: { current: boolean };
  /**
   * Whether the graph page is still open. Replies are delivered while it is, even if a switch to the
   * read-only published view hid this dialog mid-request: the page was created either way.
   */
  pageActive: { current: boolean };
}) {
  const mounted = useMountedRef();
  const [targetReqId, setTargetReqId] = useState(
    () => requirements.find((r) => r.id !== node.requirementId)?.id ?? requirements[0]?.id ?? node.requirementId,
  );
  const [title, setTitle] = useState(node.title);
  const [menuPath, setMenuPath] = useState(node.menuPath || '');
  const [cloning, setCloning] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetReqId || cloning) return;
    setCloning(true);
    busyRef.current = true;
    try {
      const cloned = await api.clonePage(targetReqId, {
        sourcePageId: node.id,
        title: title.trim() || undefined,
        menuPath: menuPath.trim(),
        endpointId: node.endpointId ?? undefined,
      });
      if (!pageActive.current) return;
      onCreated(targetReqId, cloned);
    } catch (err) {
      if (pageActive.current) onError(errorText(err, '创建改版页失败'));
    } finally {
      busyRef.current = false;
      if (mounted.current) setCloning(false);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={() => !cloning && onClose()}
      />
      <form
        onSubmit={submit}
        className="relative w-full max-w-md rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-bold text-stone-900">基于此页发起改版</h3>
          </div>
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            iconOnly
            aria-label="关闭"
            disabled={cloning}
            onClick={onClose}
          />
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-canvas border border-line px-3 py-2.5 text-xs space-y-1">
            <div className="text-[11px] text-stone-500">源页面（会复制它的原型并记下来源，原页面不受影响）</div>
            <div className="font-semibold text-stone-900">
              <span className="font-mono text-brand mr-1.5">{node.code}</span>
              {node.title}
            </div>
            <div className="text-[11px] text-stone-500">
              上下游跳转：{upstreamCount} 个上游入口 · {downstreamCount} 个下游去向
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              目标需求 *
            </label>
            <select
              required
              value={targetReqId}
              onChange={(e) => setTargetReqId(e.target.value)}
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            >
              {requirements.length === 0 ? (
                <option value="">暂无可用需求</option>
              ) : (
                requirements.map((req) => (
                  <option key={req.id} value={req.id}>
                    {req.code} · {req.title}
                    {req.id === node.requirementId ? '（源页面所属需求）' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              改版页面名称
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              菜单路径
            </label>
            <input
              type="text"
              value={menuPath}
              onChange={(e) => setMenuPath(e.target.value)}
              placeholder="例如：服务商品/品牌管理"
              className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex justify-end gap-2">
          <Button disabled={cloning} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={cloning}
            type="submit"
            disabled={cloning || !targetReqId}
          >
            <span>创建并前往编辑</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
