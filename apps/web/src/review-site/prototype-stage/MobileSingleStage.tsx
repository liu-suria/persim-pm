import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, Columns2, CornerUpLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import { PageHoverPreviewTrigger } from '../PageHoverPreview';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function MobileSingleStage({ m }: { m: PrototypeStageModel }) {
  const {
    projectId,
    page,
    requirement,
    endpoint,
    viewMode,
    allPages,
    flowRules,
    onFlowRulesChanged,
    pageNotifications,
    onPageNotificationsChanged,
    displayCode,
    onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    onChangeItemsSaved,
    onSelectPage,
    frameMode,
    rawOuterW,
    rawOuterH,
    innerPhoneShellCount,
    lineage,
    mobileZoomMode,
    mobileFitZoom,
    mobileRailsVisible,
    flowScopeMode,
    setFlowScopeMode,
    contextRefPageIds,
    skipOuterPhoneBezel,
  } = m;

  const [upstreamRailOpen, setUpstreamRailOpen] = useState(false);

  const pageMap = useMemo(() => new Map(allPages.map(p => [p.id, p])), [allPages]);

  // Compact top chain: deduplicated upstream & downstream pages for quick hover preview
  const { quickUpstream, quickDownstream, hasReturnToSource } = useMemo(() => {
    const upMap = new Map<string, { pageId: string; code: string; title: string; trigger?: string }>();
    const downMap = new Map<string, { pageId: string; code: string; title: string; trigger?: string }>();
    let hasRet = false;

    for (const r of flowRules) {
      if (r.pageId === page.id) {
        if (r.sourceType === 'page' && r.sourcePageId && r.sourcePageId !== page.id) {
          const sp = pageMap.get(r.sourcePageId);
          if (!upMap.has(r.sourcePageId)) {
            upMap.set(r.sourcePageId, {
              pageId: r.sourcePageId,
              code: r.sourcePageCode || sp?.code || '页面',
              title: r.sourcePageTitle || sp?.title || '来源页',
              trigger: r.scenarioName,
            });
          }
        }
        if (r.actionType === 'forward' && r.targetPageId && r.targetPageId !== page.id) {
          const tp = pageMap.get(r.targetPageId);
          if (!downMap.has(r.targetPageId)) {
            downMap.set(r.targetPageId, {
              pageId: r.targetPageId,
              code: r.targetPageCode || tp?.code || '页面',
              title: r.targetPageTitle || tp?.title || '目标页',
              trigger: r.triggerLabel,
            });
          }
        }
        if (r.actionType === 'return_to_source') hasRet = true;
      } else if (r.actionType === 'forward' && r.targetPageId === page.id) {
        const sp = pageMap.get(r.pageId);
        if (!upMap.has(r.pageId)) {
          upMap.set(r.pageId, {
            pageId: r.pageId,
            code: sp?.code || '页面',
            title: sp?.title || '来源页',
            trigger: r.triggerLabel,
          });
        }
      }
    }

    if (upMap.size === 0) {
      for (const u of lineage.upstream) {
        if (u.sourcePageId && !upMap.has(u.sourcePageId)) {
          upMap.set(u.sourcePageId, {
            pageId: u.sourcePageId,
            code: u.sourceCode || '页面',
            title: u.sourceTitle || '来源页',
            trigger: u.triggerLabel,
          });
        }
      }
    }
    if (downMap.size === 0) {
      for (const d of lineage.downstream) {
        if (d.targetPageId && !d.broken && !downMap.has(d.targetPageId)) {
          downMap.set(d.targetPageId, {
            pageId: d.targetPageId,
            code: d.targetCode || '页面',
            title: d.targetTitle || '目标页',
            trigger: d.triggerLabel,
          });
        }
      }
    }

    return {
      quickUpstream: [...upMap.values()],
      quickDownstream: [...downMap.values()],
      hasReturnToSource: hasRet,
    };
  }, [flowRules, page.id, pageMap, lineage.upstream, lineage.downstream]);

  const showTopFlowStrip = mobileRailsVisible && (quickUpstream.length > 0 || quickDownstream.length > 0);

  return (
    <div className="box-border flex min-h-full w-full flex-col px-5 py-4">
      {/* A+B Hybrid Compact Flow Strip: Hover any pill to preview, click to jump */}
      {showTopFlowStrip && (
        <div className="mx-auto mb-4 flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 shadow-2xs">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] font-bold text-slate-400">从哪来</span>
            {quickUpstream.length > 0 ? (
              quickUpstream.slice(0, 4).map(u => (
                <PageHoverPreviewTrigger
                  key={u.pageId}
                  projectId={projectId}
                  target={{ pageId: u.pageId, code: u.code, title: u.title, triggerLabel: u.trigger }}
                  onSelectPage={onSelectPage}
                  className="inline-flex items-center gap-1 rounded-md border border-review-200/80 bg-review-50/70 px-2 py-0.5 text-[11px] font-semibold text-review-700 transition hover:bg-review-100 cursor-pointer"
                >
                  <span className="font-mono">{u.code}</span>
                  <span className="max-w-[96px] truncate">{u.title}</span>
                </PageHoverPreviewTrigger>
              ))
            ) : (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-400">外部/入口页</span>
            )}
            {quickUpstream.length > 4 && (
              <span className="text-[11px] text-slate-400">+{quickUpstream.length - 4}</span>
            )}

            <ArrowRight className="mx-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" />
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-0.5 text-[11px] font-bold text-white">
              <span className="font-mono">{displayCode || page.code}</span>
              <span className="max-w-[120px] truncate">{page.title}</span>
            </span>
            <ArrowRight className="mx-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" />

            <span className="text-[11px] font-bold text-slate-400">去哪</span>
            {quickDownstream.length > 0 ? (
              quickDownstream.slice(0, 4).map(d => (
                <PageHoverPreviewTrigger
                  key={d.pageId}
                  projectId={projectId}
                  target={{ pageId: d.pageId, code: d.code, title: d.title, triggerLabel: d.trigger }}
                  onSelectPage={onSelectPage}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50/70 px-2 py-0.5 text-[11px] font-semibold text-sky-800 transition hover:bg-sky-100 cursor-pointer"
                >
                  <span className="font-mono">{d.code}</span>
                  <span className="max-w-[96px] truncate">{d.title}</span>
                  <ArrowUpRight className="h-2.5 w-2.5" />
                </PageHoverPreviewTrigger>
              ))
            ) : hasReturnToSource ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                <CornerUpLeft className="h-3 w-3" />
                返回来源页
              </span>
            ) : (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-400">本页闭环</span>
            )}
            {quickDownstream.length > 4 && (
              <span className="text-[11px] text-slate-400">+{quickDownstream.length - 4}</span>
            )}
          </div>

          {quickUpstream.length > 0 && (
            // v2.13: the rail itself only fits at 2xl; don't offer a button that does nothing below that.
            <div className="hidden shrink-0 items-center gap-1.5 2xl:flex">
              <button
                type="button"
                onClick={() => setUpstreamRailOpen(v => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  upstreamRailOpen
                    ? 'border-review-300 bg-review-50 text-review-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {upstreamRailOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
                <span>{upstreamRailOpen ? '收起上游轨' : `上游缩略轨 (${quickUpstream.length})`}</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col items-center gap-6 xl:flex-row xl:items-start xl:justify-center">
        {/* Optional Collapsible Left Upstream Rail (Scheme B on demand) */}
        {mobileRailsVisible && upstreamRailOpen && quickUpstream.length > 0 && (
          <aside className="hidden 2xl:flex w-[206px] shrink-0 flex-col gap-2 rounded-2xl border border-slate-200/90 bg-white p-2.5 shadow-2xs max-h-[calc(100vh-196px)] overflow-y-auto">
            <div className="flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-slate-700">
                <Columns2 className="h-3.5 w-3.5 text-review-600" />
                上游来源页
              </span>
              <span className="rounded-full bg-slate-100 px-1.5 py-0.2 font-mono text-[10px] text-slate-500">
                {quickUpstream.length}
              </span>
            </div>
            <div className="space-y-2">
              {quickUpstream.map(u => (
                <PageHoverPreviewTrigger
                  key={u.pageId}
                  projectId={projectId}
                  target={{ pageId: u.pageId, code: u.code, title: u.title, triggerLabel: u.trigger }}
                  onSelectPage={onSelectPage}
                  className="group block w-full overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50 text-left transition hover:border-review-400 hover:shadow-sm cursor-pointer"
                >
                  <div className="relative h-[132px] w-full overflow-hidden bg-white">
                    <IsolatedPrototypeFrame
                      tabIndex={-1}
                      title={`rail-${u.pageId}`}
                      src={`/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(u.pageId)}/render?viewport=mobile${
                        typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/') ? '&source=draft' : ''
                      }`}
                      style={{ width: 390, height: 844, transform: 'scale(0.47)', transformOrigin: 'top left' }}
                      className="pointer-events-none border-0 bg-white"
                    />
                  </div>
                  <div className="border-t border-slate-100 bg-white px-2 py-1.5">
                    <div className="font-mono text-[10px] font-bold text-review-700">{u.code}</div>
                    <div className="truncate text-[11.5px] font-semibold text-slate-800">{u.title}</div>
                    {u.trigger && <div className="truncate text-[10px] text-slate-400">{u.trigger}</div>}
                  </div>
                </PageHoverPreviewTrigger>
              ))}
            </div>
          </aside>
        )}

        {/* Center Column: State/Modal Switcher + Phone Outer Bezel OR Frameless Inner-Shell Stage */}
        {(() => {
          const z = mobileZoomMode === 'fit' ? mobileFitZoom : 1;
          const outerW = Math.round(rawOuterW * z);
          const outerH = Math.round(rawOuterH * z);
          const isMultiPhoneFlow = skipOuterPhoneBezel && innerPhoneShellCount > 1;
          const radiusClass =
            frameMode === 'none'
              ? 'rounded-2xl border border-[#dfe5e9]'
              : frameMode === 'tablet'
                ? 'rounded-[24px] border-[6px] border-[#242832]'
                : 'rounded-[40px] border-[8px] border-[#242832]';
          return (
            <div
              className={`flex flex-col items-center gap-3 max-w-full ${
                isMultiPhoneFlow ? 'min-w-0 flex-1' : 'shrink-0'
              }`}
            >
              {skipOuterPhoneBezel ? (
                <div
                  className={
                    isMultiPhoneFlow
                      ? 'relative h-[calc(100vh-146px)] min-h-[760px] w-full overflow-hidden rounded-2xl border border-[#dfe5e9] bg-white shadow-xs'
                      : 'relative h-[866px] w-[420px] max-w-full overflow-hidden rounded-2xl border border-[#dfe5e9] bg-white shadow-xs'
                  }
                >
                  <FrameContent m={m} />
                </div>
              ) : (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{ width: outerW, height: outerH }}
                >
                  <div
                    className={`box-border overflow-hidden bg-white shadow-[0_12px_28px_rgba(32,36,44,0.1)] ${radiusClass}`}
                    style={{
                      width: rawOuterW,
                      height: rawOuterH,
                      minHeight: rawOuterH,
                      transform: `scale(${z})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    <FrameContent m={m} />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Right Side Panel: Wide Structured Spec Panel (Diff + Flow Branch Tree + Notifications) */}
        {mobileRailsVisible && (
          <MobilePageSpecPanel
            projectId={projectId}
            pageId={page.id}
            page={page}
            endpointId={endpoint?.id}
            currentRequirementId={viewMode === 'pages' ? null : requirement?.id}
            currentRequirementCode={viewMode === 'pages' ? null : requirement?.code}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            onFlowRulesChanged={onFlowRulesChanged}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
            flowScopeMode={flowScopeMode}
            onChangeFlowScopeMode={setFlowScopeMode}
            contextRefPageIds={contextRefPageIds}
            upstream={lineage.upstream}
            downstream={lineage.downstream}
            specMd={page.specMd}
            onOpenSpecialSpecs={onOpenSpecialSpecs}
            canEditSpec={canEditSpec}
            onSpecSaved={onSpecSaved}
            onChangeItemsSaved={onChangeItemsSaved}
            onSelectPage={onSelectPage}
          />
        )}
      </div>
    </div>
  );
}
