import { useEffect, useRef, useState } from 'react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

const NATIVE_W = 390;
const NATIVE_H = 844;

export function LazyStoryboardFrame({
  src,
  title,
  scale,
  eager = false,
}: {
  src: string;
  title: string;
  scale: number;
  eager?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(eager);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    if (!mounted) return;
    // Reveal progressively so HTML+CSS first paint (~250ms) is never blocked by secondary deferred scripts.
    const revealTimer = window.setTimeout(() => setLoaded(true), 220);
    return () => window.clearTimeout(revealTimer);
  }, [src, mounted]);

  useEffect(() => {
    if (mounted) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    const io = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setMounted(true);
          io.disconnect();
        }
      },
      { rootMargin: '80px 520px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [mounted]);

  return (
    <div ref={hostRef} className="relative h-full w-full bg-white">
      {!loaded && (
        <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 bg-slate-50/90 p-4">
          <div className="mx-auto h-3 w-20 animate-pulse rounded-full bg-slate-200/80" />
          <div className="h-24 w-full animate-pulse rounded-xl bg-slate-200/60" />
          <div className="h-16 w-full animate-pulse rounded-xl bg-slate-200/50" />
          <div className="h-16 w-4/5 animate-pulse rounded-xl bg-slate-200/40" />
        </div>
      )}
      {mounted && (
        <IsolatedPrototypeFrame
          key={src}
          src={src}
          title={title}
          onLoad={() => setLoaded(true)}
          className={`pointer-events-none border-0 bg-white transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            width: NATIVE_W,
            height: NATIVE_H,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      )}
    </div>
  );
}
