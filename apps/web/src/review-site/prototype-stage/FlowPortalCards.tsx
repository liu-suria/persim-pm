import type { FlowNodeView, RequirementFlowView } from '@persim/shared';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowRight, ChevronDown, CornerDownRight, CornerUpLeft, GitBranch } from 'lucide-react';
import type { FlowUpstreamLink, ResolvedFlowJump } from './flow-links';

export type StoryboardZoom = 'lg' | 'md' | 'sm';

export const STORYBOARD_ZOOM_PRESETS: Record<
  StoryboardZoom,
  { label: string; mainScale: number; branchScale: number }
> = {
  lg: { label: '大', mainScale: 0.68, branchScale: 0.6 },
  md: { label: '中', mainScale: 0.56, branchScale: 0.5 },
  sm: { label: '紧凑', mainScale: 0.46, branchScale: 0.42 },
};

export interface StepNavItem {
  id: string;
  code: string;
  title: string;
  nodeRole: 'new' | 'modified' | 'reused';
  hasBranches: boolean;
  hasJumps: boolean;
}

export function FlowUpstreamChips({
  upstreamLinks,
  onJumpToFlow,
}: {
  upstreamLinks: FlowUpstreamLink[];
  onJumpToFlow: (flow: RequirementFlowView, targetPageId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (hostRef.current && !hostRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onClose = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [open]);

  if (upstreamLinks.length === 0) return null;

  if (upstreamLinks.length === 1) {
    const link = upstreamLinks[0];
    return (
      <button
        type="button"
        onClick={() => onJumpToFlow(link.sourceFlow, link.sourcePageId)}
        className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
        title={`返回上游「${link.sourceFlow.projectFlowCode ? `${link.sourceFlow.projectFlowCode} ` : ''}${link.sourceFlow.title}」第 ${link.sourceStepIndex + 1} 步 · ${link.sourcePageTitle} (${link.sourcePageCode})`}
      >
        <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-[#78716c]" />
        <span>{link.sourceFlow.projectFlowCode || '返回上游'}</span>
        <span className="font-mono text-[10.5px] text-[#78716c]">#{link.sourceStepIndex + 1}</span>
      </button>
    );
  }

  const toggleMenu = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = hostRef.current?.getBoundingClientRect();
    if (rect) {
      const menuW = 280;
      const maxLeft = Math.max(12, window.innerWidth - menuW - 12);
      setMenuPos({ top: rect.bottom + 6, left: Math.min(maxLeft, rect.left) });
    }
    setOpen(true);
  };

  return (
    <div ref={hostRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggleMenu}
        aria-expanded={open}
        title={`查看全部 ${upstreamLinks.length} 个上游流程入口`}
        className={`inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer ${
          open
            ? 'border-[#d6d3cd] bg-[#f5f4f0] text-[#1c1917]'
            : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
        }`}
      >
        <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-[#78716c]" />
        <span>上游入口</span>
        <span className="rounded bg-[#f0eeea] px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-[#57534e]">
          {upstreamLinks.length}
        </span>
        <ChevronDown className={`h-3 w-3 text-[#a8a29e] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && menuPos && (
        <div
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 280 }}
          className="z-50 rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.12)]"
        >
          <div className="px-2.5 py-1 text-[10.5px] font-semibold text-[#78716c]">
            返回上游流程 ({upstreamLinks.length})
          </div>
          <div className="space-y-0.5">
            {upstreamLinks.map(link => (
              <button
                key={link.sourceFlow.id}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onJumpToFlow(link.sourceFlow, link.sourcePageId);
                }}
                className="flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#f5f4f0] cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-[#1c1917]">
                      {link.sourceFlow.projectFlowCode || link.sourceFlow.requirementCode}
                    </span>
                    <span className="rounded bg-[#f0eeea] px-1 py-0.2 font-mono text-[10px] font-semibold text-[#57534e]">
                      #{link.sourceStepIndex + 1}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] font-medium text-[#44403c]">
                    {link.sourceFlow.projectFlowTitle || link.sourceFlow.title}
                  </div>
                  <div className="truncate text-[10.5px] text-[#78716c]">
                    {link.sourcePageTitle} ({link.sourcePageCode})
                  </div>
                </div>
                <CornerUpLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#a8a29e]" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function FlowStepQuickJump({
  steps,
  showRoleColors = false,
  onJumpToStep,
}: {
  steps: StepNavItem[];
  showRoleColors?: boolean;
  onJumpToStep: (nodeId: string) => void;
}) {
  if (steps.length < 4) return null;
  const roleLabel = (role: StepNavItem['nodeRole']) =>
    role === 'new' ? '新增' : role === 'modified' ? '改版' : '复用';
  const stepTone = (role: StepNavItem['nodeRole']) => {
    if (!showRoleColors) {
      return 'bg-slate-100/90 text-slate-600 hover:bg-slate-900 hover:text-white';
    }
    if (role === 'new') {
      return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-600 hover:text-white hover:ring-emerald-600';
    }
    if (role === 'modified') {
      return 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-300 hover:bg-amber-500 hover:text-white hover:ring-amber-500';
    }
    return 'bg-slate-100/90 text-slate-500 ring-1 ring-inset ring-slate-200/80 hover:bg-slate-700 hover:text-white hover:ring-slate-700';
  };
  return (
    <div className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
      <span className="shrink-0 text-[10.5px] font-semibold text-slate-400">步骤</span>
      {steps.map((step, idx) => (
        <button
          key={step.id}
          type="button"
          title={`${idx + 1}. ${step.title} (${step.code})${showRoleColors ? ` · ${roleLabel(step.nodeRole)}` : ''}${step.hasBranches ? ' · 含分支' : ''}${step.hasJumps ? ' · 含流程跳转' : ''}`}
          onClick={() => onJumpToStep(step.id)}
          className={`relative inline-flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-[10.5px] font-bold transition cursor-pointer ${stepTone(step.nodeRole)}`}
        >
          {idx + 1}
          {(step.hasBranches || step.hasJumps) && (
            <span
              className={`absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ${
                step.hasJumps ? 'bg-violet-500' : 'bg-indigo-400'
              }`}
            />
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * Zero-extra-height inline action badges placed right beside the "单屏" button.
 * Keeps every phone frame strictly top-aligned while exposing branches & cross-flow exits above the fold.
 */
export function StepInlineActionBadges({
  branches,
  jumps,
  onScrollToBranches,
  onJumpToFlow,
}: {
  branches: FlowNodeView[];
  jumps: ResolvedFlowJump[];
  onScrollToBranches: () => void;
  onJumpToFlow: (flow: RequirementFlowView) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (hostRef.current && !hostRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onScrollOrResize = () => setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [menuOpen]);

  const toggleMenu = () => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = hostRef.current?.getBoundingClientRect();
    if (rect) {
      const menuW = 248;
      const preferredLeft = rect.right - menuW;
      const minLeft = Math.max(16, rect.left - 16);
      const maxLeft = Math.max(16, window.innerWidth - menuW - 16);
      // Prefer right-aligned with the badge; if that overflows the left side of the canvas/sidebar, align left with the badge.
      const left = preferredLeft < 280 ? Math.min(maxLeft, minLeft) : Math.min(maxLeft, preferredLeft);
      setMenuPos({ top: rect.bottom + 6, left });
    }
    setMenuOpen(true);
  };

  if (branches.length === 0 && jumps.length === 0) return null;

  const hasCross = jumps.some(j => j.crossEndpoint);

  return (
    <div ref={hostRef} className="relative flex shrink-0 items-center gap-1">
      {branches.length > 0 && (
        <button
          type="button"
          onClick={onScrollToBranches}
          className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200/80 transition hover:bg-indigo-100 cursor-pointer"
          title={`下方有 ${branches.length} 个分支页（${branches.map(b => b.triggerLabel || b.page?.title || b.nodeLabel || '分支').join(' / ')}），点击定位`}
        >
          <GitBranch className="h-2.5 w-2.5" />
          <span>{branches.length}</span>
          <ArrowDown className="h-2.5 w-2.5" />
        </button>
      )}

      {jumps.length === 1 ? (
        <button
          type="button"
          onClick={() => onJumpToFlow(jumps[0].targetFlow)}
          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 transition cursor-pointer ${
            jumps[0].crossEndpoint
              ? 'bg-teal-50 text-teal-800 ring-teal-200 hover:bg-teal-100'
              : 'bg-violet-50 text-violet-800 ring-violet-200 hover:bg-violet-100'
          }`}
          title={`${jumps[0].triggerLabel} → ${jumps[0].targetFlow.endpointName ? `[${jumps[0].targetFlow.endpointName}] ` : ''}${jumps[0].targetFlow.projectFlowCode} ${jumps[0].targetFlow.title}`}
        >
          {jumps[0].crossEndpoint ? (
            <ArrowLeftRight className="h-2.5 w-2.5" />
          ) : (
            <CornerDownRight className="h-2.5 w-2.5" />
          )}
          <span>{jumps[0].targetFlow.projectFlowCode || '跳流程'}</span>
        </button>
      ) : jumps.length > 1 ? (
        <>
          <button
            type="button"
            onClick={toggleMenu}
            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 transition cursor-pointer ${
              hasCross
                ? 'bg-teal-50 text-teal-800 ring-teal-200 hover:bg-teal-100'
                : 'bg-violet-50 text-violet-800 ring-violet-200 hover:bg-violet-100'
            }`}
            title="点击展开可跳转的关联流程"
          >
            <CornerDownRight className="h-2.5 w-2.5" />
            <span>{jumps.length} 流程</span>
          </button>

          {menuOpen && menuPos && (
            <div
              style={{ top: menuPos.top, left: menuPos.left }}
              className="fixed z-50 w-[248px] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              <div className="px-2 py-1 text-[10px] font-semibold text-slate-400">
                从本页跳转至其他流程
              </div>
              <div className="flex flex-col gap-1">
                {jumps.map(jump => (
                  <button
                    key={jump.id}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onJumpToFlow(jump.targetFlow);
                    }}
                    className={`group flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition cursor-pointer ${
                      jump.crossEndpoint
                        ? 'hover:bg-teal-50'
                        : 'hover:bg-violet-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span
                          className={`rounded px-1 py-0.2 font-mono text-[9.5px] font-bold ${
                            jump.crossEndpoint
                              ? 'bg-teal-600 text-white'
                              : 'bg-violet-600 text-white'
                          }`}
                        >
                          {jump.targetFlow.projectFlowCode || 'FLOW'}
                        </span>
                        {jump.crossEndpoint && jump.targetFlow.endpointName && (
                          <span className="text-[9.5px] font-semibold text-teal-700">
                            {jump.targetFlow.endpointName}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] font-bold text-slate-800">
                        {jump.targetFlow.title}
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {jump.triggerLabel} · {jump.targetFlow.nodes.length} 主步骤
                      </div>
                    </div>
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                        jump.crossEndpoint ? 'text-teal-600' : 'text-violet-600'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

/**
 * Right-side dashed branch connector + stacked flow portal cards beside the LAST step.
 * Vertically aligned to the phone frame so all outgoing flows are immediately visible above the fold.
 */
export function TrailingFlowBranchPortals({
  jumps,
  cardHeight,
  onJumpToFlow,
}: {
  jumps: ResolvedFlowJump[];
  cardHeight: number;
  onJumpToFlow: (flow: RequirementFlowView) => void;
}) {
  if (jumps.length === 0) return null;

  return (
    <div
      className="flex shrink-0 items-center"
      style={{ marginTop: 42, minHeight: cardHeight }}
    >
      {/* Horizontal dashed trunk from the last phone */}
      <div className="w-7 border-t-2 border-dashed border-violet-300" />

      {/* Vertical dashed spine + branch cards */}
      <div className="relative flex flex-col gap-3">
        {jumps.map((jump, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === jumps.length - 1;
          const isSingle = jumps.length === 1;
          const isCross = jump.crossEndpoint;
          const first = jump.targetFlow.nodes[0];

          return (
            <div key={jump.id} className="relative flex items-center">
              {/* Vertical dashed spine segment */}
              {!isSingle && (
                <div
                  className={`absolute left-0 border-l-2 border-dashed border-violet-300 ${
                    isFirst ? 'top-1/2 bottom-[-12px]' : isLast ? 'top-0 bottom-1/2' : 'top-0 bottom-[-12px]'
                  }`}
                />
              )}

              {/* Horizontal dashed arm + trigger label */}
              <div className="flex items-center">
                <div className="w-5 border-t-2 border-dashed border-violet-300" />
                {jump.triggerLabel && (
                  <span
                    className={`mx-1 max-w-[76px] truncate rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${
                      isCross
                        ? 'bg-teal-50 text-teal-700 ring-1 ring-teal-200'
                        : 'bg-violet-50 text-violet-700 ring-1 ring-violet-200'
                    }`}
                    title={jump.triggerLabel}
                  >
                    {jump.triggerLabel}
                  </span>
                )}
                <ArrowRight
                  className={`-ml-0.5 mr-1.5 h-3.5 w-3.5 shrink-0 ${
                    isCross ? 'text-teal-500' : 'text-violet-400'
                  }`}
                />
              </div>

              {/* Portal Card */}
              <button
                type="button"
                onClick={() => onJumpToFlow(jump.targetFlow)}
                className={`group flex w-[236px] shrink-0 flex-col gap-1.5 rounded-2xl border-2 border-dashed bg-white/95 px-3.5 py-3 text-left shadow-xs transition hover:shadow-md cursor-pointer ${
                  isCross
                    ? 'border-teal-300 hover:border-teal-500 hover:bg-teal-50/40'
                    : 'border-violet-300 hover:border-violet-500 hover:bg-violet-50/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white ${
                      isCross ? 'bg-teal-600' : 'bg-violet-600'
                    }`}
                  >
                    {isCross ? (
                      <ArrowLeftRight className="h-2.5 w-2.5" />
                    ) : (
                      <CornerDownRight className="h-2.5 w-2.5" />
                    )}
                    <span>
                      {isCross
                        ? `跨端 · ${jump.targetFlow.endpointName || '其他端'}`
                        : jump.targetFlow.projectFlowCode || '跳转流程'}
                    </span>
                  </span>
                  <span className="text-[10px] font-semibold text-slate-400">
                    {jump.targetFlow.nodes.length} 主步
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-bold text-slate-900">
                      {jump.targetFlow.title}
                    </div>
                    {first?.page && (
                      <div className="mt-0.5 truncate text-[10px] text-slate-500">
                        首屏：{first.page.code} {first.page.title}
                      </div>
                    )}
                  </div>
                  <ArrowRight
                    className={`h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                      isCross ? 'text-teal-600' : 'text-violet-600'
                    }`}
                  />
                </div>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
