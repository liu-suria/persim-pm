import { IsolatedPrototypeFrame } from '../components/IsolatedPrototypeFrame';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Loader2 } from 'lucide-react';

export interface HoverPreviewTarget {
  pageId: string;
  code?: string;
  title?: string;
  note?: string;
  triggerLabel?: string;
}

interface PageHoverPreviewTriggerProps {
  projectId: string;
  target: HoverPreviewTarget;
  onSelectPage: (pageId: string) => void;
  className?: string;
  children: React.ReactNode;
}

function buildMiniPreviewSrc(projectId: string, pageId: string): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/render`;
  const params = new URLSearchParams();
  params.set('viewport', 'mobile');
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/')) {
    params.set('source', 'draft');
  }
  return `${base}?${params.toString()}`;
}

export const PageHoverPreviewTrigger: React.FC<PageHoverPreviewTriggerProps> = ({
  projectId,
  target,
  onSelectPage,
  className = '',
  children,
}) => {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const timerRef = useRef<number | null>(null);

  const computePos = useCallback((clientX: number, clientY: number) => {
    const pw = 252;
    const ph = 420;
    let left = clientX + 16;
    let top = clientY - 70;
    if (typeof window !== 'undefined') {
      if (left + pw > window.innerWidth - 12) left = Math.max(12, clientX - pw - 16);
      if (top + ph > window.innerHeight - 12) top = Math.max(12, window.innerHeight - ph - 12);
      if (top < 12) top = 12;
    }
    setPos({ left, top });
  }, []);

  const handleEnter = (e: React.MouseEvent) => {
    computePos(e.clientX, e.clientY);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setLoaded(false);
      setOpen(true);
    }, 400);
  };

  // v2.13: track the pointer only until the preview appears; once shown it stays put instead of
  // chasing the cursor across the toolbar.
  const handleMove = (e: React.MouseEvent) => {
    if (!open) computePos(e.clientX, e.clientY);
  };

  const handleLeave = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => setLoaded(true), 800);
    return () => window.clearTimeout(t);
  }, [open, target.pageId]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = () => {
    handleLeave();
    if (target.pageId) onSelectPage(target.pageId);
  };

  return (
    <>
      <button
        type="button"
        onMouseEnter={handleEnter}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        onClick={handleClick}
        className={className}
      >
        {children}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            style={{ left: pos.left, top: pos.top }}
            className="ui-pop pointer-events-none fixed z-[180] w-[248px] rounded-2xl border border-slate-200 bg-white p-2.5 shadow-[0_20px_48px_rgba(15,23,42,0.22)]"
          >
            <div className="mb-1.5 flex items-center gap-1.5">
              {target.code && (
                <span className="shrink-0 rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {target.code}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-bold text-slate-900">
                {target.title || '页面预览'}
              </span>
            </div>

            <div className="relative h-[306px] w-[226px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              {!loaded && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-50/90 text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              )}
              {/* v2.14.0: previews run prototype scripts, so they go through the isolated (opaque-origin) frame
                  like the main canvas — never allow-same-origin next to the workbench session. */}
              <IsolatedPrototypeFrame
                tabIndex={-1}
                title={`preview-${target.pageId}`}
                src={buildMiniPreviewSrc(projectId, target.pageId)}
                onLoad={() => setLoaded(true)}
                style={{
                  width: 390,
                  height: 844,
                  transform: 'scale(0.58)',
                  transformOrigin: 'top left',
                }}
                className="pointer-events-none border-0 bg-white"
              />
            </div>

            {(target.triggerLabel || target.note) && (
              <div className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                {target.triggerLabel ? `触发：${target.triggerLabel}` : target.note}
              </div>
            )}

            <div className="mt-1 flex items-center gap-1 text-[10.5px] font-semibold text-review-600">
              <ArrowUpRight className="h-3 w-3" />
              <span>点击跳转至该页面</span>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
