import { useEffect, useRef, type RefObject } from 'react';

/**
 * Closes a popover or menu while `open`: a mouse press outside `ref` or the Escape key calls
 * `onDismiss`. The latest `onDismiss` is used, so callers may pass an inline arrow.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, onDismiss: () => void, open: boolean): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  useEffect(() => {
    if (!open) return;
    const onPress = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onDismissRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onDismissRef.current();
    };
    document.addEventListener('mousedown', onPress);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPress);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref]);
}
