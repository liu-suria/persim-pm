import { useEffect, useRef } from 'react';

/**
 * v2.15 shared "Esc calls this" listener for views that manage their own Esc
 * (full-screen viewers and modals that are not closed by the global `.ui-overlay` behaviour).
 * Listens on `window` while `enabled` is true.
 * v2.17: the latest `onEscape` is read through a ref, so callers may pass an inline arrow
 * without the listener being re-attached (and without forcing callers into useCallback).
 */
export function useEscapeKey(onEscape: () => void, enabled = true): void {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onEscapeRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
