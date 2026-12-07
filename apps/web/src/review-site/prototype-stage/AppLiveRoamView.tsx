import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink, Layers, MessageSquare, Smartphone, Sparkles } from 'lucide-react';
import { familyKey, type FlowNodeView, type NavContext, type RequirementFlowEdge, type RequirementFlowView } from '@persim/shared';
import { PrototypeViewport } from '../../components/PrototypeViewport';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import type { PendingPin, ReviewAnnotation } from '../types';
import { EDGE_STYLE_META, getFlowNodeKind } from './flow-dag-layout';
import { flattenFlowNodes } from './flow-links';
import { resolveStoryboardFrameMetrics } from './stage-viewport';
import { useNavigateBridge } from './useNavigateBridge';

interface RoamPageItem {
  pageId: string;
  nodeId?: string;
  code: string;
  baseCode?: string;
  title: string;
  entryFile?: string;
  nodeRole?: FlowNodeView['nodeRole'];
  changeNote?: string;
  specBullets?: string[];
  flowId: string;
  flowTitle: string;
  flowCode: string;
}

interface RoamNextStep {
  edgeId: string;
  targetPageId: string;
  targetTitle: string;
  targetCode: string;
  label: string;
  edgeType: RequirementFlowEdge['edgeType'];
}

interface AppLiveRoamViewProps {
  activeFlow: RequirementFlowView;
  edges?: RequirementFlowEdge[];
  allEndpointFlows: RequirementFlowView[];
  initialPageId?: string | null;
  assetMapMode?: boolean;
  pinMode?: boolean;
  annotations?: ReviewAnnotation[];
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
}

