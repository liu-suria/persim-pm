import { useEffect, useRef, type MutableRefObject } from 'react';

/** True while the component is mounted; async work checks it before touching state. */
export function useMountedRef(): MutableRefObject<boolean> {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
