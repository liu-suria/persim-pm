import { useEffect, useRef, useState } from 'react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

export function MobilePreview({
  src,
  title,
  onFrameLoad,
}: {
  src: string;
  title: string;
  onFrameLoad?: (iframe: HTMLIFrameElement | null) => void;
}) {
  const [ready, setReady] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setReady(false);
    const timer = window.setTimeout(() => setReady(true), 900);
    return () => window.clearTimeout(timer);
  }, [src]);

  return (
    <div className="relative h-full w-full bg-white" aria-busy={!ready}>
      {/* v2.13: the loading veil stays mounted and fades away once the screen is ready (no hard cut). */}
      <div
        role="status"
        aria-hidden={ready}
        className={`pointer-events-none absolute inset-0 z-10 grid place-items-center bg-white/80 text-xs font-medium text-slate-500 transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-standard)] ${
          ready ? 'opacity-0' : 'opacity-100'
        }`}
      >
        正在加载分屏…
      </div>
      <IsolatedPrototypeFrame
        ref={iframeRef}
        src={src}
        title={title}
        className="block h-full w-full border-0 bg-white"
        onLoad={() => {
          setReady(true);
          onFrameLoad?.(iframeRef.current);
        }}
      />
    </div>
  );
}
