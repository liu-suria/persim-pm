import { endpointFormFactor } from '@persim/shared';
import { useEffect, useState } from 'react';

import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  FolderTree,
  GitBranch,
  GitCompare,
  History,
  Layers,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';

import { RequirementPageRefsBar } from './RequirementPageRefsBar';

import { ReadFailure } from './WorkspaceAlerts';

import type { RequirementsWorkspace } from './useRequirementsWorkspace';
import { Button } from '../../components/ui/Button';

import { PageSpecEditorDrawer, type PageSpecTarget } from '../../components/PageSpecEditorDrawer';

import { api } from '../../lib/api';
import { formatTimestamp } from '../../lib/format';


/**
 * v2.7.20 Prototype Pages Tab:
 * - No embedded sandbox iframe or HTML source editor.
 * - Focuses on clean page asset cards, confirmed/draft version status, inline milestone history,
 *   and 1-click jump to the independent Review Site for full preview & 4D pinning.
 */
export function PrototypeTab({ ws }: { ws: RequirementsWorkspace }) {
  const {
    project,
    endpoints,
    selectedReqId,
    pages,
    selectedPageId,
    setSelectedPageId,
    setCreatePageModalOpen,
    setLineageModalOpen,
    pageDraft,
    pageMilestones,
    reorderingPageId,
    savingPage,
    confirmingPage,
    setEditPageModalOpen,
    deletingPage,
    setDiffModalKind,
    pageLintFeedback,
    setPageLintFeedback,
    loadError,
    pageLoading,
    loadPageWorkspace,
    handleRestorePagePrevious,
    handleConfirmPageMilestone,
    handleDeletePage,
    canComparePage,
    handleMovePage,
  } = ws;

  const [expandedPageId, setExpandedPageId] = useState<string | null>(null);
  const [specDrawerPage, setSpecDrawerPage] = useState<PageSpecTarget | null>(null);

  useEffect(() => {
    setExpandedPageId(null);
  }, [selectedReqId]);

  const confirmedPagesCount = pages.filter((p) => (p.confirmedVersion ?? 0) > 0).length;

  // v2.15: latest published UI library version per endpoint, to flag pages built on an older one.
  const [libraryVersions, setLibraryVersions] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    api
      .listUiLibraries(project.id)
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, number> = {};
        for (const s of res.endpoints) if (s.library?.publishedVersion) map[s.endpoint.id] = s.library.publishedVersion;
        setLibraryVersions(map);
      })
      .catch(() => setLibraryVersions({}));
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  const buildReviewPageUrl = (pageId: string, reqId: string) => {
    const params = new URLSearchParams();
    if (reqId) params.set('req', reqId);
    params.set('page', pageId);
    return `/preview/${encodeURIComponent(project.slug)}?${params.toString()}`;
  };

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="rounded-2xl border border-stone-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Layers className="w-4 h-4 text-brand shrink-0" />
          <span className="text-xs font-bold text-stone-900">原型页面清单</span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-stone-600">
            共 {pages.length} 页 · {confirmedPagesCount} 页已定稿
          </span>
          <span className="text-[11px] text-stone-400 hidden sm:inline">
            点击「实时预览 / 打点」在新标签页查看完整交互效果
          </span>
        </div>

        <Button variant="primary" icon={Plus} onClick={() => setCreatePageModalOpen(true)}>
          <span>新建原型页</span>
        </Button>
      </div>

      {selectedReqId && (
        <RequirementPageRefsBar
          projectId={project.id}
          requirementId={selectedReqId}
          ownPageIds={pages.map((p) => p.id)}
        />
      )}

      {/* Inline Auto-Lint Feedback Bar (Page) */}
      {pageLintFeedback && pageLintFeedback.issues.length > 0 && (
        <div
          className={`rounded-2xl border px-4 py-3 space-y-2 ${
            pageLintFeedback.errorCount > 0
              ? 'border-rose-200 bg-rose-50/70'
              : 'border-amber-200 bg-amber-50/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-900">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  pageLintFeedback.errorCount > 0 ? 'text-rose-600' : 'text-amber-600'
                }`}
              />
              <span>
                页面自动体检：发现 {pageLintFeedback.errorCount} 个错误、
                {pageLintFeedback.warningCount} 个警告
              </span>
            </div>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              onClick={() => setPageLintFeedback(null)}
              aria-label="关闭体检提醒"
            />
          </div>
          <ul className="space-y-1 text-xs text-stone-700">
            {pageLintFeedback.issues.map((it, idx) => (
              <li key={`${it.code}-${idx}`} className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase ${
                    it.severity === 'error'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {it.severity === 'error' ? '错误' : '警告'}
                </span>
                <span>
                  {it.message}
                  {it.suggestion ? `（${it.suggestion}）` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {pages.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white py-14 text-center space-y-2.5">
          <Layers className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-600">该需求下还没有原型页面</div>
          <p className="text-[11px] text-stone-400">
            可以通过「发起协作工单」生成页面，或手动新建空白原型页。
          </p>
          <Button variant="primary" icon={Plus} onClick={() => setCreatePageModalOpen(true)}>
            <span>新建第一个原型页</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {pages.map((p, idx) => {
            const ep = p.endpointId ? endpoints.find((e) => e.id === p.endpointId) ?? null : null;
            const isMobileEp = ep ? endpointFormFactor(ep.kind) === 'phone' : false;
            const isExpanded = expandedPageId === p.id;
            const isActiveDataLoaded = selectedPageId === p.id;
            const isReordering = reorderingPageId === p.id;
            const subViewsCount = p.entries && p.entries.length > 0 ? p.entries.length : 1;

            return (
              <div
                key={p.id}
                className={`rounded-2xl border bg-white overflow-hidden transition ${
                  isExpanded
                    ? 'border-brand-border shadow-sm'
                    : 'border-stone-200 hover:border-stone-300'
                }`}
              >
                {/* Page Summary Row */}
                <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-brand">{p.code}</span>
                      <span className="text-sm font-bold text-stone-900 truncate max-w-md">
                        {p.title}
                      </span>

                      {(p.confirmedVersion ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          已定稿 v{p.confirmedVersion}
                        </span>
                      )}

                      {ep && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
                          {isMobileEp ? (
                            <Smartphone className="w-3 h-3 text-brand" />
                          ) : (
                            <Monitor className="w-3 h-3 text-stone-500" />
                          )}
                          {ep.name}
                        </span>
                      )}

                      {(() => {
                        const latest = p.endpointId ? libraryVersions[p.endpointId] ?? 0 : 0;
                        const used = p.uiLibraryVersion ?? 0;
                        if (!latest || !used || used >= latest) return null;
                        return (
                          <span
                            className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                            title={`本页基于界面库 v${used}，最新为 v${latest}。需要同步时在协作工单里让 AI 按新版重做本页；已有内容不会被自动修改。`}
                          >
                            界面库有新版 v{latest}
                          </span>
                        );
                      })()}

                      {p.isReusable && (
                        <span className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                          可复用
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 flex-wrap text-[11px] text-stone-500">
                      {p.menuPath && (
                        <span className="inline-flex items-center gap-1">
                          <FolderTree className="w-3 h-3 text-stone-400" />
                          <span>{p.menuPath}</span>
                        </span>
                      )}
                      <span>{subViewsCount > 1 ? `${subViewsCount} 个子屏` : '单屏'}</span>
                      {p.updatedAt && (
                        <span className="inline-flex items-center gap-1 text-stone-400">
                          <Clock className="w-3 h-3" />
                          <span>更新于 {formatTimestamp(p.updatedAt)}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Actions */}
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0 max-w-full">
                    {pages.length > 1 && (
                      <div className="inline-flex items-center rounded-lg border border-stone-200 bg-canvas overflow-hidden">
                        <button aria-label="向前移动顺序"
                          type="button"
                          disabled={isReordering || idx === 0}
                          onClick={() => void handleMovePage(p, -1)}
                          title="向前移动顺序"
                          className="p-1.5 text-stone-500 hover:bg-white hover:text-stone-800 disabled:opacity-35"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button aria-label="向后移动顺序"
                          type="button"
                          disabled={isReordering || idx === pages.length - 1}
                          onClick={() => void handleMovePage(p, 1)}
                          title="向后移动顺序"
                          className="p-1.5 border-l border-stone-200 text-stone-500 hover:bg-white hover:text-stone-800 disabled:opacity-35"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <a
                      href={buildReviewPageUrl(p.id, p.requirementId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-3 py-1.5 text-xs font-semibold transition shadow-2xs"
                      title="在新标签页实时预览并打点"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>实时预览 / 打点</span>
                    </a>

                    <Button
                      variant="secondary"
                      onClick={() =>
                        setSpecDrawerPage({
                          id: p.id,
                          code: p.code,
                          title: p.title,
                          endpointId: p.endpointId,
                          changeRole: p.changeRole,
                          changeNote: p.changeNote,
                          changeItems: p.changeItems,
                          specMd: p.specMd,
                        })
                      }
                      title="编辑本页改版要点、校验提示文案、交互逻辑与关联通知"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                      <span>规格文案</span>
                      {(Boolean(p.specMd?.trim()) || (p.changeItems?.length ?? 0) > 0) && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="已填写规格说明或改版要点" />
                      )}
                    </Button>

                    <Button
                      variant={isExpanded ? 'soft' : 'secondary'}
                      onClick={() => {
                        if (isExpanded) {
                          setExpandedPageId(null);
                        } else {
                          setSelectedPageId(p.id);
                          setExpandedPageId(p.id);
                        }
                      }}
                      title="展开查看该页面的历史定稿版本、版本对比与单页定稿"
                    >
                      <History className="w-3.5 h-3.5 text-brand" />
                      <span>版本与管理</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </Button>

                    <Button
                      size="xs"
                      icon={GitBranch}
                      iconOnly
                      onClick={() => {
                        setSelectedPageId(p.id);
                        setLineageModalOpen(true);
                      }}
                      title="跳转与历史版本"
                    />
                    <Button
                      size="xs"
                      icon={Pencil}
                      iconOnly
                      onClick={() => {
                        setSelectedPageId(p.id);
                        setEditPageModalOpen(true);
                      }}
                      title="编辑页面信息"
                    />
                  </div>
                </div>

                {/* Inline Expanded Version & Management Drawer */}
                {isExpanded && (
                  <div className="border-t border-stone-100 bg-canvas/50 px-4 py-3.5 space-y-3">
                    {!isActiveDataLoaded || pageLoading ? (
                      <div className="py-4 flex items-center justify-center gap-2 text-xs text-stone-400">
                        <Loader2 className="w-4 h-4 animate-spin text-brand" />
                        <span>正在加载页面版本记录...</span>
                      </div>
                    ) : loadError.page ? (
                      <ReadFailure
                        message={loadError.page}
                        retry={() => void loadPageWorkspace(p.id)}
                      />
                    ) : (
                      <>
                        {/* Version & Quick Actions Strip */}
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-2.5">
                          <div className="text-xs text-stone-600 space-y-0.5">
                            <div className="font-semibold text-stone-800">
                              {pageDraft?.current
                                ? `最近更新：${formatTimestamp(pageDraft.current.updatedAt)}`
                                : '当前版本已定稿'}
                            </div>
                            <div className="text-[11px] text-stone-400">
                              {pageDraft?.previous
                                ? '存在上一版修改记录，可一键回退或比较差异'
                                : '暂无改前对比记录'}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            {canComparePage && (
                              <Button
                                size="xs"
                                onClick={() => setDiffModalKind('page')}
                                title="对比当前版本与上一版或最新定稿版本"
                              >
                                <GitCompare className="w-3.5 h-3.5 text-brand" />
                                <span>版本对比</span>
                              </Button>
                            )}
                            <Button
                              size="xs"
                              icon={RotateCcw}
                              disabled={savingPage || !pageDraft?.previous}
                              onClick={handleRestorePagePrevious}
                              title="回退到改前上一版"
                            >
                              <span>回退上一版</span>
                            </Button>
                            <Button
                              variant="success"
                              size="xs"
                              icon={ShieldCheck}
                              loading={confirmingPage}
                              disabled={confirmingPage}
                              onClick={handleConfirmPageMilestone}
                              title="将本页当前内容定稿为正式里程碑"
                            >
                              <span>定稿本页</span>
                            </Button>
                            <Button
                              variant="danger"
                              size="xs"
                              icon={Trash2}
                              loading={deletingPage}
                              disabled={deletingPage}
                              onClick={() => void handleDeletePage()}
                              title="删除此原型页面"
                            >
                              <span>删除页面</span>
                            </Button>
                          </div>
                        </div>

                        {/* Immutable Milestones List */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-stone-500 px-1">
                            已确认定稿历史（共 {pageMilestones.length} 版）
                          </div>
                          {pageMilestones.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-stone-200 bg-white px-4 py-4 text-center text-xs text-stone-400">
                              暂无已确认里程碑，点击上方「定稿本页」或「定稿全套」生成正式版本。
                            </div>
                          ) : (
                            <div className="rounded-xl border border-stone-200 bg-white divide-y divide-stone-100 overflow-hidden">
                              {[...pageMilestones]
                                .sort((a, b) => b.version - a.version)
                                .map((m) => (
                                  <div
                                    key={m.id}
                                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800 shrink-0">
                                        v{m.version}
                                      </span>
                                      <span className="font-medium text-stone-800 truncate">
                                        {m.note || '确认定稿'}
                                      </span>
                                      <span className="text-[11px] text-stone-400 shrink-0">
                                        · {m.confirmedBy || '产品负责人'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 text-[11px] text-stone-400 font-mono shrink-0">
                                      {m.contentHash && <span>内容指纹 {m.contentHash.slice(0, 8)}</span>}
                                      <span>
                                        {m.confirmedAt
                                          ? formatTimestamp(m.confirmedAt)
                                          : '—'}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <PageSpecEditorDrawer
        open={Boolean(specDrawerPage)}
        projectId={project.id}
        page={specDrawerPage}
        allPages={pages}
        enableAiPolish
        onClose={() => setSpecDrawerPage(null)}
        onSaved={({ pageId, specMd, changeItems }) => {
          ws.setPages(prev =>
            prev.map(item => (item.id === pageId ? { ...item, specMd, changeItems } : item))
          );
        }}
      />
    </div>
  );
}
