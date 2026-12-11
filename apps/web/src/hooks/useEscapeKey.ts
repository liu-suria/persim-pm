import { useEffect, useRef } from 'react';

type EscapeHandler = () => boolean | void;
interface EscapeEntry {
  invoke: () => boolean | void;
}

/**
 * LIFO stack so the most recently mounted/enabled Escape consumer (e.g. an inner modal or pinMode)
 * runs before outer Escape consumers (e.g. immersive mode).
 */
const escapeStack: EscapeEntry[] = [];
let listenerAttached = false;

function handleWindowEscape(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.key !== 'Escape') return;
  for (let i = escapeStack.length - 1; i >= 0; i -= 1) {
    const handled = escapeStack[i].invoke();
    if (handled === false) continue;
    e.preventDefault();
    e.stopPropagation();
    return;
  }
}

/**
 * v2.15 shared "Esc calls this" listener for views that manage their own Esc
 * (full-screen viewers and modals that are not closed by the global `.ui-overlay` behaviour).
 * Listens on `window` while `enabled` is true in LIFO order.
 * Returning `false` from `onEscape` declines the event so lower handlers (or default typing behavior) run.
 */
export function useEscapeKey(onEscape: EscapeHandler, enabled = true): void {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  useEffect(() => {
    if (!enabled) return;
    const entry: EscapeEntry = { invoke: () => onEscapeRef.current() };
    escapeStack.push(entry);
    if (!listenerAttached) {
      window.addEventListener('keydown', handleWindowEscape);
      listenerAttached = true;
    }
    return () => {
      const idx = escapeStack.indexOf(entry);
      if (idx >= 0) escapeStack.splice(idx, 1);
      if (escapeStack.length === 0 && listenerAttached) {
        window.removeEventListener('keydown', handleWindowEscape);
        listenerAttached = false;
      }
    };
  }, [enabled]);
}
