import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Filter, GitBranch, Search, Smartphone } from 'lucide-react';
import type { EndpointKind, FlowNodeView, RequirementFlowView } from '@persim/shared';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import { flattenFlowNodes } from './flow-links';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import { resolveStoryboardFrameMetrics } from './stage-viewport';

interface AppPanoramaMapViewProps {
  activeFlow: RequirementFlowView;
  allEndpointFlows: RequirementFlowView[];
  assetMapMode?: boolean;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onRoamPage: (pageId: string) => void;
  onOpenSingle: (pageId: string) => void;
  onSelectFlow?: (flow: RequirementFlowView) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
  endpointKind?: EndpointKind;
}

export function AppPanoramaMapView({
  activeFlow,
  allEndpointFlows,
  assetMapMode = false,
  buildRenderUrl,
  onRoamPage,
  onOpenSingle,
  onSelectFlow,
  viewportWidth,
  viewportHeight,
  isTablet,
  endpointKind,
}: AppPanoramaMapViewProps) {
  const [query, setQuery] = useState('');
  const [diffLensOnly, setDiffLensOnly] = useState(!assetMapMode);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const scrolledFlowKeyRef = useRef<string | null>(null);

  const isFlowActive = (fl: RequirementFlowView) =>
    fl.id === activeFlow.id ||
    (Boolean(activeFlow.projectFlowId) && fl.projectFlowId === activeFlow.projectFlowId);

  // Deduplicate active (non-archived) flows on this endpoint to their latest version
  const sections = useMemo(() => {
    const latestByKey = new Map<string, RequirementFlowView>();
    const sourceFlows = allEndpointFlows.length > 0 ? allEndpointFlows : [activeFlow];
    for (const fl of sourceFlows) {
      if (fl.projectFlowStatus === 'archived') continue;
      if (activeFlow.endpointId && fl.endpointId !== activeFlow.endpointId) continue;
      const key = fl.projectFlowId || `${fl.endpointId || ''}:${fl.title}`;
      const prev = latestByKey.get(key);
      const flVer = fl.flowVersionNum ?? 0;
      const prevVer = prev?.flowVersionNum ?? 0;
      if (
        !prev ||
        flVer > prevVer ||
        (flVer === prevVer && (fl.updatedAt || fl.createdAt || '') >= (prev.updatedAt || prev.createdAt || ''))
      ) {
        latestByKey.set(key, fl);
      }
    }
    const q = query.trim().toLowerCase();
    return Array.from(latestByKey.values())
      .sort(
        (a, b) =>
          (a.projectFlowCode || '').localeCompare(b.projectFlowCode || '', undefined, { numeric: true }) ||
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      )
      .map(fl => {
        const seen = new Set<string>();
        const nodes: FlowNodeView[] = [];
        for (const n of flattenFlowNodes(fl.nodes)) {
          if (!n.pageId || !n.page || seen.has(n.pageId)) continue;
          seen.add(n.pageId);
          if (q) {
            const hay = `${fl.projectFlowCode || ''} ${fl.projectFlowTitle || fl.title} ${n.page.code} ${n.page.title}`.toLowerCase();
            if (!hay.includes(q)) continue;
          }
          nodes.push(n);
        }
        return { flow: fl, nodes };
      })
      .filter(s => s.nodes.length > 0);
  }, [activeFlow, allEndpointFlows, query]);

  const frameMetrics = useMemo(
    () => resolveStoryboardFrameMetrics({ viewportWidth, viewportHeight, isTablet }),
    [viewportWidth, viewportHeight, isTablet]
  );
  const thumb = frameMetrics.scaleCard(0.46);
  const currentReqId = activeFlow.requirementId;

  useEffect(() => {
    if (query.trim()) return;
    const match = sections.find(s => isFlowActive(s.flow));
    if (!match) return;
    const key = `${activeFlow.id}:${match.flow.id}`;
    if (scrolledFlowKeyRef.current === key) return;
    const el = sectionRefs.current[match.flow.id];
    if (!el) return;
    scrolledFlowKeyRef.current = key;
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [activeFlow.id, activeFlow.projectFlowId, sections, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f8fafc]">
      {/* Top Panorama Control Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2">
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索模块、页面编号或标题…"
              className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2.5 text-[12px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            />
          </div>
          <span className="text-[11.5px] text-slate-500">
            共 {sections.length} 个现行分区 · {sections.reduce((acc, s) => acc + s.nodes.length, 0)} 屏
          </span>
        </div>

        {!assetMapMode && (
          <button
            type="button"
            onClick={() => setDiffLensOnly(v => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition ${
              diffLensOnly
                ? 'border-amber-400 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>{diffLensOnly ? `已高亮本需求改动（${activeFlow.requirementCode}）` : '高亮本需求改动'}</span>
          </button>
        )}
      </div>

      {/* Figma-Style Section Grid */}
      <div
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4"
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {sections.length === 0 ? (
          <div className="flex h-48 items-center justify-center text-sm text-slate-400">
            没有匹配的分区或页面
          </div>
        ) : (
          sections.map(({ flow, nodes }) => {
            const isCurrentFlow = isFlowActive(flow);
            return (
              <section
                key={flow.id}
                ref={el => {
                  sectionRefs.current[flow.id] = el;
                }}
                className={`scroll-mt-4 rounded-2xl border p-4 shadow-2xs transition ${
                  isCurrentFlow
                    ? 'border-brand/60 bg-white ring-2 ring-brand/15'
                    : 'border-slate-200/80 bg-white/85'
                }`}
              >
                <header className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2">
                    <GitBranch className="h-4 w-4 text-amber-600" />
                    {flow.projectFlowCode && (
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white">
                        {flow.flowVersionCode || flow.projectFlowCode}
                      </span>
                    )}
                    <h3 className="text-[13.5px] font-bold text-slate-900">
                      {flow.projectFlowTitle || flow.title}
                    </h3>
                    {isCurrentFlow && (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-ink border border-brand-border">
                        当前流程
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-500">
                      {nodes.length} 屏 · {flow.requirementCode}
                    </span>
                  </div>
                  {onSelectFlow && !isCurrentFlow && (
                    <button
                      type="button"
                      onClick={() => onSelectFlow(flow)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                    >
                      切入该流程画板 →
                    </button>
                  )}
                </header>

                <div className="flex flex-wrap gap-4">
                  {nodes.map(node => {
                    const page = node.page!;
                    const isChangedInCurrentReq =
                      flow.requirementId === currentReqId &&
                      (node.nodeRole === 'new' || node.nodeRole === 'modified');
                    const dimmed = !assetMapMode && diffLensOnly && !isChangedInCurrentReq;
                    const roleMeta = !assetMapMode && node.nodeRole ? CHANGE_ROLE_META[node.nodeRole] : null;
                    const ringClass =
                      !assetMapMode && isChangedInCurrentReq
                        ? node.nodeRole === 'new'
                          ? 'ring-2 ring-emerald-500 border-emerald-300'
                          : 'ring-2 ring-amber-500 border-amber-300'
                        : 'border-slate-200 hover:border-slate-400';

                    return (
                      <div
                        key={node.id}
                        className={`group flex flex-col rounded-xl border bg-slate-50/70 p-2 transition ${ringClass} ${
                          dimmed ? 'opacity-40 grayscale-[35%] hover:opacity-90 hover:grayscale-0' : ''
                        }`}
                        style={{ width: thumb.width + 18 }}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px]">
                          <span className="truncate font-semibold text-slate-800" title={`${page.code} ${page.title}`}>
                            <span className="mr-1 font-mono text-[10px] text-slate-400">{page.code}</span>
                            {page.title}
                          </span>
                          {roleMeta && isChangedInCurrentReq && (
                            <span className={`shrink-0 rounded px-1 py-0.5 text-[9.5px] font-semibold ${roleMeta.badgeClass}`}>
                              {roleMeta.label}
                            </span>
                          )}
                        </div>

                        <div
                          className="relative overflow-hidden rounded-[20px] border-[3px] border-[#20242c] bg-white shadow-xs"
                          style={{ width: thumb.width, height: thumb.height }}
                        >
                          <LazyStoryboardFrame
                            src={buildRenderUrl(page.id, page.entryFile)}
                            title={`${page.code} ${page.title}`}
                            nativeWidth={frameMetrics.nativeW}
                            nativeHeight={frameMetrics.nativeH}
                            scale={thumb.scale}
                            endpointKind={endpointKind}
                          />
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900/0 opacity-0 transition group-hover:bg-slate-900/45 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => onRoamPage(page.id)}
                              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-slate-900 shadow hover:bg-slate-100"
                            >
                              <Smartphone className="h-3 w-3" />
                              交互演示
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenSingle(page.id)}
                              className="inline-flex items-center gap-1 rounded-full bg-slate-900/90 px-3 py-1 text-[11px] font-semibold text-white shadow hover:bg-slate-900"
                            >
                              <ExternalLink className="h-3 w-3" />
                              单屏批注
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
