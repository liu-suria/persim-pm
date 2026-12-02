import { useEffect, useRef, useState } from 'react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

const NATIVE_W = 390;
const NATIVE_H = 844;

export function LazyStoryboardFrame({
  src,
  title,
  scale,
  eager = false,
  canLoad = true,
  onReady,
  entryKeywords,
  onEntryRect,
}: {
  src: string;
  title: string;
  scale: number;
  eager?: boolean;
  /** Sequential wave gate: when false, waits for earlier screens to finish before starting network requests. */
  canLoad?: boolean;
  /** Called once when this screen finishes loading (or hits the queue-advance safety timeout). */
  onReady?: () => void;
  /** Optional entry keywords to locate the exact DOM element inside the iframe via getBoundingClientRect. */
  entryKeywords?: string[];
  onEntryRect?: (rect: { top: string; left: string; width: string; height: string } | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [inView, setInView] = useState(eager);
  const [loaded, setLoaded] = useState(false);
  const readyFiredRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onEntryRectRef = useRef(onEntryRect);
  onEntryRectRef.current = onEntryRect;
  const entryKeywordsKey = entryKeywords?.join('|') ?? '';

  useEffect(() => {
    if (!loaded || !entryKeywordsKey || !frameRef.current?.contentWindow) return;
    let cancelled = false;
    const probe = () => {
      const win = frameRef.current?.contentWindow;
      if (!win || cancelled) return;
      const ch = new MessageChannel();
      const timer = window.setTimeout(() => ch.port1.close(), 1200);
      ch.port1.onmessage = ev => {
        window.clearTimeout(timer);
        ch.port1.close();
        if (!cancelled && ev.data && typeof ev.data.top === 'string') {
          onEntryRectRef.current?.(ev.data);
        }
      };
      win.postMessage({ type: 'suria:find-entry-rect', keywords: entryKeywordsKey.split('|') }, '*', [ch.port2]);
    };
    const t1 = window.setTimeout(probe, 60);
    const t2 = window.setTimeout(probe, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loaded, src, entryKeywordsKey]);

  const mounted = canLoad && (eager || inView);

  const notifyReady = () => {
    if (readyFiredRef.current) return;
    readyFiredRef.current = true;
    onReadyRef.current?.();
  };

  useEffect(() => {
    if (!mounted || loaded) return;
    const onMessage = (e: MessageEvent) => {
      if (
        e.origin === 'null' &&
        e.source === frameRef.current?.contentWindow &&
        e.data?.type === 'suria:frame-dom-ready'
      ) {
        setLoaded(true);
        notifyReady();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [mounted, loaded, src]);

  useEffect(() => {
    setLoaded(false);
    readyFiredRef.current = false;
    if (!mounted) return;
    // Queue safety timeout: never stall subsequent screens if one page is unusually slow.
    const queueTimer = window.setTimeout(notifyReady, 1200);
    // Reveal safety fallback: only reveal without onLoad if a subresource hangs > 2.5s.
    const revealFallback = window.setTimeout(() => setLoaded(true), 2500);
    return () => {
      window.clearTimeout(queueTimer);
      window.clearTimeout(revealFallback);
    };
  }, [src, mounted]);

  useEffect(() => {
    if (inView) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: '80px 420px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);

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
          ref={frameRef}
          key={src}
          src={src}
          title={title}
          tabIndex={-1}
          onLoad={() => {
            setLoaded(true);
            notifyReady();
          }}
          className={`pointer-events-none border-0 bg-white transition-opacity duration-150 ${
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
