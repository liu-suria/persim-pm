import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { api, type PageGraphNode, type PageLinkType } from '../../lib/api';
import { errorText } from '../../lib/error-text';

interface LinkDraft {
  targetPageId: string;
  targetCode: string;
  triggerLabel: string;
  linkType: PageLinkType;
  paramsNote: string;
}

const emptyDraft: LinkDraft = { targetPageId: '', targetCode: '', triggerLabel: '', linkType: 'same_end', paramsNote: '' };

interface Props {
  projectId: string;
  node: PageGraphNode;
  nodes: PageGraphNode[];
  edgeCount: number;
  readOnly: boolean;
  onError: (message: string) => void;
  onSaved: () => void;
}

export function ManualPageLinkEditor({ projectId, node, nodes, edgeCount, readOnly, onError, onSaved }: Props) {
  const fieldId = useId();
  const [addingLink, setAddingLink] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [saving, setSaving] = useState(false);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || readOnly) return;
    const { targetPageId, targetCode, triggerLabel, linkType, paramsNote } = draft;
    if (!targetPageId && !targetCode.trim()) {
      onError('请选择目标页面或填写目标页面编号');
      return;
    }
    if (!triggerLabel.trim()) {
      onError('请填写触发操作说明（如：点击查看详情）');
      return;
    }
    setSaving(true);
    try {
      await api.createPageLink(projectId, {
        sourcePageId: node.id,
        ...(targetPageId ? { targetPageId } : { targetCode: targetCode.trim() }),
        triggerLabel: triggerLabel.trim(), linkType, paramsNote: paramsNote.trim() || undefined,
      });
      if (mounted.current && latestDraft.current === draft) {
        setDraft({ ...emptyDraft, linkType });
        setAddingLink(false);
      }
      onSaved();
    } catch (error) {
      const message = errorText(error, '添加连线失败');
      onError(mounted.current ? message : `「${node.title}」的连线保存失败。${message}`);
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  return <>
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
        <ArrowUpRight className="w-3.5 h-3.5 text-amber-600" />
        <span>下游去向 ({edgeCount})</span>
      </div>
      {!readOnly && (
        <Button variant="soft" size="xs" icon={Plus} aria-expanded={addingLink} onClick={() => setAddingLink((v) => !v)}>
          <span>手动补线</span>
        </Button>
      )}
    </div>

    {addingLink && !readOnly && (
      <form
        onSubmit={submit}
        className="rounded-xl border border-brand-border bg-canvas p-3 space-y-2.5"
      >
        <div className="text-[11px] font-bold text-[#9A3412]">
          从「{node.title}」新增下游跳转连线
        </div>

        <div className="space-y-1">
          <label htmlFor={fieldId + '-targetPageId'} className="block text-[11px] font-semibold text-stone-700">
            目标页面
          </label>
          <select
            id={fieldId + '-targetPageId'}
            value={draft.targetPageId}
            onChange={(e) => setDraft({ ...draft, targetPageId: e.target.value })}
            className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
          >
            <option value="">-- 选择已有页面（或下方填编号）--</option>
            {/* Jumps stay within one endpoint: only pages of the same endpoint are offered. */}
            {nodes
              .filter((n) => n.id !== node.id && n.endpointId === node.endpointId)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.code} · {n.title}
                </option>
              ))}
          </select>
        </div>

        {!draft.targetPageId && (
          <div className="space-y-1">
            <label htmlFor={fieldId + '-targetCode'} className="block text-[11px] font-semibold text-stone-700">
              或目标页面编号（占位）
            </label>
            <input
              type="text"
              id={fieldId + '-targetCode'}
              value={draft.targetCode}
              onChange={(e) => setDraft({ ...draft, targetCode: e.target.value })}
              placeholder="例如：PG-09"
              className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono focus:border-brand focus:outline-none"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label htmlFor={fieldId + '-triggerLabel'} className="block text-[11px] font-semibold text-stone-700">
              触发操作 *
            </label>
            <input
              type="text"
              required
              id={fieldId + '-triggerLabel'}
              value={draft.triggerLabel}
              onChange={(e) => setDraft({ ...draft, triggerLabel: e.target.value })}
              placeholder="例如：点击「立即预约」"
              className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId + '-linkType'} className="block text-[11px] font-semibold text-stone-700">
              跳转类型
            </label>
            <select
              id={fieldId + '-linkType'}
              value={draft.linkType}
              onChange={(e) => setDraft({ ...draft, linkType: e.target.value as PageLinkType })}
              className="w-full rounded-lg border border-line bg-white px-2 py-1.5 text-xs focus:border-brand focus:outline-none"
            >
              <option value="same_end">页面跳转</option>
              <option value="modal_sub">弹窗/子页</option>
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor={fieldId + '-paramsNote'} className="block text-[11px] font-semibold text-stone-700">
            参数/业务说明（可选）
          </label>
          <input
            type="text"
            id={fieldId + '-paramsNote'}
            value={draft.paramsNote}
            onChange={(e) => setDraft({ ...draft, paramsNote: e.target.value })}
            placeholder="例如：带上订单号、服务类型"
            className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button size="xs" onClick={() => setAddingLink(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            size="xs"
            loading={saving}
            type="submit"
            disabled={saving}
          >
            <span>保存连线</span>
          </Button>
        </div>
      </form>
    )}
  </>;
}
