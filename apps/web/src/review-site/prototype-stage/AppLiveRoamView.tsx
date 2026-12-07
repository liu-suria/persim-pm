import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, ExternalLink, Layers, Smartphone, Sparkles } from 'lucide-react';
import type { FlowNodeView, RequirementFlowView } from '@persim/shared';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import { flattenFlowNodes } from './flow-links';
import { resolveStoryboardFrameMetrics } from './stage-viewport';

interface RoamPageItem {
  pageId: string;
  code: string;
  title: string;
  entryFile?: string;
  nodeRole?: FlowNodeView['nodeRole'];
  changeNote?: string;
  specBullets?: string[];
  flowId: string;
  flowTitle: string;
  flowCode: string;
}

interface AppLiveRoamViewProps {
  activeFlow: RequirementFlowView;
  allEndpointFlows: RequirementFlowView[];
  initialPageId?: string | null;
  assetMapMode?: boolean;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
}

export function AppLiveRoamView({
  activeFlow,
  allEndpointFlows,
  initialPageId,
  assetMapMode = false,
  buildRenderUrl,
  onOpenSingle,
  viewportWidth,
  viewportHeight,
  isTablet,
}: AppLiveRoamViewProps) {
  const { byId, byCode, currentFlowPages } = useMemo(() => {
    const idMap = new Map<string, RoamPageItem>();
    const codeMap = new Map<string, RoamPageItem>();
    const activeFlowList: RoamPageItem[] = [];

    const collectFlow = (fl: RequirementFlowView, intoActiveList: boolean) => {
      const seenInFlow = new Set<string>();
      for (const n of flattenFlowNodes(fl.nodes)) {
        if (!n.pageId || !n.page) continue;
        const item: RoamPageItem = {
          pageId: n.pageId,
          code: n.page.code,
          title: n.page.title,
          entryFile: n.page.entryFile,
          nodeRole: n.nodeRole,
          changeNote: n.page.changeNote,
          specBullets: n.page.specBullets,
          flowId: fl.id,
          flowTitle: fl.projectFlowTitle || fl.title,
          flowCode: fl.projectFlowCode || '',
        };
        if (intoActiveList && !seenInFlow.has(n.pageId)) {
          seenInFlow.add(n.pageId);
          activeFlowList.push(item);
        }
        if (!idMap.has(n.pageId) || intoActiveList) {
          idMap.set(n.pageId, item);
        }
        const key = n.page.code.trim().toUpperCase();
        if (key && (!codeMap.has(key) || intoActiveList)) {
          codeMap.set(key, item);
        }
      }
    };

    for (const fl of allEndpointFlows) {
      if (fl.id !== activeFlow.id && fl.projectFlowStatus !== 'archived') {
        collectFlow(fl, false);
      }
    }
    collectFlow(activeFlow, true);

    return { byId: idMap, byCode: codeMap, currentFlowPages: activeFlowList };
  }, [activeFlow, allEndpointFlows]);

  const defaultPageId =
    (initialPageId && byId.has(initialPageId) ? initialPageId : null) ??
    currentFlowPages[0]?.pageId ??
    Array.from(byId.keys())[0] ??
    '';

  const [history, setHistory] = useState<string[]>(() => (defaultPageId ? [defaultPageId] : []));

  useEffect(() => {
    if (defaultPageId) {
      setHistory([defaultPageId]);
    }
  }, [activeFlow.id, initialPageId, defaultPageId]);

  const currentPageId = history[history.length - 1] ?? defaultPageId;
  const currentPage = currentPageId ? byId.get(currentPageId) ?? null : null;

  const navigateTo = (targetPageId: string) => {
    if (!targetPageId || !byId.has(targetPageId)) return;
    setHistory(prev => {
      if (prev[prev.length - 1] === targetPageId) return prev;
      return [...prev.slice(-11), targetPageId];
    });
  };

  // Intercept in-prototype data-page-code clicks so the user can roam the live APP seamlessly
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object' || data.type !== 'suria:navigate-page') return;
      const rawCode = typeof data.pageCode === 'string' ? data.pageCode.trim().toUpperCase() : '';
      if (!rawCode) return;
      const target = byCode.get(rawCode);
      if (target) {
        navigateTo(target.pageId);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [byCode]);

  const frameMetrics = useMemo(
    () => resolveStoryboardFrameMetrics({ viewportWidth, viewportHeight, isTablet }),
    [viewportWidth, viewportHeight, isTablet]
  );
  const phoneW = Math.min(390, frameMetrics.nativeW);
  const phoneH = Math.min(780, Math.max(660, frameMetrics.nativeH - 40));

  if (!currentPage) {
    return (
      <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-400">
        当前流程暂无可漫游的页面
      </div>
    );
  }

  const roleMeta = !assetMapMode && currentPage.nodeRole ? CHANGE_ROLE_META[currentPage.nodeRole] : null;
  const rules =
    currentPage.specBullets && currentPage.specBullets.length > 0
      ? currentPage.specBullets
      : currentPage.changeNote
        ? [currentPage.changeNote]
        : [];

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-[#f8fafc]">
      {/* CENTER STAGE: Breadcrumb + Live Interactive Phone */}
      <div
        className="flex min-w-0 flex-1 flex-col items-center overflow-y-auto px-6 py-4"
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Breadcrumb navigation bar */}
        <div className="mb-3 flex w-full max-w-[640px] items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 shadow-2xs">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto text-[11.5px]">
            <button
              type="button"
              disabled={history.length <= 1}
              onClick={() => setHistory(prev => (prev.length > 1 ? prev.slice(0, -1) : prev))}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowLeft className="h-3 w-3" />
              返回
            </button>
            <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap pl-1">
              {history.map((pid, idx) => {
                const item = byId.get(pid);
                if (!item) return null;
                const isLast = idx === history.length - 1;
                return (
                  <span key={`${pid}-${idx}`} className="inline-flex items-center gap-1">
                    {idx > 0 && <ChevronRight className="h-3 w-3 text-slate-300" />}
                    <button
                      type="button"
                      onClick={() => setHistory(prev => prev.slice(0, idx + 1))}
                      className={`rounded px-1.5 py-0.5 transition ${
                        isLast
                          ? 'bg-slate-900 font-semibold text-white'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {item.title}
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
          <span className="hidden shrink-0 items-center gap-1 text-[10.5px] text-slate-400 sm:inline-flex">
            <Smartphone className="h-3 w-3" />
            直接点击屏幕内按钮即可交互演示
          </span>
        </div>

        {/* Live Phone Frame */}
        <div
          className="relative shrink-0 overflow-hidden rounded-[36px] border-[6px] border-slate-900 bg-white shadow-[0_20px_50px_rgba(15,23,42,0.16)]"
          style={{ width: phoneW, height: phoneH }}
        >
          <iframe
            key={currentPage.pageId}
            src={buildRenderUrl(currentPage.pageId, currentPage.entryFile)}
            title={`${currentPage.code} ${currentPage.title}`}
            className="h-full w-full border-0 bg-white"
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
          />
        </div>
      </div>

      {/* RIGHT INSPECTOR: Synchronized Page Spec & Quick Step Switcher */}
      <aside className="flex w-[320px] xl:w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
              {currentPage.code}
            </span>
            {roleMeta && (
              <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${roleMeta.badgeClass}`}>
                {roleMeta.label}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 text-[14px] font-bold text-slate-900">{currentPage.title}</h3>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
            <span className="truncate">
              所属：{currentPage.flowCode ? `${currentPage.flowCode} · ` : ''}
              {currentPage.flowTitle}
            </span>
            <button
              type="button"
              onClick={() => onOpenSingle(currentPage.pageId)}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-sky-600 hover:text-sky-700"
            >
              单屏批注
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {/* Quick step switcher */}
          <section>
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <Layers className="h-3.5 w-3.5 text-slate-400" />
              <span>当前流程快捷切屏（{currentFlowPages.length} 屏）</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {currentFlowPages.map((p, idx) => {
                const active = p.pageId === currentPage.pageId;
                return (
                  <button
                    key={p.pageId}
                    type="button"
                    onClick={() => navigateTo(p.pageId)}
                    className={`rounded-lg border px-2 py-1 text-left text-[11px] transition ${
                      active
                        ? 'border-slate-900 bg-slate-900 font-semibold text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <span className="mr-1 opacity-70">{idx + 1}.</span>
                    <span>{p.title}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Synchronized Spec / Change Note */}
          <section>
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>本屏业务规则与改动说明</span>
            </div>
            {rules.length > 0 ? (
              <ul className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-[12px] leading-relaxed text-slate-700">
                {rules.map((line, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 p-3 text-[11.5px] text-slate-400">
                点击右上角「单屏批注」可查看该页完整 5 维规格与评论批注。
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