export function AppLiveRoamView({
  activeFlow,
  edges,
  allEndpointFlows,
  initialPageId,
  assetMapMode = false,
  pinMode = false,
  annotations = [],
  onCapturePin,
  onOpenAnnotations,
  buildRenderUrl,
  onOpenSingle,
  viewportWidth,
  viewportHeight,
  isTablet,
}: AppLiveRoamViewProps) {
  const { byId, byCode, byBaseCode, byEntryFile, currentFlowPages } = useMemo(() => {
    const idMap = new Map<string, RoamPageItem>();
    const codeMap = new Map<string, RoamPageItem>();
    const baseCodeMap = new Map<string, RoamPageItem>();
    const entryFileMap = new Map<string, RoamPageItem>();
    const activeFlowList: RoamPageItem[] = [];

    const collectFlow = (fl: RequirementFlowView, intoActiveList: boolean) => {
      const seenInFlow = new Set<string>();
      for (const n of flattenFlowNodes(fl.nodes)) {
        if (!n.pageId || !n.page) continue;
        const item: RoamPageItem = {
          pageId: n.pageId,
          nodeId: intoActiveList ? n.id : undefined,
          code: n.page.code,
          baseCode: n.page.baseCode,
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
        const baseKey = (n.page.baseCode || '').trim().toUpperCase();
        if (baseKey && (!baseCodeMap.has(baseKey) || intoActiveList)) {
          baseCodeMap.set(baseKey, item);
        }
        const fileKey = (n.page.entryFile || '').trim().toLowerCase();
        if (fileKey && (!entryFileMap.has(fileKey) || intoActiveList)) {
          entryFileMap.set(fileKey, item);
        }
      }
    };

    for (const fl of allEndpointFlows) {
      if (fl.id !== activeFlow.id && fl.projectFlowStatus !== 'archived') {
        collectFlow(fl, false);
      }
    }
    collectFlow(activeFlow, true);

    return {
      byId: idMap,
      byCode: codeMap,
      byBaseCode: baseCodeMap,
      byEntryFile: entryFileMap,
      currentFlowPages: activeFlowList,
    };
  }, [activeFlow, allEndpointFlows]);

  // Resolve outgoing flow transitions for each page in the active flow (traversing through decision diamonds)
  const nextStepsByPageId = useMemo(() => {
    const result = new Map<string, RoamNextStep[]>();
    const flatNodes = flattenFlowNodes(activeFlow.nodes);
    const nodeMap = new Map(flatNodes.map(n => [n.id, n]));
    const flowEdges = edges ?? activeFlow.edges ?? [];
    const outgoing = new Map<string, RequirementFlowEdge[]>();
    for (const e of flowEdges) {
      const list = outgoing.get(e.sourceNodeId) ?? [];
      list.push(e);
      outgoing.set(e.sourceNodeId, list);
    }

    for (const node of flatNodes) {
      if (!node.pageId || getFlowNodeKind(node) !== 'page') continue;
      const steps: RoamNextStep[] = [];
      const seenTargets = new Set<string>();
      const queue: Array<{ edge: RequirementFlowEdge; prefixLabel: string; depth: number }> = (
        outgoing.get(node.id) ?? []
      ).map(edge => ({ edge, prefixLabel: '', depth: 0 }));

      while (queue.length > 0) {
        const { edge, prefixLabel, depth } = queue.shift()!;
        if (depth > 3) continue;
        const target = nodeMap.get(edge.targetNodeId);
        if (!target) continue;
        const ownLabel = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
        const combinedLabel = [prefixLabel, ownLabel].filter(Boolean).join(' → ');

        if (target.pageId && target.page && getFlowNodeKind(target) === 'page') {
          if (!seenTargets.has(target.pageId)) {
            seenTargets.add(target.pageId);
            steps.push({
              edgeId: edge.id,
              targetPageId: target.pageId,
              targetTitle: target.page.title,
              targetCode: target.page.code,
              label: combinedLabel || '下一步',
              edgeType: edge.edgeType,
            });
          }
        } else {
          // Decision or intermediate node: traverse its outgoing edges
          for (const nextEdge of outgoing.get(target.id) ?? []) {
            queue.push({ edge: nextEdge, prefixLabel: combinedLabel, depth: depth + 1 });
          }
        }
      }

      if (steps.length > 0) {
        result.set(node.pageId, steps);
      }
    }
    return result;
  }, [activeFlow, edges]);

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

  const roamIframeRef = useRef<HTMLIFrameElement | null>(null);

  const navContext = useMemo<NavContext | null>(() => {
    if (!currentPage) return null;
    const pages = Array.from(byId.values()).map(p => ({
      pageId: p.pageId,
      code: p.code,
      baseCode: p.baseCode,
      requirementId: null,
      versionNumber: 1,
      confirmed: true,
      familyKey: familyKey({ base_code: p.baseCode, code: p.code }),
    }));
    return {
      mode: 'draft',
      sourcePageId: currentPage.pageId,
      requirementId: null,
      catalog: { pages },
    };
  }, [currentPage, byId]);

  useNavigateBridge({
    context: navContext,
    iframeRef: roamIframeRef,
    resolveLegacy: msg => {
      const rawCode = typeof msg.pageCode === 'string' ? msg.pageCode.trim().toUpperCase() : '';
      const rawHref = typeof msg.href === 'string' ? msg.href.trim() : '';
      const cleanHref = rawHref.split(/[?#]/)[0].replace(/^\.\//, '').toLowerCase();
      let target: RoamPageItem | undefined;
      if (rawCode) {
        target = byCode.get(rawCode) ?? byBaseCode.get(rawCode);
      }
      if (!target && cleanHref) {
        target =
          currentFlowPages.find(p => (p.entryFile || '').trim().toLowerCase() === cleanHref) ??
          byEntryFile.get(cleanHref);
      }
      if (!target && rawHref) {
        const codeMatch = rawHref.match(/([A-Z]{1,4}-\d+(?:-v\d+)?)/i);
        if (codeMatch) {
          const upper = codeMatch[1].toUpperCase();
          target = byCode.get(upper) ?? byBaseCode.get(upper);
        }
      }
      if (!target) return null;
      const params: Record<string, string> = {};
      if (msg.orderNo) params.orderNo = msg.orderNo;
      return {
        kind: 'page',
        pageKey: familyKey({ base_code: target.baseCode, code: target.code }),
        params,
      };
    },
    onResolved: res => {
      if (res.ok) navigateTo(res.pageId);
    },
    onBack: () => {
      setHistory(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
    },
  });

  const frameMetrics = useMemo(
    () => resolveStoryboardFrameMetrics({ viewportWidth, viewportHeight, isTablet }),
    [viewportWidth, viewportHeight, isTablet]
  );
  const phoneW = Math.min(390, frameMetrics.nativeW);
  const phoneH = Math.min(844, Math.max(760, frameMetrics.nativeH));
  const bezelPx = 6;
  const outerW = phoneW + bezelPx * 2;
  const outerH = phoneH + bezelPx * 2;

  // Auto fit-height scaling so the full phone (Dynamic Island -> Home Indicator) never clips
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const recalc = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      const availH = h - 76; // breadcrumb bar + vertical padding
      const availW = w - 32; // horizontal padding
      const next = Math.min(1, Math.max(0.55, Math.min(availH / outerH, availW / outerW)));
      setFitScale(Number(next.toFixed(3)));
    };
    recalc();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [outerW, outerH]);

  if (!currentPage) {
    return (
      <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-400">
        当前流程暂无可漫游的页面
      </div>
    );
  }

  const pagePins = annotations.filter(
    a =>
      a.pageId === currentPage.pageId &&
      a.status !== 'dismissed' &&
      a.xPct != null &&
      a.yPct != null &&
      (a.xPct > 0 || a.yPct > 0)
  );

  const handlePhonePinClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!pinMode || !onCapturePin) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.min(98, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.min(98, Math.max(2, ((e.clientY - rect.top) / rect.height) * 100));
    onCapturePin({
      xPct,
      yPct,
      pageId: currentPage.pageId,
      entryFile: currentPage.entryFile,
    });
  };

  const roleMeta = !assetMapMode && currentPage.nodeRole ? CHANGE_ROLE_META[currentPage.nodeRole] : null;
  const rules =
    currentPage.specBullets && currentPage.specBullets.length > 0
      ? currentPage.specBullets
      : currentPage.changeNote
        ? [currentPage.changeNote]
        : [];

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-[#f8fafc]">
      {/* CENTER STAGE: Breadcrumb + Auto Fit-Height Live Interactive Phone */}
      <div
        ref={stageRef}
        className="flex min-w-0 flex-1 flex-col items-center justify-start overflow-hidden px-4 py-3"
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Breadcrumb navigation bar */}
        <div className="mb-2.5 flex w-full max-w-[640px] shrink-0 items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 shadow-2xs">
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

        {/* Live Phone Frame (scaled to fit viewport height cleanly) */}
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <div
            className="relative shrink-0"
            style={{
              width: Math.round(outerW * fitScale),
              height: Math.round(outerH * fitScale),
            }}
          >
            <div
              className={`relative origin-top-left overflow-hidden rounded-[40px] border-[6px] bg-white shadow-[0_20px_50px_rgba(15,23,42,0.16)] ${
                pinMode ? 'border-amber-500 ring-2 ring-amber-300/70' : 'border-slate-900'
              }`}
              style={{
                width: outerW,
                height: outerH,
                transform: `scale(${fitScale})`,
              }}
            >
              <PrototypeViewport
                key={currentPage.pageId}
                page={{ id: currentPage.pageId, endpointKind: isTablet ? 'tablet' : 'mobile', format: 'v1' }}
                mode="bare"
                src={buildRenderUrl(currentPage.pageId, currentPage.entryFile)}
                title={`${currentPage.code} ${currentPage.title}`}
                iframeRef={roamIframeRef}
                className="h-full w-full"
                iframeClassName="h-full w-full border-0 bg-white"
              />

              {/* Existing Pin Markers */}
              {pagePins.map((pin, pIdx) => (
                <button
                  key={pin.id}
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onOpenAnnotations?.();
                  }}
                  title={`${pin.authorName}: ${pin.content}`}
                  style={{ left: `${pin.xPct}%`, top: `${pin.yPct}%` }}
                  className={`absolute z-20 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-md transition hover:scale-110 ${
                    pin.status === 'resolved' ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                >
                  {pIdx + 1}
                </button>
              ))}

              {/* Pin Capture Overlay */}
              {pinMode && onCapturePin && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={handlePhonePinClick}
                  title={`点击在 ${currentPage.code} ${currentPage.title} 上打点评论`}
                  className="absolute inset-0 z-30 cursor-crosshair bg-amber-400/[0.06] transition hover:bg-amber-400/[0.14]"
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT INSPECTOR: Synchronized Page Spec & Quick Step Switcher */}
      <aside className="flex w-[320px] xl:w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
              {currentPage.code}
            </span>
            <div className="flex items-center gap-1.5">
              {pagePins.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenAnnotations?.()}
                  className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-bold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-100"
                  title={`当前页有 ${pagePins.length} 条打点评论，点击查看`}
                >
                  <MessageSquare className="h-3 w-3" />
                  <span>{pagePins.length}</span>
                </button>
              )}
              {roleMeta && (
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${roleMeta.badgeClass}`}>
                  {roleMeta.label}
                </span>
              )}
            </div>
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
          {/* Interactive Outgoing Flow Transitions (from Flow Edges) */}
          {(nextStepsByPageId.get(currentPage.pageId)?.length ?? 0) > 0 && (
            <section>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <ArrowRight className="h-3.5 w-3.5 text-sky-500" />
                <span>本屏流转去向（点击直达）</span>
              </div>
              <div className="space-y-1.5">
                {(nextStepsByPageId.get(currentPage.pageId) ?? []).map(step => {
                  const style = EDGE_STYLE_META[step.edgeType] ?? EDGE_STYLE_META.main;
                  return (
                    <button
                      key={`${step.edgeId}-${step.targetPageId}`}
                      type="button"
                      onClick={() => navigateTo(step.targetPageId)}
                      className="group flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/80 px-2.5 py-2 text-left transition hover:border-sky-300 hover:bg-sky-50/70"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold"
                            style={{ backgroundColor: style.pillBg, color: style.pillText }}
                          >
                            {style.label}
                          </span>
                          <span className="truncate text-[11.5px] font-semibold text-slate-800 group-hover:text-sky-800">
                            {step.targetTitle}
                          </span>
                        </div>
                        {step.label && (
                          <div className="mt-0.5 truncate text-[10.5px] text-slate-500">
                            触发：{step.label}
                          </div>
                        )}
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-600" />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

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
