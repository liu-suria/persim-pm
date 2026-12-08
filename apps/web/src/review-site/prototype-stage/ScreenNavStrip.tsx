import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function ScreenNavStrip({ m }: { m: PrototypeStageModel }) {
  const {
    allMenuOpen,
    setAllMenuOpen,
    navStripRef,
    navRootRef,
    navItems,
    activeNavIdx,
    handleSelectNavItem,
  } = m;
  return (
    <>
      {/* Sub-Page / Multi-State ScreenNav Strip */}
      {navItems.length > 1 && (
        <nav
          ref={navRootRef}
          aria-label="页面子视图导航"
          className="relative flex h-[28px] max-w-[min(460px,100%)] min-w-0 shrink items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-1.5 py-0.5"
        >
          <span className="shrink-0 pl-1 text-[11px] font-medium text-[#78716c]">
            子视图
          </span>
          <button
            type="button"
            aria-label="上一子视图"
            disabled={activeNavIdx <= 0}
            onClick={() => {
              const prev = navItems[activeNavIdx - 1];
              if (prev) handleSelectNavItem(prev);
            }}
            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded border border-transparent text-[#57534e] transition hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <div
            ref={navStripRef}
            className="flex max-w-[420px] min-w-0 items-center gap-0.5 overflow-x-auto scroll-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {navItems.map((item, idx) => {
              const active = idx === activeNavIdx;
              return (
                <button
                  key={item.key}
                  type="button"
                  data-active={active ? 'true' : undefined}
                  onClick={() => handleSelectNavItem(item)}
                  title={`${item.code} · ${item.label}`}
                  className={`max-w-[160px] shrink-0 truncate rounded px-2 py-0.5 text-xs transition cursor-pointer ${
                    active
                      ? 'bg-[#efede8] font-semibold text-[#1c1917]'
                      : 'font-medium text-[#57534e] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="下一子视图"
            disabled={activeNavIdx >= navItems.length - 1}
            onClick={() => {
              const next = navItems[activeNavIdx + 1];
              if (next) handleSelectNavItem(next);
            }}
            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded border border-transparent text-[#57534e] transition hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <span className="shrink-0 px-1 font-mono text-[11px] font-medium tabular-nums text-[#78716c]">
            {activeNavIdx + 1}/{navItems.length}
          </span>

          {navItems.length > 3 && (
            <button
              type="button"
              aria-expanded={allMenuOpen}
              onClick={() => setAllMenuOpen(v => !v)}
              className="h-[22px] shrink-0 rounded border border-transparent px-1.5 text-xs font-medium text-[#57534e] transition hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
            >
              全部 ▾
            </button>
          )}

          {allMenuOpen && (
            <div
              aria-label="全部子视图"
              className="ui-pop origin-top-right absolute right-0 top-[calc(100%+4px)] z-50 flex max-h-[300px] min-w-[260px] max-w-[360px] flex-col overflow-y-auto rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(28,25,23,0.12)]"
            >
              {navItems.map((item, idx) => {
                const active = idx === activeNavIdx;
                return (
                  <button
                    key={`menu-${item.key}`}
                    type="button"
                    onClick={() => handleSelectNavItem(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                      active
                        ? 'bg-[#efede8] font-semibold text-[#1c1917]'
                        : 'font-medium text-[#44403c] hover:bg-[#f5f4f0]'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="shrink-0 rounded bg-[#f5f4f0] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#57534e]">
                      {item.code}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>
      )}
    </>
  );
}
