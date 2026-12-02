import { useCallback, useEffect, useRef, useState } from 'react';

/** How long a "copied" or similar confirmation stays on screen. */
export const FLASH_MS = 1800;

/**
 * A value shown briefly, such as which item was just copied. `flash(v)` shows `v` and returns to
 * `empty` after FLASH_MS unless another value was flashed meanwhile; `set` changes it without a
 * timer. Pending timers are cleared on unmount.
 */
export function useFlash<T>(empty: T): [T, (value: T) => void, (value: T) => void] {
  const [value, setValue] = useState<T>(empty);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback((next: T) => {
    window.clearTimeout(timer.current);
    setValue(next);
    timer.current = window.setTimeout(() => setValue(empty), FLASH_MS);
    // `empty` is a primitive sentinel (false, null or ''), stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = useCallback((next: T) => {
    window.clearTimeout(timer.current);
    setValue(next);
  }, []);
  return [value, flash, set];
}
