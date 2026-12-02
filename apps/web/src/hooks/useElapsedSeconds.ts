import { useEffect, useState } from 'react';

/**
 * Whole seconds since `running` became true (at least 1 while running), 0 otherwise. Measured from
 * the clock rather than counted per tick, so a throttled background tab still reads correctly.
 */
export function useElapsedSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) {
      setSeconds(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => setSeconds(Math.max(1, Math.floor((Date.now() - start) / 1000))), 500);
    return () => window.clearInterval(id);
  }, [running]);
  return seconds;
}
