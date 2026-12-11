import type { KeyboardEvent, MouseEvent } from 'react';
import { Maximize2 } from 'lucide-react';
import type { EndpointKind, FlowNodeRole } from '@persim/shared';
import type { PendingPin, ReviewAnnotation } from '../types';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import { FlowNodeCopyLabels } from './FlowNodeCopyLabels';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import type { FlowchartNodeLayout } from './flow-dag-layout';
import type { ResolvedFlowJump } from './flow-links';
import type { resolveStoryboardFrameMetrics } from './stage-viewport';
import { resolveEntryHighlight } from './flow-entry-highlight';
import { pinPercentInRect, portalTargetKeywords } from './flow-canvas-cards';

type EntryRect = { top: string; left: string; width: string; height: string };

const ROLE_ACCENT_COLOR: Record<FlowNodeRole, string> = {
  new: '#16a34a',
  modified: '#f59e0b',
  reused: '#94a3b8',
};

/** A page node on the flow canvas: title bar, live phone screen, entry spotlight, pins and terminal marker. */
export function FlowCanvasPageCard({
  item,
  isSelected,
  isHighlighted,
  isDragging,
  cardJumps,
  frameMetrics,
  assetMapMode,
  previewNewerScreens,
  pinMode,
  annotations,
  measuredEntryRect,
  endpointKind,
  buildRenderUrl,
  onCapturePin,
  onOpenAnnotations,
  onOpenSingle,
  onEntryRect,
  onPortalAnchorYs,
  onMouseDown,
  onClick,
  onDoubleClick,
}: {
  item: FlowchartNodeLayout;
  isSelected: boolean;
  isHighlighted: boolean;
  isDragging: boolean;
  cardJumps: ResolvedFlowJump[];
  frameMetrics: ReturnType<typeof resolveStoryboardFrameMetrics>;
  assetMapMode: boolean;
  previewNewerScreens: boolean;
  pinMode: boolean;
  annotations: ReviewAnnotation[];
  measuredEntryRect: EntryRect | undefined;
  endpointKind?: EndpointKind;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  onOpenSingle: (pageId: string) => void;
  onEntryRect: (nodeId: string, rect: EntryRect) => void;
  onPortalAnchorYs: (anchors: Record<string, number>) => void;
  onMouseDown: (e: MouseEvent<HTMLDivElement>) => void;
  onClick: (e: MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: (e: MouseEvent<HTMLDivElement>) => void;
}) {
  const { node } = item;
  const page = node.page;
  const pageId = node.pageId;
  if (!page || !pageId) return null;
  const role = node.nodeRole;
  const roleMeta = CHANGE_ROLE_META[role];

  const isPreviewingNewer = previewNewerScreens && Boolean(node.latestVersion);
  const displayPageId = isPreviewingNewer && node.latestVersion ? node.latestVersion.pageId : pageId;
  const displayCode = isPreviewingNewer && node.latestVersion ? node.latestVersion.code : page.code;
  // A step bound to a view previews that screen of the bound version; a newer version may no longer have the
  // view (the renderer refuses an unknown key), so it opens on its default view.
  const entry = isPreviewingNewer ? undefined : node.viewKey || undefined;
  const displaySrc = buildRenderUrl(displayPageId, entry);
  const pagePins = annotations.filter(
    a =>
      a.pageId === displayPageId &&
      a.status !== 'dismissed' &&
      a.xPct != null &&
      a.yPct != null &&
      (a.xPct > 0 || a.yPct > 0)
  );
  const handlePhonePinClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!pinMode || !onCapturePin) return;
    e.preventDefault();
    e.stopPropagation();
    const pct = pinPercentInRect(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    if (!pct) return;
    onCapturePin({
      ...pct,
      pageId: displayPageId,
      entryFile: entry,
    });
  };
  const handlePhonePinKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!pinMode || !onCapturePin) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    onCapturePin({
      xPct: 50,
      yPct: 50,
      pageId: displayPageId,
      entryFile: entry,
    });
  };

  const hasProminentRoleFrame = !assetMapMode && (isPreviewingNewer || role === 'new' || role === 'modified');
  const roleShellBezel = hasProminentRoleFrame
    ? 'border-[1.5px] border-[#1c1917]/75'
    : 'border-[2px] border-[#20242c]/85';

  const roleShellHalo = assetMapMode
    ? 'shadow-[0_6px_20px_rgba(28,25,23,0.10)] hover:shadow-[0_10px_26px_rgba(28,25,23,0.15)]'
    : isPreviewingNewer
      ? 'ring-[3px] ring-sky-500 shadow-[0_0_0_6px_rgba(14,165,233,0.16),0_12px_28px_rgba(14,165,233,0.22)]'
      : role === 'new'
        ? 'ring-[3px] ring-emerald-500 shadow-[0_0_0_6px_rgba(16,185,129,0.16),0_12px_28px_rgba(16,185,129,0.22)]'
        : role === 'modified'
          ? 'ring-[3px] ring-amber-500 shadow-[0_0_0_6px_rgba(245,158,11,0.18),0_12px_28px_rgba(245,158,11,0.22)]'
          : 'shadow-[0_4px_14px_rgba(28,25,23,0.08)] opacity-[0.86] hover:opacity-100';

  const rolePillClass =
    role === 'new'
      ? 'bg-emerald-500 text-white shadow-2xs'
      : role === 'modified'
        ? 'bg-amber-500 text-white shadow-2xs'
        : 'bg-slate-200/80 text-slate-500';

  const entryHighlight = resolveEntryHighlight(node.nodeLabel);

  return (
    <div
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      className="group relative flex flex-col overflow-visible"
      style={{ width: item.width, height: item.height }}
    >
      {/* External Title Bar (outside the phone bezel so the phone keeps true iPhone proportions) */}
      <div className="mb-1.5 flex h-[32px] shrink-0 cursor-grab items-center justify-between gap-1.5 px-0.5 active:cursor-grabbing">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className="h-4 w-1 shrink-0 rounded-full"
            style={{
              backgroundColor: entryHighlight
                ? '#cc1f1f'
                : assetMapMode
                  ? '#94a3b8'
                  : ROLE_ACCENT_COLOR[role],
            }}
          />
          <FlowNodeCopyLabels code={displayCode} title={page.title} />
          {!assetMapMode && (
            <span
              className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold leading-tight shadow-2xs ${rolePillClass}`}
            >
              {role === 'new' ? '+ 新增' : roleMeta.shortLabel}
            </span>
          )}
          {entryHighlight && (
            <span className="shrink-0 rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-rose-700 ring-1 ring-rose-300/80">
              入口
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              onOpenSingle(displayPageId);
            }}
            title="双击或点击进入全屏单屏精审"
            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Phone Bezel: thin hairline divider on new/modified nodes so semantic ring stands out cleanly */}
      <div className="relative flex flex-1 items-center justify-center">
        <div
          className={`relative overflow-hidden rounded-[26px] ${roleShellBezel} bg-white transition ${
            isHighlighted
              ? 'ring-[3px] ring-violet-500 shadow-[0_0_0_6px_rgba(139,92,246,0.22),0_12px_28px_rgba(139,92,246,0.25)]'
              : roleShellHalo
          } ${isSelected ? 'opacity-100' : ''} ${pinMode ? 'ring-2 ring-amber-400/80' : ''}`}
          style={{ width: frameMetrics.canvasFrameW, height: frameMetrics.canvasFrameH }}
        >
          <LazyStoryboardFrame
            src={displaySrc}
            title={`${displayCode} ${page.title}`}
            scale={frameMetrics.canvasScale}
            nativeWidth={frameMetrics.nativeW}
            nativeHeight={frameMetrics.nativeH}
            canLoad
            interactive={!pinMode && !isDragging}
            endpointKind={endpointKind}
            entryKeywords={entryHighlight?.keywords}
            onEntryRect={
              entryHighlight
                ? rect => {
                    if (rect) onEntryRect(node.id, rect);
                  }
                : undefined
            }
            portalTargets={
              cardJumps.length > 0
                ? cardJumps.map(j => ({ key: `portal:${node.id}:${j.id}`, keywords: portalTargetKeywords(j.triggerLabel) }))
                : undefined
            }
            onPortalAnchorYs={cardJumps.length > 0 ? onPortalAnchorYs : undefined}
          />
          {entryHighlight && (() => {
            const rect = measuredEntryRect ?? entryHighlight.style;
            const alignRight = parseFloat(rect.left) > 45;
            return (
              <div
                className="pointer-events-none absolute z-10 rounded-lg border-2 border-dashed border-rose-500 bg-transparent transition-all duration-150"
                style={{
                  ...rect,
                  boxShadow: '0 0 0 9999px rgba(28, 25, 23, 0.44)',
                }}
              >
                <span
                  className={`absolute -top-5 ${
                    alignRight ? 'right-0' : 'left-0'
                  } inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-600 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm`}
                >
                  <span>入口</span>
                  <span className="opacity-75">·</span>
                  <span>{entryHighlight.caption}</span>
                </span>
              </div>
            );
          })()}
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
              className={`absolute z-20 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white text-[8.5px] font-bold text-white shadow ${
                pin.status === 'resolved' ? 'bg-emerald-500' : 'bg-rose-500'
              }`}
            >
              {pIdx + 1}
            </button>
          ))}
          {pinMode && (
            <div
              role="button"
              tabIndex={0}
              aria-label={`在 ${displayCode} ${page.title} 上打点评论`}
              onClick={handlePhonePinClick}
              onKeyDown={handlePhonePinKeyDown}
              title={`点击在 ${displayCode} ${page.title} 上打点`}
              className="absolute inset-0 z-30 cursor-crosshair bg-amber-400/[0.06] transition hover:bg-amber-400/[0.15]"
            />
          )}
        </div>
      </div>

      {/* Terminal Divider Badge */}
      {item.isTerminal && cardJumps.length === 0 && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap text-[9.5px] font-semibold text-slate-400">
          <span className="h-px w-4 bg-slate-300" />
          <span>流程闭环终点</span>
          <span className="h-px w-4 bg-slate-300" />
        </div>
      )}
    </div>
  );
}
