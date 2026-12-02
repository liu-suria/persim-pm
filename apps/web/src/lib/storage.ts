import { useCallback, useState } from 'react';

/**
 * Browser storage for conveniences only: a remembered choice or a one-shot hint between pages.
 * Storage can be blocked (private windows, policies, full quota), so every access here is guarded
 * and the page works the same without it.
 */

export function readStored(key: string, area: 'local' | 'session' = 'local'): string | null {
  try {
    return (area === 'local' ? window.localStorage : window.sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string | null, area: 'local' | 'session' = 'local'): void {
  try {
    const store = area === 'local' ? window.localStorage : window.sessionStorage;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    // Remembering is a convenience; the current page state still changes.
  }
}

/** A choice among `choices` remembered across visits; anything else stored reads as `fallback`. */
export function useStoredChoice<T extends string>(key: string, choices: readonly T[], fallback: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const saved = readStored(key);
    return (choices as readonly string[]).includes(saved ?? '') ? (saved as T) : fallback;
  });
  const choose = useCallback((next: T) => {
    setValue(next);
    writeStored(key, next);
  }, [key]);
  return [value, choose];
}

/** Leaves a value for the next page that calls `takeHint` with the same key (this tab only). */
export function passHint(key: string, value: string): void {
  writeStored(key, value, 'session');
}

/** Reads and clears a hint left by `passHint`; '' when there is none. */
export function takeHint(key: string): string {
  const value = readStored(key, 'session') ?? '';
  writeStored(key, null, 'session');
  return value;
}
