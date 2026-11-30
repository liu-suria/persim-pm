import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  CopyPlus,
  ExternalLink,
  FolderTree,
  GitBranch,
  History,
  Layers,
  Loader2,
  Network,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  EndpointItem,
  PageChangeRoleDictItem,
  SpecSnippetDictItem,
} from '@persim/shared';
import {
  api,
  type PageGraphNode,
  type PageItemWithMeta,
  type PageLineageResponse,
} from '../../lib/api';
import { Button } from '../../components/ui/Button';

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
      setError(err instanceof Error ? err.message : '更新页面失败');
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
                      setError(err instanceof Error ? err.message : '内置 AI 生成页面说明失败');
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
                '## 校验与文案\n- **未选上门时间**：请选择预约服务时间\n\n## 交互逻辑与页面说明\n- 点击提交订单前校验地址与服务时段'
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

export function CreatePageModal({
  open,
  projectId,
  requirementId,
  defaultEndpointId,
  endpoints,
  menuPathsByEndpoint,
  defaultHtml,
  onClose,
  onCreated,
}: {
  open: boolean;
  projectId: string;
  requirementId: string;
  defaultEndpointId: string | null;
  endpoints: EndpointItem[];
  menuPathsByEndpoint?: Record<string, string[]>;
  defaultHtml: string;
  onClose: () => void;
  onCreated: (created: PageItemWithMeta) => void;
}) {
  const [mode, setMode] = useState<'blank' | 'clone'>('blank');

  // Blank page fields
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [endpointId, setEndpointId] = useState<string>(defaultEndpointId ?? '');
  const [menuPath, setMenuPath] = useState('');
  const [isReusable, setIsReusable] = useState(false);

  // Clone page fields
  const [projectPages, setProjectPages] = useState<PageGraphNode[]>([]);
  const [loadingProjectPages, setLoadingProjectPages] = useState(false);
  const [cloneSearch, setCloneSearch] = useState('');
  const [sourcePageId, setSourcePageId] = useState('');
  const [sourceLineage, setSourceLineage] = useState<PageLineageResponse | null>(null);
  const [loadingLineage, setLoadingLineage] = useState(false);
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneCode, setCloneCode] = useState('');
  const [cloneMenuPath, setCloneMenuPath] = useState('');
  const [cloneEndpointId, setCloneEndpointId] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode('blank');
    setTitle('');
    setCode('');
    setEndpointId(defaultEndpointId ?? '');
    setMenuPath('');
    setIsReusable(false);
    setCloneSearch('');
    setSourcePageId('');
    setSourceLineage(null);
    setCloneTitle('');
    setCloneCode('');
    setCloneMenuPath('');
    setCloneEndpointId(defaultEndpointId ?? '');
    setError(null);
  }, [open, defaultEndpointId]);

  useEffect(() => {
    if (!open || mode !== 'clone') return;
    let cancelled = false;
    setLoadingProjectPages(true);
    api
      .getPageGraph(projectId)
      .then(res => {
        if (!cancelled) {
          setProjectPages(res.nodes ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) setProjectPages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingProjectPages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, projectId]);

  useEffect(() => {
    if (!open || mode !== 'clone' || !sourcePageId) {
      setSourceLineage(null);
      return;
    }
    let cancelled = false;
    setLoadingLineage(true);
    api
      .getPageLineage(sourcePageId)
      .then(res => {
        if (!cancelled) setSourceLineage(res);
      })
      .catch(() => {
        if (!cancelled) setSourceLineage(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLineage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, sourcePageId]);

  const activeEndpointId = mode === 'blank' ? endpointId : cloneEndpointId;
  const menuPathSuggestions = useMemo(() => {
    if (!menuPathsByEndpoint) return [];
    const epKey = activeEndpointId || 'unassigned';
    const specific = menuPathsByEndpoint[epKey] ?? [];
    if (specific.length > 0) return specific;
    return Array.from(new Set(Object.values(menuPathsByEndpoint).flat())).sort();
  }, [menuPathsByEndpoint, activeEndpointId]);

  const filteredProjectPages = useMemo(() => {
    const q = cloneSearch.trim().toLowerCase();
    if (!q) return projectPages;
    return projectPages.filter(
      p =>
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.menuPath.toLowerCase().includes(q) ||
        p.endpointName.toLowerCase().includes(q) ||
        p.requirementCode.toLowerCase().includes(q)
    );
  }, [projectPages, cloneSearch]);

  if (!open) return null;

  const handleSelectSource = (pg: PageGraphNode) => {
    setSourcePageId(pg.id);
    setCloneTitle(pg.title);
    setCloneCode('');
    setCloneMenuPath(pg.menuPath || '');
    setCloneEndpointId(pg.endpointId ?? defaultEndpointId ?? '');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'blank') {
      if (!title.trim()) {
        setError('请输入原型页面名称');
        return;
      }
      setBusy(true);
      try {
        const created = await api.createPage(requirementId, {
          title: title.trim(),
          code: code.trim() || undefined,
          endpointId: endpointId || null,
          menuPath: menuPath.trim(),
          initialHtml: defaultHtml,
          isReusable,
        });
        onCreated(created);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : '新建原型页失败');
      } finally {
        setBusy(false);
      }
    } else {
      if (!sourcePageId) {
        setError('请先选择要基于改版的源页面');
        return;
      }
      setBusy(true);
      try {
        const cloned = await api.clonePage(requirementId, {
          sourcePageId,
          title: cloneTitle.trim() || undefined,
          code: cloneCode.trim() || undefined,
          menuPath: cloneMenuPath.trim(),
          endpointId: cloneEndpointId || undefined,
        });
        onCreated(cloned);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : '创建改版页失败');
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={() => !busy && onClose()}
      />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-xl max-h-[88vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-bold text-stone-900">新建原型页面</h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={onClose} />
        </div>

        {/* 2-Tab Toggle */}
        <div className="px-5 pt-3.5 pb-0 bg-white">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-canvas p-1">
            <button
              type="button"
              onClick={() => {
                setMode('blank');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'blank'
                  ? 'bg-white text-brand-ink shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建空白页</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('clone');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'clone'
                  ? 'bg-white text-brand-ink shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <CopyPlus className="w-3.5 h-3.5" />
              <span>基于已有页面改版（复制）</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {mode === 'blank' ? (
            <>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  页面名称 *
                </label>
                <input
                  type="text"
                  autoFocus
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="例如：订单确认页、品牌管理列表"
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm text-stone-900 focus:border-brand focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    页面编号（留空自动生成）
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    placeholder="例如：PG-01"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    所属产品端
                  </label>
                  <select
                    value={endpointId}
                    onChange={e => setEndpointId(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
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
                  list="create-page-menu-paths"
                  value={menuPath}
                  onChange={e => setMenuPath(e.target.value)}
                  placeholder="例如：服务商品/品牌管理 或 我的/个人中心"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-line bg-canvas/60 px-3 py-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isReusable}
                  onChange={e => setIsReusable(e.target.checked)}
                  className="mt-0.5 rounded border-stone-300 text-brand focus:ring-brand"
                />
                <span className="text-xs text-stone-700 leading-relaxed">
                  设为公共可复用页（供其他需求直接引用）
                </span>
              </label>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-stone-700">
                  1. 选择要改版的源页面 *
                </label>
                <p className="text-[11px] text-stone-500">会复制它的原型并记下来源，原页面不受影响。</p>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={cloneSearch}
                    onChange={e => setCloneSearch(e.target.value)}
                    placeholder="按页面名称、编号、菜单路径或产品端筛选..."
                    className="w-full rounded-xl border border-line bg-canvas/60 pl-8 pr-3 py-1.5 text-xs focus:border-brand focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="max-h-40 overflow-y-auto rounded-xl border border-line divide-y divide-stone-100">
                  {loadingProjectPages ? (
                    <div className="py-6 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
                      <span>加载项目全部页面...</span>
                    </div>
                  ) : filteredProjectPages.length === 0 ? (
                    <div className="py-6 text-center text-xs text-stone-400">
                      未找到可复制的已有页面
                    </div>
                  ) : (
                    filteredProjectPages.map(pg => {
                      const active = sourcePageId === pg.id;
                      return (
                        <button
                          key={pg.id}
                          type="button"
                          onClick={() => handleSelectSource(pg)}
                          className={`w-full text-left px-3 py-2 transition flex items-center justify-between gap-2 ${
                            active ? 'bg-brand-soft' : 'bg-white hover:bg-canvas'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] font-semibold text-brand-ink">
                                {pg.code}
                              </span>
                              <span className="text-xs font-semibold text-stone-900 truncate">
                                {pg.title}
                              </span>
                            </div>
                            <div className="text-[10px] text-stone-500 truncate mt-0.5">
                              {pg.endpointName}
                              {pg.menuPath ? ` · ${pg.menuPath}` : ''} · {pg.requirementCode}
                            </div>
                          </div>
                          {active && (
                            <CheckCircle2 className="w-4 h-4 text-brand shrink-0" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {sourcePageId && (
                <div className="rounded-xl border border-brand-border bg-brand-soft/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#9A3412] flex items-center gap-1.5">
                      <Network className="w-3.5 h-3.5" />
                      改版前的上下游跳转
                    </span>
                    {loadingLineage && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
                    )}
                  </div>
                  {sourceLineage && !loadingLineage && (
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-white border border-emerald-200/80 py-1.5 px-2">
                        <div className="text-sm font-bold text-emerald-700 tabular-nums">
                          {sourceLineage.upstream.length}
                        </div>
                        <div className="text-[10px] text-stone-500">上游入口数</div>
                      </div>
                      <div className="rounded-lg bg-white border border-amber-200/80 py-1.5 px-2">
                        <div className="text-sm font-bold text-amber-700 tabular-nums">
                          {sourceLineage.downstream.length}
                        </div>
                        <div className="text-[10px] text-stone-500">下游去向数</div>
                      </div>
                      <div className="rounded-lg bg-white border border-line py-1.5 px-2">
                        <div className="text-sm font-bold text-stone-800 tabular-nums">
                          {sourceLineage.lineageVersions.length}
                        </div>
                        <div className="text-[10px] text-stone-500">历史版本数</div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    改版后页面名称
                  </label>
                  <input
                    type="text"
                    value={cloneTitle}
                    onChange={e => setCloneTitle(e.target.value)}
                    placeholder="默认沿用源页面名称"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    页面编号（留空自动延续）
                  </label>
                  <input
                    type="text"
                    value={cloneCode}
                    onChange={e => setCloneCode(e.target.value)}
                    placeholder="留空自动分配"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    菜单归属路径
                  </label>
                  <input
                    type="text"
                    list="create-page-menu-paths"
                    value={cloneMenuPath}
                    onChange={e => setCloneMenuPath(e.target.value)}
                    placeholder="例如：服务商品/品牌管理 或 我的/个人中心"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    所属产品端
                  </label>
                  <select
                    value={cloneEndpointId}
                    onChange={e => setCloneEndpointId(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  >
                    <option value="">沿用源页面产品端</option>
                    {endpoints.map(ep => (
                      <option key={ep.id} value={ep.id}>
                        {ep.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}

          <datalist id="create-page-menu-paths">
            {menuPathSuggestions.map(mp => (
              <option key={mp} value={mp} />
            ))}
          </datalist>
        </div>

        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            type="submit"
            disabled={busy || (mode === 'clone' && !sourcePageId)}
          >
            <span>{mode === 'blank' ? '创建空白页面' : '创建改版页'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}

export function PageLineageModal({
  open,
  page,
  onClose,
  onJumpToPage,
}: {
  open: boolean;
  page: PageItemWithMeta;
  onClose: () => void;
  onJumpToPage: (requirementId: string, pageId: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<PageLineageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getPageLineage(page.id)
      .then(res => {
        if (!cancelled) setData(res);
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载历史版本与上下游失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, page.id]);

  if (!open) return null;

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitBranch className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">
              历史版本与上下游 · {page.code} {page.title}
            </h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {loading ? (
            <div className="py-12 text-center text-xs text-stone-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在加载历史版本与上下游跳转…</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
              {error}
            </div>
          ) : data ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-line bg-canvas/60 p-3 text-center">
                  <div className="text-lg font-bold text-stone-900 tabular-nums">
                    {data.lineageVersions.length}
                  </div>
                  <div className="text-[11px] text-stone-500">历史版本</div>
                </div>
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 text-center">
                  <div className="text-lg font-bold text-emerald-700 tabular-nums">
                    {data.upstream.length}
                  </div>
                  <div className="text-[11px] text-stone-600">上游入口</div>
                </div>
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 text-center">
                  <div className="text-lg font-bold text-amber-700 tabular-nums">
                    {data.downstream.length}
                  </div>
                  <div className="text-[11px] text-stone-600">下游去向</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <History className="w-3.5 h-3.5 text-brand" />
                  <span>各需求里的历史版本 ({data.lineageVersions.length})</span>
                </div>
                <div className="space-y-1.5">
                  {data.lineageVersions.map(ver => (
                    <div
                      key={ver.id}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                        ver.isCurrent
                          ? 'border-brand-border bg-brand-soft/60'
                          : 'border-line bg-white'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[11px] font-semibold text-brand-ink">
                            {ver.requirementCode}
                          </span>
                          <span className="text-xs font-semibold text-stone-900 truncate">
                            {ver.title}
                          </span>
                          <span className="font-mono text-[10px] text-stone-400">{ver.code}</span>
                          {ver.isCurrent && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-brand-ink text-white">
                              当前页
                            </span>
                          )}
                          {ver.confirmedVersion > 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700">
                              v{ver.confirmedVersion}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 flex items-center gap-2 flex-wrap">
                          <span>{ver.requirementTitle}</span>
                          {ver.menuPath && (
                            <span className="inline-flex items-center gap-1 text-stone-600">
                              <FolderTree className="w-3 h-3" />
                              {ver.menuPath}
                            </span>
                          )}
                        </div>
                      </div>
                      {!ver.isCurrent && (
                        <Button
                          variant="soft"
                          size="xs"
                          className="shrink-0"
                          onClick={() => {
                            onClose();
                            onJumpToPage(ver.requirementId, ver.id);
                          }}
                        >
                          <span>跳转查看</span>
                          <ExternalLink className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                    <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                    <span>上游入口 ({data.upstream.length})</span>
                  </div>
                  {data.upstream.length === 0 ? (
                    <div className="rounded-xl bg-canvas border border-line/70 p-3 text-[11px] text-stone-400">
                      暂无上游页面跳转到此页
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {data.upstream.map(u => (
                        <button
                          key={u.linkId}
                          type="button"
                          onClick={() => {
                            if (u.sourceRequirementId) {
                              onClose();
                              onJumpToPage(u.sourceRequirementId, u.sourcePageId);
                            }
                          }}
                          className="w-full text-left rounded-xl border border-emerald-200/80 bg-emerald-50/30 hover:bg-emerald-50/70 p-2.5 space-y-0.5 transition"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                            <span className="font-mono text-[10px] text-emerald-800">
                              {u.sourceCode}
                            </span>
                            <span className="truncate">{u.sourceTitle}</span>
                          </div>
                          <div className="text-[10px] text-stone-500">
                            {u.sourceEndpointName} · {u.sourceRequirementCode}
                            {u.triggerLabel ? ` · 触发：${u.triggerLabel}` : ''}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                    <ArrowUpRight className="w-3.5 h-3.5 text-amber-600" />
                    <span>下游去向 ({data.downstream.length})</span>
                  </div>
                  {data.downstream.length === 0 ? (
                    <div className="rounded-xl bg-canvas border border-line/70 p-3 text-[11px] text-stone-400">
                      暂无下游跳转去向
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {data.downstream.map(d => (
                        <button
                          key={d.linkId}
                          type="button"
                          disabled={!d.targetPageId || !d.targetRequirementId}
                          onClick={() => {
                            if (d.targetRequirementId && d.targetPageId) {
                              onClose();
                              onJumpToPage(d.targetRequirementId, d.targetPageId);
                            }
                          }}
                          className={`w-full text-left rounded-xl border p-2.5 space-y-0.5 transition disabled:cursor-default ${
                            d.broken
                              ? 'border-rose-200 bg-rose-50/40'
                              : 'border-amber-200/80 bg-amber-50/30 hover:bg-amber-50/70'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                            <span className="font-mono text-[10px] text-amber-800">
                              {d.targetCode}
                            </span>
                            <span className="truncate">
                              {d.targetTitle || (d.broken ? '断链目标' : '')}
                            </span>
                          </div>
                          <div className="text-[10px] text-stone-500">
                            {d.targetEndpointName || '未知产品端'}
                            {d.targetRequirementCode ? ` · ${d.targetRequirementCode}` : ''}
                            {d.triggerLabel ? ` · 触发：${d.triggerLabel}` : ''}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
