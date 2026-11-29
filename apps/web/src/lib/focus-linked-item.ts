import { useCallback } from 'react';

/** Mounted only on the row supplied by the authorized list for this view. */
export function useLinkedItemFocus() {
  return useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const frame = requestAnimationFrame(() => {
      if (!node.isConnected) return;
      node.focus({ preventScroll: true });
      node.scrollIntoView({block:'center', behavior:'instant'});
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        node.animate([{boxShadow:'inset 0 0 0 2px currentColor'}, {boxShadow:'inset 0 0 0 2px transparent'}], {duration:1800});
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);
}
