import { confirmMessage, toast } from '../../components/ui/feedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Plus, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { errorText } from '@persim/shared';
import { Overlay } from '../../components/ui/Overlay';

interface RefItem {
  id: string;
  pageId: string;
  role: 'context' | 'reference';
  note: string;
  page?: {
    id: string;
    code: string;
    title: string;
    endpointName?: string | null;
    menuPath: string;
  };
}

interface CandidatePage {
  id: string;
  code: string;
  title: string;
  requirementId: string;
  endpointName?: string;
}

export const RequirementPageRefsBar: React.FC<{
  projectId: string;
  requirementId: string;
  ownPageIds: string[];
}> = ({ projectId, requirementId, ownPageIds }) => {
  const [refs, setRefs] = useState<RefItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [candidates, setCandidates] = useState<CandidatePage[]>([]);
  const [search, setSearch] = useState('');
  const [selectedPageId, setSelectedPageId] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const loadSeqRef = useRef(0);

  const loadRefs = useCallback(async () => {
    if (!requirementId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const list = await api.listRequirementPageRefs(requirementId);
      if (seq !== loadSeqRef.current) return;
      setRefs(list);
    } catch {
      // ignore
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [requirementId]);

  useEffect(() => {
    loadSeqRef.current += 1;
    setRefs([]);
    return () => {
      loadSeqRef.current += 1;
    };
  }, [requirementId]);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs]);

  const openModal = async () => {
    setModalOpen(true);
    setSelectedPageId('');
    setNote('');
    setSearch('');
    try {
      const graph = await api.getPageGraph(projectId);
      const ownSet = new Set(ownPageIds);
      const existingRefIds = new Set(refs.map(r => r.pageId));
      const nodes = (graph.nodes ?? [])
        .filter(n => !ownSet.has(n.id) && !existingRefIds.has(n.id))
        .map(n => ({
          id: n.id,
          code: n.code,
          title: n.title,
          requirementId: n.requirementId,
          endpointName: n.endpointName || undefined
        }));
      setCandidates(nodes);
    } catch {
      setCandidates([]);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPageId) return;
    setSaving(true);
    try {
      await api.addRequirementPageRef(requirementId, {
        pageId: selectedPageId,
        role: 'context',
        note: note.trim()
      });
      setModalOpen(false);
      await loadRefs();
    } catch (err) {
      toast(errorText(err, '添加引用失败'), { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (refId: string) => {
    if (!(await confirmMessage('移除这条页面引用？', { confirmLabel: '移除', danger: true }))) return;
    try {
      await api.deleteRequirementPageRef(requirementId, refId);
      setRefs(prev => prev.filter(r => r.id !== refId));
    } catch (err) {
      toast(errorText(err, '移除页面引用失败'), { tone: 'error' });
    }
  };

  const filteredCandidates = candidates.filter(c => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      c.title.toLowerCase().includes(q) ||
      (c.endpointName ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-500 shrink-0">
          <Link2 className="w-3.5 h-3.5 text-stone-400" />
          仅串联引用页（无需开发）：
        </span>
        {loading && refs.length === 0 ? (
          <span className="text-[11px] text-stone-400">加载中…</span>
        ) : refs.length === 0 ? (
          <span className="text-[11px] text-stone-400">
            未引用存量入口页（可在移动端流程画板中串联首页/登录/收银台等旧页）
          </span>
        ) : (
          refs.map(r => (
            <span
              key={r.id}
              title={r.note ? `入口说明：${r.note}` : '仅串联路径，评审站灰显标注无需开发'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-stone-300 bg-white px-2 py-1 text-[11px] text-stone-600"
            >
              <span className="font-mono text-[10px] font-semibold text-stone-500">
                {r.page?.code || r.pageId}
              </span>
              <span className="font-medium text-stone-700">{r.page?.title || '存量页面'}</span>
              {r.note && <span className="text-[10px] text-stone-400">· {r.note}</span>}
              <button aria-label="移除此引用"
                type="button"
                onClick={() => void handleDelete(r.id)}
                className="text-stone-400 hover:text-rose-600 cursor-pointer"
                title="移除此引用"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))
        )}
      </div>

      <Button size="xs" icon={Plus} className="shrink-0" onClick={() => void openModal()}>
        引用存量页
      </Button>

      {modalOpen && (
        <Overlay onDismiss={() => { if (!saving) setModalOpen(false); }}>
          <form
            onSubmit={handleAdd}
            className="relative w-full max-w-md rounded-2xl border border-stone-200 bg-white shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-stone-200 bg-stone-50">
              <div className="text-sm font-bold text-stone-800">引用存量页面（仅串联 · 无需开发）</div>
              <button aria-label="关闭" title="关闭"
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-stone-500">
                引用已有页面不会复制原型文件。在评审站的「流程画板」和需求侧边栏中，该页会以虚线灰框标注为<strong>「无需开发 · 仅串联」</strong>，研发可一键过滤。
              </p>
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="搜索编号或页面名称（如 C-001、首页、登录）…"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
              <div className="max-h-48 overflow-y-auto rounded-xl border border-stone-200 divide-y divide-stone-100">
                {filteredCandidates.length === 0 ? (
                  <div className="p-4 text-center text-xs text-stone-400">暂无可引用的其他存量页面</div>
                ) : (
                  filteredCandidates.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedPageId(c.id)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        selectedPageId === c.id
                          ? 'bg-brand-soft text-brand-ink font-semibold'
                          : 'hover:bg-stone-50 text-stone-700'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[11px] text-stone-500 shrink-0">{c.code}</span>
                        <span className="truncate">{c.title}</span>
                      </span>
                      {c.endpointName && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 shrink-0">
                          {c.endpointName}
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="入口/串联说明（选填，例如：从首页顶部 Banner 点击进入）"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-stone-200 bg-stone-50">
              <Button onClick={() => setModalOpen(false)}>
                取消
              </Button>
              <button
                type="submit"
                disabled={!selectedPageId || saving}
                className="px-3.5 py-1.5 rounded-lg bg-brand-ink text-white text-xs font-semibold hover:bg-brand-deep disabled:opacity-50 cursor-pointer"
              >
                {saving ? '添加中…' : '确认引用'}
              </button>
            </div>
          </form>
        </Overlay>
      )}
    </div>
  );
};
