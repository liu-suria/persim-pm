import type { RequirementFlowView } from '@persim/shared';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, CornerUpLeft } from 'lucide-react';
import type { FlowUpstreamLink } from './flow-links';

export type StoryboardZoom = 'lg' | 'md' | 'sm';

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
        className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-line-control bg-white px-2.5 text-xs font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
        title={`返回上游「${link.sourceFlow.projectFlowCode ? `${link.sourceFlow.projectFlowCode} ` : ''}${link.sourceFlow.title}」第 ${link.sourceStepIndex + 1} 步 · ${link.sourcePageTitle} (${link.sourcePageCode})`}
      >
        <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        <span>{link.sourceFlow.projectFlowCode || '返回上游'}</span>
        <span className="font-mono text-[10.5px] text-ink-muted">#{link.sourceStepIndex + 1}</span>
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
            ? 'border-line-strong bg-canvas text-ink'
            : 'border-line-control bg-white text-ink-body hover:border-line-strong hover:bg-canvas hover:text-ink'
        }`}
      >
        <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        <span>上游入口</span>
        <span className="rounded bg-subtle px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-ink-secondary">
          {upstreamLinks.length}
        </span>
        <ChevronDown className={`h-3 w-3 text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && menuPos && (
        <div
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 280 }}
          className="ui-pop origin-top-left z-50 rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(28,25,23,0.12)]"
        >
          <div className="px-2.5 py-1 text-[10.5px] font-semibold text-ink-muted">
            返回上游流程 ({upstreamLinks.length})
          </div>
          <div className="max-h-[300px] space-y-0.5 overflow-y-auto overscroll-contain">
            {upstreamLinks.map(link => (
              <button
                key={link.sourceFlow.id}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onJumpToFlow(link.sourceFlow, link.sourcePageId);
                }}
                className="flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-canvas cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-ink">
                      {link.sourceFlow.projectFlowCode || link.sourceFlow.requirementCode}
                    </span>
                    <span className="rounded bg-subtle px-1 py-0.2 font-mono text-[10px] font-semibold text-ink-secondary">
                      #{link.sourceStepIndex + 1}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] font-medium text-ink-body">
                    {link.sourceFlow.projectFlowTitle || link.sourceFlow.title}
                  </div>
                  <div className="truncate text-[10.5px] text-ink-muted">
                    {link.sourcePageTitle} ({link.sourcePageCode})
                  </div>
                </div>
                <CornerUpLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
