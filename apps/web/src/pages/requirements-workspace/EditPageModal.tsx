import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  FolderTree,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  EndpointItem,
  PageChangeRoleDictItem,
  SpecSnippetDictItem,
} from '@persim/shared';
import { api, type PageItemWithMeta } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

type PageWithOrder = PageItemWithMeta;

export function EditPageModal({
  open,
  page,
  endpoints,
  menuPathsByEndpoint,
  onClose,
  onSaved,
}: {
  open: boolean;
  page: PageWithOrder;
  endpoints: EndpointItem[];
  menuPathsByEndpoint?: Record<string, string[]>;
  onClose: () => void;
  onSaved: (updated: PageWithOrder) => void;
}) {
  const [title, setTitle] = useState(page.title);
  const [code, setCode] = useState(page.code);
  const [endpointId, setEndpointId] = useState<string>(page.endpointId ?? '');
  const [menuPath, setMenuPath] = useState<string>(page.menuPath ?? '');
  const [sortOrder, setSortOrder] = useState<string>(
    typeof page.sortOrder === 'number' ? String(page.sortOrder) : '0'
  );
  const [isReusable, setIsReusable] = useState<boolean>(Boolean(page.isReusable));
  const [changeRole, setChangeRole] = useState<string>(page.changeRole ?? 'new');
  const [changeNote, setChangeNote] = useState<string>(page.changeNote ?? '');
  const [specMd, setSpecMd] = useState<string>(page.specMd ?? '');
  const [changeRoleDict, setChangeRoleDict] = useState<PageChangeRoleDictItem[] | null>(null);
  const [snippetDict, setSnippetDict] = useState<SpecSnippetDictItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiPolishing, setAiPolishing] = useState(false);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [hasAiUndo, setHasAiUndo] = useState(false);
  const sessionRef = useRef(0);
  const aiAppliedRef = useRef<Map<'specMd' | 'changeNote', { before: string; applied: string }>>(new Map());
  const liveRef = useRef({ specMd, changeNote });
  liveRef.current = { specMd, changeNote };

  useEffect(() => {
    sessionRef.current += 1;
    aiAppliedRef.current = new Map();
    setHasAiUndo(false);
    setAiPolishing(false);
    if (open) {
      setTitle(page.title);
      setCode(page.code);
      setEndpointId(page.endpointId ?? '');
      setMenuPath(page.menuPath ?? '');
      setSortOrder(typeof page.sortOrder === 'number' ? String(page.sortOrder) : '0');
      setIsReusable(Boolean(page.isReusable));
      setChangeRole(page.changeRole ?? 'new');
      setChangeNote(page.changeNote ?? '');
      setSpecMd(page.specMd ?? '');
      setError(null);
      setAiModel(null);
      if (page.projectId) {
        api
          .getProjectDictionaries(page.projectId)
          .then(res => {
            setChangeRoleDict(res.dictionaries.pageChangeRoles ?? null);
            setSnippetDict(res.dictionaries.specQuickSnippets ?? null);
          })
          .catch(() => {});
      }
    }
  }, [open, page]);

  const menuPathSuggestions = useMemo(() => {
    if (!menuPathsByEndpoint) return [];
    const epKey = endpointId || 'unassigned';
    const specific = menuPathsByEndpoint[epKey] ?? [];
    if (specific.length > 0) return specific;
    return Array.from(new Set(Object.values(menuPathsByEndpoint).flat())).sort();
  }, [menuPathsByEndpoint, endpointId]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('页面名称不能为空');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const parsedOrder = Number(sortOrder);
      const updated = (await api.updatePage(page.id, {
        title: title.trim(),
        code: code.trim() || page.code,
        endpointId: endpointId || null,
        menuPath: menuPath.trim(),
        isReusable,
        changeRole,
        changeNote: changeNote.trim(),
        specMd: specMd.trim(),
        ...(Number.isFinite(parsedOrder) ? { sortOrder: parsedOrder } : {}),
      })) as PageWithOrder;
      onSaved({
        ...updated,
        menuPath: updated.menuPath ?? menuPath.trim(),
        isReusable: updated.isReusable ?? isReusable,
        changeRole: updated.changeRole ?? changeRole,
        changeNote: updated.changeNote ?? changeNote.trim(),
        specMd: updated.specMd ?? specMd.trim(),
        sortOrder: Number.isFinite(parsedOrder) ? parsedOrder : updated.sortOrder,
      });
      onClose();
    } catch (err) {
      setError(errorText(err, '更新页面失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-md rounded-2xl border border-stone-200 bg-white shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-semibold text-stone-900">编辑原型页面</h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">页面名称 *</label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">页面编号</label>
              <input
                type="text"
                value={code}
                onChange={e => setCode(e.target.value)}
                placeholder="PAGE-01"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">排序值</label>
              <input
                type="number"
                value={sortOrder}
                onChange={e => setSortOrder(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">所属产品端</label>
              <select
                value={endpointId}
                onChange={e => setEndpointId(e.target.value)}
                className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                <option value="">不限定端</option>
                {endpoints.map(ep => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              菜单归属路径
            </label>
            <input
              type="text"
              list="edit-page-menu-paths"
              value={menuPath}
              onChange={e => setMenuPath(e.target.value)}
              placeholder="例如：服务商品/品牌管理 或 我的/个人中心"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
            <datalist id="edit-page-menu-paths">
              {menuPathSuggestions.map(mp => (
                <option key={mp} value={mp} />
              ))}
            </datalist>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-stone-200 bg-canvas/60 px-3 py-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isReusable}
              onChange={e => setIsReusable(e.target.checked)}
              className="mt-0.5 rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span className="text-xs text-stone-700 leading-relaxed">
              设为公共可复用页（供其他需求直接引用，避免重复造页）
            </span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">本期变更角色</label>
              <select
                value={changeRole}
                onChange={e => setChangeRole(e.target.value)}
                className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                {(
                  changeRoleDict?.filter(r => r.enabled !== false) ?? [
                    { key: 'new', label: '新增页面' },
                    { key: 'modified', label: '本次改动' },
                    { key: 'context', label: '无需开发 · 仅串联' },
                  ]
                ).map(r => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">变更摘要</label>
              <input
                type="text"
                value={changeNote}
                onChange={e => setChangeNote(e.target.value)}
                placeholder="例如：新增优惠券抵扣栏"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-semibold text-stone-700">
                页面交互与文案说明（Markdown，评审站移动端右侧直接展示）
              </label>
              <div className="flex items-center gap-2">
                {hasAiUndo && (
                  <button
                    type="button"
                    onClick={() => {
                      const live = liveRef.current;
                      const specEntry = aiAppliedRef.current.get('specMd');
                      if (specEntry && live.specMd === specEntry.applied) setSpecMd(specEntry.before);
                      const noteEntry = aiAppliedRef.current.get('changeNote');
                      if (noteEntry && live.changeNote === noteEntry.applied) setChangeNote(noteEntry.before);
                      aiAppliedRef.current = new Map();
                      setHasAiUndo(false);
                      setAiModel(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-800 underline underline-offset-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>撤销 AI</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={aiPolishing || !page.projectId}
                  onClick={async () => {
                    if (!page.projectId) return;
                    const session = ++sessionRef.current;
                    const startSnap = { ...liveRef.current };
                    setAiPolishing(true);
                    setError(null);
                    try {
                      const res = await api.polishPageSpec(page.projectId, page.id, {
                        title: title.trim() || page.title,
                        menuPath: menuPath.trim(),
                        changeRole,
                        currentSpecMd: startSnap.specMd,
                        currentChangeNote: startSnap.changeNote,
                      });
                      if (session !== sessionRef.current) return;
                      const live = liveRef.current;
                      if (res.specMd && live.specMd === startSnap.specMd && res.specMd !== live.specMd) {
                        const prev = aiAppliedRef.current.get('specMd');
                        const before = prev && live.specMd === prev.applied ? prev.before : live.specMd;
                        aiAppliedRef.current.set('specMd', { before, applied: res.specMd });
                        setSpecMd(res.specMd);
                      }
                      if (
                        res.changeNote &&
                        !live.changeNote.trim() &&
                        live.changeNote === startSnap.changeNote
                      ) {
                        const prev = aiAppliedRef.current.get('changeNote');
                        const before = prev && live.changeNote === prev.applied ? prev.before : live.changeNote;
                        aiAppliedRef.current.set('changeNote', { before, applied: res.changeNote });
                        setChangeNote(res.changeNote);
                      }
                      setHasAiUndo(aiAppliedRef.current.size > 0);
                      setAiModel(res.model || '内置 AI');
                    } catch (err) {
                      if (session !== sessionRef.current) return;
                      setError(errorText(err, '内置 AI 生成页面说明失败'));
                    } finally {
                      if (session === sessionRef.current) setAiPolishing(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
                  title="读取当前页面 HTML 原型结构、所属需求与端画像，自动生成交互说明与变更摘要"
                >
                  {aiPolishing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  <span>{aiPolishing ? 'AI 生成中…' : aiModel ? `✨ 已由 ${aiModel} 生成（重新生成）` : '内置 AI 从原型生成说明'}</span>
                </button>
              </div>
            </div>
            {snippetDict && snippetDict.filter(s => s.enabled !== false).length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1.5">
                {snippetDict
                  .filter(s => s.enabled !== false)
                  .map(s => (
                    <Button
                      size="xs"
                      key={s.key}
                      onClick={() =>
                        setSpecMd(prev => `${prev}${prev ? '\n' : ''}${s.snippet.trim()}`)
                      }
                    >
                      {s.label}
                    </Button>
                  ))}
              </div>
            )}
            <textarea
              rows={5}
              value={specMd}
              onChange={e => setSpecMd(e.target.value)}
              placeholder={
                '## 字段约束与输入规则\n- **联系手机号** | 必填 | 11 位数字\n\n## 业务与交互规则\n- 点击提交订单前校验地址与服务时段\n\n## 校验提示与文案\n- **未选上门时间**：请选择预约服务时间\n\n## 状态与异常边界\n- **超出服务范围**：提示更换地址'
              }
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
            />
            <p className="mt-1 text-[10.5px] text-stone-400">
              提示：如需可视化逐条维护「改版要点」「校验提示文案」与「关联通知」，可直接使用页面卡片或流程画板节点上的「规格文案」抽屉。
            </p>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" disabled={busy}>
            <span>保存页面</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
