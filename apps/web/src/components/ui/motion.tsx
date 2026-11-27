import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

/**
 * Shared motion building blocks (pair with the tokens in index.css).
 *
 * <Collapse open> — expand / collapse without measuring heights: a 0fr -> 1fr grid row plus a fade.
 *   Content stays mounted (so it can animate out and keeps its state); it is `inert` while closed.
 *   Pass `lazy` to mount children only after the first open (large lists).
 *
 * useSlidingIndicator(containerRef, activeKey) — one underline that glides between tabs using
 *   compositor-only `transform: translateX(...) scaleX(...)` (zero layout-thrash width transitions).
 */

export function Collapse({
  open,
  children,
  className = '',
  lazy = false,
  id,
}: {
  open: boolean;
  children: ReactNode | (() => ReactNode);
  className?: string;
  lazy?: boolean;
  id?: string;
}) {
  const [everOpened, setEverOpened] = useState(open);
  if (open && !everOpened) setEverOpened(true);
  return (
    <div id={id} className={`ui-collapse ${className}`} data-open={open ? 'true' : 'false'} inert={!open} aria-hidden={!open}>
      <div className="ui-collapse-inner">
        {!lazy || everOpened ? (typeof children === 'function' ? children() : children) : null}
      </div>
    </div>
  );
}

export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeKey: string | null | undefined,
  mode: 'scale' | 'width' = 'scale'
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });
  const placedRef = useRef(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const place = () => {
      const el = activeKey
        ? Array.from(container.querySelectorAll<HTMLElement>('[data-tab-key]')).find(t => t.dataset.tabKey === activeKey) ?? null
        : null;
      if (!el) {
        setStyle((s) => ({ ...s, opacity: 0 }));
        return;
      }
      const animate = placedRef.current;
      placedRef.current = true;
      if (mode === 'width') {
        setStyle({
          opacity: 1,
          width: el.offsetWidth,
          transform: `translateX(${el.offsetLeft}px)`,
          transition: animate
            ? 'transform var(--dur-base) var(--ease-spring), width var(--dur-base) var(--ease-spring)'
            : 'none',
        });
      } else {
        setStyle({
          opacity: 1,
          width: 1,
          transformOrigin: 'left center',
          transform: `translateX(${el.offsetLeft}px) scaleX(${Math.max(1, el.offsetWidth)})`,
          transition: animate
            ? 'transform var(--dur-base) var(--ease-spring), opacity var(--dur-fast) var(--ease-standard)'
            : 'none',
        });
      }
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    ro?.observe(container);
    Array.from(container.querySelectorAll<HTMLElement>('[data-tab-key]')).forEach((el) => ro?.observe(el));
    return () => ro?.disconnect();
  }, [containerRef, activeKey, mode]);

  return style;
}
