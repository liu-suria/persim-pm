import { useCallback, useEffect, useRef, useState, useMemo, type RefObject, type PointerEvent } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { IsolatedPrototypeFrame } from './IsolatedPrototypeFrame';

type Version = { label: string; content: string };

export function PrototypeCompareSlider({
  baseline,
  target,
  savedPosition,
}: {
  baseline: Version;
  target: Version;
  savedPosition: RefObject<number>;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null),
    frame = useRef<number | null>(null),
    lastX = useRef(0);
  const [splitPct, setSplitPct] = useState(savedPosition.current);
  function setPosition(value: number) {
    const next = Math.max(0, Math.min(100, Math.round(value)));
    savedPosition.current = next;
    setSplitPct(next);
  }
  function update(clientX: number) {
    const bounds = stage.current?.getBoundingClientRect();
    if (bounds && bounds.width > 0) setPosition((100 * (clientX - bounds.left)) / bounds.width);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerId !== pointer.current) return;
    lastX.current = e.clientX;
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        update(lastX.current);
      });
  }
  const stop = useCallback(() => {
    pointer.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  const targetFrame = useMemo(
    () => (
      <IsolatedPrototypeFrame
        title="Target Version"
        srcDoc={target.content}
        className="absolute inset-0 w-full h-full border-0 bg-white pointer-events-none"
      />
    ),
    [target.content],
  );
  const baselineFrame = useMemo(
    () => (
      <IsolatedPrototypeFrame
        title="Baseline Version"
        srcDoc={baseline.content}
        className="w-full h-full border-0 bg-white"
      />
    ),
    [baseline.content],
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[11px] font-semibold">
            左侧：{baseline.label}
          </span>
          <span className="text-stone-400">vs</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-[11px] font-semibold">
            右侧：{target.label}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-stone-500 font-mono">滑块位置：{splitPct}%</span>
          <input
            type="range"
            min={0}
            max={100}
            value={splitPct}
            onChange={(e) => setPosition(Number(e.target.value))}
            className="w-32 accent-brand"
            aria-label="对比滑块百分比"
          />
        </div>
      </div>

      <div
        ref={stage}
        style={{ containerType: 'inline-size' }}
        className="relative w-full h-[540px] rounded-2xl border border-stone-300 bg-white overflow-hidden shadow-sm select-none"
      >
        {targetFrame}

        <div
          className="absolute inset-0 overflow-hidden pointer-events-none"
          style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
        >
          {baselineFrame}
        </div>

        <div className="absolute top-3 left-3 z-20 rounded-full bg-stone-900/80 text-white px-2.5 py-1 text-[11px] font-semibold backdrop-blur-xs pointer-events-none">
          {baseline.label}
        </div>
        <div className="absolute top-3 right-3 z-20 rounded-full bg-emerald-700/90 text-white px-2.5 py-1 text-[11px] font-semibold backdrop-blur-xs pointer-events-none">
          {target.label}
        </div>

        <div
          role="slider"
          aria-label="拖动对比分界线"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={splitPct}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0 || pointer.current !== null) return;
            e.currentTarget.focus({ preventScroll: true });
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            pointer.current = e.pointerId;
            move(e);
          }}
          onPointerMove={move}
          onPointerUp={(e) => {
            if (e.pointerId !== pointer.current) return;
            stop();
            update(e.clientX);
          }}
          onPointerCancel={(e) => {
            if (e.pointerId === pointer.current) stop();
          }}
          onLostPointerCapture={(e) => {
            if (e.pointerId === pointer.current) stop();
          }}
          onKeyDown={(e) => {
            const next = {
              ArrowLeft: splitPct - 1,
              ArrowRight: splitPct + 1,
              ArrowDown: splitPct - 1,
              ArrowUp: splitPct + 1,
              Home: 0,
              End: 100,
              PageDown: splitPct - 10,
              PageUp: splitPct + 10,
            }[e.key];
            if (next !== undefined) {
              e.preventDefault();
              setPosition(next);
            }
          }}
          style={{ transform: `translateX(calc(${splitPct}cqw - 50%))` }}
          className="absolute top-0 bottom-0 left-0 z-30 w-6 touch-none cursor-ew-resize flex items-center justify-center group"
        >
          <div className="w-0.5 h-full bg-brand shadow-[0_0_0_1px_rgba(255,255,255,0.8)]" />
          <div className="absolute w-8 h-8 rounded-full bg-brand-ink text-white shadow-lg border-2 border-white flex items-center justify-center group-hover:scale-110 transition">
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </div>
        </div>
      </div>
    </>
  );
}
