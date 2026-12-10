import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

/**
 * Shared motion building blocks (pair with the tokens in index.css).
 *
 * <Collapse open> — expand / collapse without measuring heights: a 0fr -> 1fr grid row plus a fade.
 *   Content stays mounted (so it can animate out and keeps its state); it is `inert` while closed.
 *   Pass `lazy` to mount children only after the first open (large lists).
 *
 * useSlidingIndicator(containerRef, activeKey) — one underline or pill that glides between tabs using
 *   compositor-only `transform: translateX(...) scaleX(...)` (zero layout-thrash width transitions).
 *
 * useVerticalHighlight(containerRef, activeIndex) — one backdrop that glides vertically between list
 *   rows using compositor-only `transform: translateY(...) scaleY(...)` + `opacity` (zero layout thrash).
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
  pill = false
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });
  const basis = useRef(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[data-tab-key]'));
    const selected = tabs.find(tab => tab.dataset.tabKey === activeKey);
    let previous = '';
    const place = () => {
      const width = selected?.offsetWidth ?? 0;
      const left = selected?.offsetLeft ?? 0;
      const position = left + '/' + width;
      if (position === previous) return;
      previous = position;
      if (!width) {
        basis.current = 0;
        setStyle({ opacity: 0 });
        return;
      }
      const animate = basis.current !== 0;
      if (!animate) basis.current = width;
      const ratio = width / basis.current;
      setStyle({
        width: basis.current,
        opacity: 1,
        transformOrigin: 'left center',
        transform: `translateX(${left}px) scaleX(${ratio})`,
        // Compensate for the horizontal scale so wide choices retain the same corner radius.
        borderRadius: pill ? `calc(var(--radius-lg) / ${ratio}) / var(--radius-lg)` : undefined,
        transition: animate ? 'transform var(--spring-snap-duration) var(--spring-snap)' : 'none',
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(container);
    tabs.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, [containerRef, activeKey, pill]);

  return style;
}

export function useVerticalHighlight(
  containerRef: RefObject<HTMLElement | null>,
  activeIndex: number,
  itemSelector = '[data-highlight-item], [role="option"]',
  depKey?: string | number
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });
  const basis = useRef(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>(itemSelector));
    const selected = activeIndex >= 0 ? items[activeIndex] : undefined;
    let previous = '';
    const place = () => {
      const height = selected?.offsetHeight ?? 0;
      const top = selected?.offsetTop ?? 0;
      const position = top + '/' + height;
      if (position === previous) return;
      previous = position;
      if (!height) {
        basis.current = 0;
        setStyle({ opacity: 0 });
        return;
      }
      const animate = basis.current !== 0;
      if (!animate) basis.current = height;
      const ratio = height / basis.current;
      setStyle({
        height: basis.current,
        opacity: 1,
        transformOrigin: 'top center',
        transform: `translateY(${top}px) scaleY(${ratio})`,
        transition: animate
          ? 'transform var(--spring-snap-duration) var(--spring-snap), opacity var(--dur-instant) var(--ease-out)'
          : 'none',
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(container);
    if (selected) observer.observe(selected);
    return () => observer.disconnect();
  }, [containerRef, activeIndex, itemSelector, depKey]);

  return style;
}
