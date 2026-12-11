import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { useVerticalHighlight } from '../../components/ui/motion';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function ScreenNavStrip({ m }: { m: PrototypeStageModel }) {
  const {
    allMenuOpen,
    setAllMenuOpen,
    navRootRef,
    navItems,
    activeNavIdx,
    handleSelectNavItem,
  } = m;

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuListRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const syncMenuPos = () => {
    const rect = navRootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuW = 264;
    const maxLeft = Math.max(12, window.innerWidth - menuW - 12);
    setMenuPos({ top: rect.bottom + 6, left: Math.min(maxLeft, Math.max(12, rect.left)) });
  };

  useEffect(() => () => clearHoverTimer(), []);

  useEffect(() => {
    if (!allMenuOpen) {
      setHoveredIdx(null);
      return;
    }
    syncMenuPos();
    const onResize = () => syncMenuPos();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [allMenuOpen]);

  const highlightIdx = hoveredIdx ?? activeNavIdx;
  const highlightStyle = useVerticalHighlight(
    menuListRef,
    allMenuOpen ? highlightIdx : -1,
    '[data-subview-item]',
    `${allMenuOpen}:${navItems.length}`
  );

  if (navItems.length <= 1) return null;

  const currentItem = navItems[activeNavIdx] ?? navItems[0];

  const handleMouseEnter = () => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      syncMenuPos();
      setAllMenuOpen(true);
    }, 100);
  };

  const handleMouseLeave = () => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      setAllMenuOpen(false);
    }, 180);
  };

  return (
    <nav
      ref={navRootRef}
      aria-label="页面子视图导航"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative inline-flex h-[28px] shrink-0 items-center rounded-md border border-[#e2dfd8] bg-white p-0.5"
    >
      <button
        type="button"
        aria-label="上一子视图"
        disabled={activeNavIdx <= 0}
        onClick={() => {
          const prev = navItems[activeNavIdx - 1];
          if (prev) handleSelectNavItem(prev);
        }}
        className="ui-press flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded text-[#57534e] transition hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-30 cursor-pointer"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        aria-expanded={allMenuOpen}
        aria-haspopup="listbox"
        onClick={() => {
          clearHoverTimer();
          if (!allMenuOpen) syncMenuPos();
          setAllMenuOpen(v => !v);
        }}
        title={`当前子视图：${currentItem.label} (${currentItem.code}) · 悬停或点击切换全部 ${navItems.length} 个子视图`}
        className={`ui-press inline-flex h-[22px] w-[154px] shrink-0 items-center gap-1.5 rounded px-2 text-xs transition cursor-pointer ${
          allMenuOpen
            ? 'bg-[#f5f4f0] text-[#1c1917]'
            : 'text-[#44403c] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
        }`}
      >
        <Layers className="h-3 w-3 shrink-0 text-[#78716c]" />
        <span className="min-w-0 flex-1 truncate text-left font-medium text-[#1c1917]">
          {currentItem.label}
        </span>
        <span className="shrink-0 rounded bg-[#efede8] px-1 py-0.2 font-mono text-[10px] font-semibold tabular-nums text-[#57534e]">
          {activeNavIdx + 1}/{navItems.length}
        </span>
        <ChevronDown
          className={`ui-chevron-down h-3 w-3 shrink-0 text-[#a8a29e] ${
            allMenuOpen ? 'text-[#57534e]' : ''
          }`}
          data-open={allMenuOpen ? 'true' : 'false'}
        />
      </button>

      <button
        type="button"
        aria-label="下一子视图"
        disabled={activeNavIdx >= navItems.length - 1}
        onClick={() => {
          const next = navItems[activeNavIdx + 1];
          if (next) handleSelectNavItem(next);
        }}
        className="ui-press flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded text-[#57534e] transition hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-30 cursor-pointer"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>

      {allMenuOpen && menuPos && (
        <div
          role="listbox"
          aria-label="全部子视图"
          onMouseEnter={clearHoverTimer}
          onMouseLeave={handleMouseLeave}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 264 }}
          className="ui-pop origin-top-left z-50 rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(28,25,23,0.14)]"
        >
          <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold text-[#78716c]">
            <span>子视图切换</span>
            <span className="font-mono tabular-nums">{navItems.length} 屏</span>
          </div>
          <div
            ref={menuListRef}
            onMouseLeave={() => setHoveredIdx(null)}
            className="relative flex max-h-[300px] flex-col gap-0.5 overflow-y-auto overscroll-contain"
          >
            <div
              aria-hidden="true"
              style={highlightStyle}
              className="pointer-events-none absolute inset-x-0 top-0 rounded-lg bg-[#f5f4f0]"
            />
            {navItems.map((item, idx) => {
              const active = idx === activeNavIdx;
              return (
                <button
                  key={`menu-${item.key}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-subview-item
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() => {
                    handleSelectNavItem(item);
                    setAllMenuOpen(false);
                  }}
                  className={`relative z-10 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition cursor-pointer ${
                    active ? 'font-semibold text-[#1c1917]' : 'font-medium text-[#44403c]'
                  }`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center font-mono text-[10px] text-[#a8a29e]">
                      {active ? <Check className="ui-check h-3.5 w-3.5 text-[#1c1917]" /> : idx + 1}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="shrink-0 rounded bg-[#f5f4f0]/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#78716c]">
                    {item.code}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
}
