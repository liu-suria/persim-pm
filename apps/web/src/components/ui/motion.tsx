import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

/**
 * v2.13.2 shared motion building blocks (pair with the tokens in index.css).
 *
 * <Collapse open> — expand / collapse without measuring heights: a 0fr → 1fr grid row plus a fade.
 *   Content stays mounted (so it can animate out and keeps its state); it is `inert` while closed.
 *   Pass `lazy` to mount children only after the first open (large lists). With `lazy`, children may be a
 *   function: it is only called once the panel has been opened, so closed panels don't even build elements.
 *
 * useSlidingIndicator(containerRef, activeKey) — one underline that glides between tabs instead of each
 *   tab drawing its own border. Mark tab elements with data-tab-key. The first placement is instant;
 *   later moves use the spring curve and follow resizes.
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
  activeKey: string | null | undefined
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });
  const placedRef = useRef(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const place = () => {
      // Match by dataset rather than a built selector (no CSS.escape dependency, any key characters).
      const el = activeKey
        ? Array.from(container.querySelectorAll<HTMLElement>('[data-tab-key]')).find(t => t.dataset.tabKey === activeKey) ?? null
        : null;
      if (!el) {
        setStyle((s) => ({ ...s, opacity: 0 }));
        return;
      }
      const animate = placedRef.current;
      placedRef.current = true;
      setStyle({
        opacity: 1,
        width: el.offsetWidth,
        transform: `translateX(${el.offsetLeft}px)`,
        transition: animate
          ? 'transform var(--dur-base) var(--ease-spring), width var(--dur-base) var(--ease-spring)'
          : 'none',
      });
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    ro?.observe(container);
    Array.from(container.querySelectorAll<HTMLElement>('[data-tab-key]')).forEach((el) => ro?.observe(el));
    return () => ro?.disconnect();
  }, [containerRef, activeKey]);

  return style;
}
