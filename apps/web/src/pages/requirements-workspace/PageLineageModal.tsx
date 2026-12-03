import type { PageGraphNode, PageLinkKind } from '@persim/shared';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowDownLeft, ArrowUpRight, ExternalLink, FolderTree, GitBranch, History, Loader2, Plus, Trash2, X } from 'lucide-react';
import { api, type PageItemWithMeta, type PageLineageResponse } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { errorText } from '@persim/shared';

const LINK_TYPE_META: Record<PageLinkKind, { label: string; cls: string }> = {
  same_end: {
    label: '页面跳转',
    cls: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  modal_sub: {
    label: '弹窗子页',
    cls: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  // Legacy rows only: new cross-endpoint links are no longer accepted.
  cross_end: {
    label: '跨端联动',
    cls: 'bg-brand-soft text-brand-ink border-brand-border',
  },
};

export function PageLineageModal({
  open,
  projectId,
  page,
  onClose,
  onNotify,
  onJumpToPage,
}: {
  open: boolean;
  projectId: string;
  page: PageItemWithMeta;
  onClose: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onJumpToPage: (requirementId: string, pageId: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<PageLineageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // All project pages for target picker (grouped by endpoint)
  const [projectNodes, setProjectNodes] = useState<PageGraphNode[]>([]);
  const [loadingNodes, setLoadingNodes] = useState(false);

  // Inline create link form
  const [targetPageId, setTargetPageId] = useState('');
  const [triggerLabel, setTriggerLabel] = useState('');
  const [linkType, setLinkType] = useState<PageLinkKind>('same_end');
  const [paramsNote, setParamsNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingLinkId, setDeletingLinkId] = useState<string | null>(null);

  const loadLineage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPageLineage(page.id);
      setData(res);
    } catch (err) {
      setError(errorText(err, '加载页面跳转与历史版本失败'));
    } finally {
      setLoading(false);
    }
  }, [page.id]);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setTargetPageId('');
    setTriggerLabel('');
    setLinkType('same_end');
    setParamsNote('');
    void loadLineage();

    let cancelled = false;
    setLoadingNodes(true);
    api
      .getPageGraph(projectId)
      .then((graph) => {
        if (!cancelled) {
          setProjectNodes(Array.isArray(graph.nodes) ? graph.nodes : []);
        }
      })
      .catch(() => {
        if (!cancelled) setProjectNodes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingNodes(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, projectId, loadLineage]);

  const groupedTargetPages = useMemo(() => {
    const groups = new Map<string, PageGraphNode[]>();
    for (const node of projectNodes) {
      // Jumps stay within one endpoint: only pages of the same endpoint are offered.
      if (node.id === page.id || node.endpointId !== page.endpointId) continue;
      const epLabel = node.endpointName || '未分配产品端';
      const list = groups.get(epLabel) ?? [];
      list.push(node);
      groups.set(epLabel, list);
    }
    return Array.from(groups.entries()).map(([endpointName, nodes]) => ({
      endpointName,
      nodes: [...nodes].sort(
        (a, b) => a.code.localeCompare(b.code) || a.title.localeCompare(b.title)
      ),
    }));
  }, [projectNodes, page.id]);

  const handleTargetChange = (nextTargetId: string) => {
    setTargetPageId(nextTargetId);
    setFormError(null);
  };

  const handleCreateLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetPageId) {
      setFormError('请先选择目标页面');
      return;
    }
    if (!triggerLabel.trim()) {
      setFormError('请输入触发动作（例如：点击立即预约）');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createPageLink(projectId, {
        sourcePageId: page.id,
        targetPageId,
        triggerLabel: triggerLabel.trim(),
        linkType,
        paramsNote: paramsNote.trim() || undefined,
      });
      setTargetPageId('');
      setTriggerLabel('');
      setLinkType('same_end');
      setParamsNote('');
      await loadLineage();
      onNotify('已新增页面跳转关系', 'success');
    } catch (err) {
      const msg = errorText(err, '新增跳转关系失败');
      setFormError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    if (!(await confirmMessage('删除这条跳转关系？两个页面将不再通过此连线关联，页面内容会保留。', { confirmLabel: '删除连线', danger: true }))) return;
    setDeletingLinkId(linkId);
    try {
      await api.deletePageLink(linkId);
      await loadLineage();
      onNotify('已删除跳转关系', 'info');
    } catch (err) {
      onNotify(errorText(err, '删除跳转关系失败'), 'error');
    } finally {
      setDeletingLinkId(null);
    }
  };

  if (!open) return null;

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div className="relative w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitBranch className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">
              跳转与历史版本 · {page.code} {page.title}
            </h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly onClick={onClose} aria-label="关闭跳转与历史版本弹窗" />
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {loading && !data ? (
            <div className="py-12 text-center text-xs text-stone-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在加载页面跳转与历史版本…</span>
            </div>
          ) : error && !data ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
              {error} <button type="button" className="ml-2 underline" onClick={() => void loadLineage()}>重试</button>
            </div>
          ) : data ? (
            <>
              {/* Metrics Row */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 text-center">
                  <div className="text-lg font-bold text-amber-700 tabular-nums">
                    {data.downstream.length}
                  </div>
                  <div className="text-[11px] text-stone-600">本页可跳转去向</div>
                </div>
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 text-center">
                  <div className="text-lg font-bold text-emerald-700 tabular-nums">
                    {data.upstream.length}
                  </div>
                  <div className="text-[11px] text-stone-600">上游进入入口</div>
                </div>
                <div className="rounded-xl border border-line bg-canvas/60 p-3 text-center">
                  <div className="text-lg font-bold text-stone-900 tabular-nums">
                    {data.lineageVersions.length}
                  </div>
                  <div className="text-[11px] text-stone-500">历史版本</div>
                </div>
              </div>

              {/* Section 1: Downstream (本页可跳转到（去哪 · 怎么去）) + Inline Create Form */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                    <ArrowUpRight className="w-4 h-4 text-brand" />
                    <span>本页可跳转到（去哪 · 怎么去）({data.downstream.length})</span>
                  </div>
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />}
                </div>

                {data.downstream.length === 0 ? (
                  <div className="rounded-xl bg-canvas border border-dashed border-line p-3.5 text-xs text-stone-500">
                    暂无跳转去向记录，可在下方直接补充「本页怎么去其他页面」。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {data.downstream.map((d) => {
                      const resolvedLinkId =
                        (d as { id?: string; linkId: string }).id || d.linkId;
                      const removable = Boolean(
                        resolvedLinkId && !resolvedLinkId.startsWith('auto_')
                      );
                      const typeMeta = LINK_TYPE_META[d.linkType] ?? LINK_TYPE_META.same_end;
                      const canJump = Boolean(d.targetPageId && d.targetRequirementId);
                      const isDeleting = deletingLinkId === resolvedLinkId;
                      return (
                        <div
                          key={resolvedLinkId}
                          className={`rounded-xl border px-3.5 py-2.5 flex items-start justify-between gap-3 ${
                            d.broken
                              ? 'border-rose-200 bg-rose-50/40'
                              : 'border-line bg-white hover:border-brand-border'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${typeMeta.cls}`}
                              >
                                {typeMeta.label}
                              </span>
                              <span className="text-xs font-semibold text-stone-800">
                                {d.triggerLabel || '页面跳转'}
                              </span>
                              <span className="text-stone-400 text-xs">→</span>
                              <span className="font-mono text-[11px] font-semibold text-brand-ink">
                                {d.targetCode}
                              </span>
                              <span className="text-xs font-semibold text-stone-900 truncate">
                                {d.targetTitle || (d.broken ? '断链目标' : '')}
                              </span>
                            </div>
                            <div className="text-[11px] text-stone-500 flex items-center gap-2 flex-wrap">
                              <span>{d.targetEndpointName || '未知产品端'}</span>
                              {d.targetRequirementCode && <span>· {d.targetRequirementCode}</span>}
                              {d.paramsNote && (
                                <span className="rounded bg-stone-100 px-1.5 py-0.2 font-mono text-[10px] text-stone-600">
                                  参数：{d.paramsNote}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {canJump && (
                              <Button
                                variant="soft"
                                size="xs"
                                onClick={() => {
                                  if (d.targetRequirementId && d.targetPageId) {
                                    onClose();
                                    onJumpToPage(d.targetRequirementId, d.targetPageId);
                                  }
                                }}
                                title="跳转到该目标页面"
                              >
                                <span>前往</span>
                                <ExternalLink className="w-3 h-3" />
                              </Button>
                            )}
                            {removable && (
                              <Button
                                variant="danger"
                                icon={Trash2}
                                loading={isDeleting}
                                iconOnly
                                disabled={isDeleting}
                                onClick={() => void handleDeleteLink(resolvedLinkId)}
                                title="删除该跳转关系"
                                aria-label="删除跳转关系"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Compact Inline Create Link Form */}
                <form
                  onSubmit={handleCreateLink}
                  className="rounded-xl border border-brand-border bg-brand-soft/35 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#9A3412]">
                      <Plus className="w-3.5 h-3.5" />
                      <span>新增跳转关系</span>
                    </span>
                    {loadingNodes && (
                      <span className="text-[10px] text-stone-400 inline-flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        加载项目页面...
                      </span>
                    )}
                  </div>

                  {formError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                      {formError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-5">
                      <select
                        value={targetPageId}
                        onChange={(e) => handleTargetChange(e.target.value)}
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                        aria-label="选择目标页面"
                      >
                        <option value="">选择目标页面...</option>
                        {groupedTargetPages.map((group) => (
                          <optgroup key={group.endpointName} label={group.endpointName}>
                            {group.nodes.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.code} {n.title}
                                {n.requirementCode ? ` (${n.requirementCode})` : ''}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <input
                        type="text"
                        value={triggerLabel}
                        onChange={(e) => {
                          setTriggerLabel(e.target.value);
                          setFormError(null);
                        }}
                        placeholder="触发动作，如：点击立即预约"
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <select
                        value={linkType}
                        onChange={(e) => setLinkType(e.target.value as PageLinkKind)}
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                        aria-label="跳转类型"
                      >
                        <option value="same_end">页面跳转</option>
                        <option value="modal_sub">弹窗子页</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={paramsNote}
                      onChange={(e) => setParamsNote(e.target.value)}
                      placeholder="传参或条件说明（可选），如：orderId, from=home"
                      className="flex-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                    />
                    <Button
                      variant="primary"
                      icon={Plus}
                      loading={submitting}
                      className="shrink-0"
                      type="submit"
                      disabled={submitting || !targetPageId || !triggerLabel.trim()}
                    >
                      <span>添加跳转</span>
                    </Button>
                  </div>
                </form>
              </div>

              {/* Section 2: Upstream (从哪进入本页（上游入口）) */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                  <span>从哪进入本页（上游入口）({data.upstream.length})</span>
                </div>
                {data.upstream.length === 0 ? (
                  <div className="rounded-xl bg-canvas border border-line/70 p-3 text-[11px] text-stone-400">
                    暂无上游页面跳转到此页
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {data.upstream.map((u) => {
                      const typeMeta = LINK_TYPE_META[u.linkType] ?? LINK_TYPE_META.same_end;
                      return (
                        <button
                          key={(u as { id?: string; linkId: string }).id || u.linkId}
                          type="button"
                          onClick={() => {
                            if (u.sourceRequirementId) {
                              onClose();
                              onJumpToPage(u.sourceRequirementId, u.sourcePageId);
                            }
                          }}
                          className="w-full text-left rounded-xl border border-emerald-200/80 bg-emerald-50/30 hover:bg-emerald-50/70 p-2.5 space-y-1 transition"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap text-xs font-semibold text-stone-900">
                            <span className="font-mono text-[10px] text-emerald-800">
                              {u.sourceCode}
                            </span>
                            <span className="truncate">{u.sourceTitle}</span>
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.2 rounded-full border ${typeMeta.cls}`}
                            >
                              {typeMeta.label}
                            </span>
                          </div>
                          <div className="text-[10px] text-stone-500">
                            {u.sourceEndpointName} · {u.sourceRequirementCode}
                            {u.triggerLabel ? ` · 触发：${u.triggerLabel}` : ''}
                            {u.paramsNote ? ` · 参数：${u.paramsNote}` : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 3: Historical Lineage (历史迭代血缘) */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <History className="w-3.5 h-3.5 text-brand" />
                  <span>历史版本 ({data.lineageVersions.length})</span>
                </div>
                <div className="space-y-1.5">
                  {data.lineageVersions.map((ver) => (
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
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

