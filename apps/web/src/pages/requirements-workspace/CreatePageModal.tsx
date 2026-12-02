import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  CopyPlus,
  FolderTree,
  GitBranch,
  Layers,
  Loader2,
  Network,
  Plus,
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
import { errorText } from '../../lib/error-text';

type PageWithOrder = PageItemWithMeta;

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
        setError(errorText(err, '新建原型页失败'));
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
        setError(errorText(err, '创建改版页失败'));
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
