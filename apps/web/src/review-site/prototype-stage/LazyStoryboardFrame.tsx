import { useEffect, useRef, useState } from 'react';
import { defaultShellProfile, type EndpointKind } from '@persim/shared';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

const NATIVE_W = 390;
const NATIVE_H = 844;

export function LazyStoryboardFrame({
  src,
  title,
  scale,
  nativeWidth = NATIVE_W,
  nativeHeight = NATIVE_H,
  eager = false,
  canLoad = true,
  onReady,
  entryKeywords,
  onEntryRect,
  portalTargets,
  onPortalAnchorYs,
  interactive = false,
  endpointKind,
}: {
  src: string;
  title: string;
  scale: number;
  nativeWidth?: number;
  nativeHeight?: number;
  eager?: boolean;
  /** Sequential wave gate: when false, waits for earlier screens to finish before starting network requests. */
  canLoad?: boolean;
  /** Called once when this screen finishes loading (or hits the queue-advance safety timeout). */
  onReady?: () => void;
  /** Optional entry keywords to locate the exact DOM element inside the iframe via getBoundingClientRect. */
  entryKeywords?: string[];
  onEntryRect?: (rect: { top: string; left: string; width: string; height: string } | null) => void;
  /** Optional cross-flow portal targets to measure each button's exact vertical center ratio (0..1). */
  portalTargets?: Array<{ key: string; keywords: string[] }>;
  onPortalAnchorYs?: (anchors: Record<string, number>) => void;
  /** When true, allow clicks inside the iframe so in-prototype buttons can trigger anchor navigation. */
  interactive?: boolean;
  /** Endpoint kind for realistic device status bar / capsule / home indicator chrome. */
  endpointKind?: EndpointKind;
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
  const onPortalAnchorYsRef = useRef(onPortalAnchorYs);
  onPortalAnchorYsRef.current = onPortalAnchorYs;
  const entryKeywordsKey = entryKeywords?.join('|') ?? '';
  const portalTargetsKey = portalTargets
    ? portalTargets.map(t => `${t.key}=${t.keywords.join(',')}`).join(';')
    : '';

  useEffect(() => {
    if (!loaded || (!entryKeywordsKey && !portalTargetsKey) || !frameRef.current?.contentWindow) return;
    let cancelled = false;
    const queryRect = (win: Window, keywords: string[]) =>
      new Promise<{ top: string; left: string; width: string; height: string } | null>(resolve => {
        const ch = new MessageChannel();
        const timer = window.setTimeout(() => {
          ch.port1.close();
          resolve(null);
        }, 1200);
        ch.port1.onmessage = ev => {
          window.clearTimeout(timer);
          ch.port1.close();
          resolve(ev.data && typeof ev.data.top === 'string' ? ev.data : null);
        };
        win.postMessage({ type: 'suria:find-entry-rect', keywords }, '*', [ch.port2]);
      });

    const probe = async () => {
      const win = frameRef.current?.contentWindow;
      if (!win || cancelled) return;
      if (entryKeywordsKey) {
        const rect = await queryRect(win, entryKeywordsKey.split('|'));
        if (!cancelled && rect) onEntryRectRef.current?.(rect);
      }
      if (portalTargetsKey) {
        const items = portalTargetsKey.split(';').filter(Boolean);
        const anchors: Record<string, number> = {};
        for (const item of items) {
          if (cancelled) return;
          const eq = item.indexOf('=');
          if (eq <= 0) continue;
          const key = item.slice(0, eq);
          const kws = item.slice(eq + 1).split(',').filter(Boolean);
          if (kws.length === 0) continue;
          const rect = await queryRect(win, kws);
          if (rect) {
            const topNum = parseFloat(rect.top);
            const hNum = parseFloat(rect.height);
            if (Number.isFinite(topNum) && Number.isFinite(hNum)) {
              anchors[key] = Math.max(0.06, Math.min(0.95, (topNum + hNum / 2) / 100));
            }
          }
        }
        if (!cancelled && Object.keys(anchors).length > 0) {
          onPortalAnchorYsRef.current?.(anchors);
        }
      }
    };
    const t1 = window.setTimeout(() => { void probe(); }, 80);
    const t2 = window.setTimeout(() => { void probe(); }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loaded, src, entryKeywordsKey, portalTargetsKey]);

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

  const resolvedKind: EndpointKind =
    endpointKind ?? (nativeWidth <= 500 ? 'mobile' : nativeWidth < 1000 ? 'tablet' : 'desktop');
  const shell = defaultShellProfile(resolvedKind);
  const showStatusBar = shell.safeTop > 0 && resolvedKind !== 'desktop';
  const showDynamicIsland = showStatusBar && nativeWidth <= 500 && shell.safeTop >= 44;
  const showCapsule = resolvedKind === 'miniprogram' && shell.capsule === true;
  const showHomeIndicator = shell.homeIndicator && shell.safeBottom > 0 && resolvedKind !== 'desktop';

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
        <div
          className="relative flex flex-col overflow-hidden bg-white"
          style={{
            width: nativeWidth,
            height: nativeHeight,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          {showStatusBar && (
            <div
              aria-hidden="true"
              className="relative flex w-full shrink-0 select-none items-center justify-between bg-white px-6 text-[#111318]"
              style={{ height: shell.safeTop }}
            >
              <span className="text-[14px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
                9:41
              </span>
              {showDynamicIsland && (
                <div className="pointer-events-none absolute left-1/2 top-[10px] h-[23px] w-[92px] -translate-x-1/2 rounded-full bg-[#111318] ring-1 ring-white/10" />
              )}
              <div className="flex items-center gap-1.5">
                <svg width="16" height="11" viewBox="0 0 17 12" fill="none">
                  <rect x="0.5" y="8" width="2.8" height="3.5" rx="0.8" fill="currentColor" />
                  <rect x="4.7" y="5.8" width="2.8" height="5.7" rx="0.8" fill="currentColor" />
                  <rect x="8.9" y="3.4" width="2.8" height="8.1" rx="0.8" fill="currentColor" />
                  <rect x="13.1" y="1" width="2.8" height="10.5" rx="0.8" fill="currentColor" />
                </svg>
                <svg width="15" height="11" viewBox="0 0 16 12" fill="none">
                  <path d="M8 9.2a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7Z" fill="currentColor" />
                  <path d="M4.9 7.3a4.4 4.4 0 0 1 6.2 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  <path d="M2.2 4.6a8.2 8.2 0 0 1 11.6 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                <svg width="23" height="11" viewBox="0 0 25 12" fill="none">
                  <rect x="0.75" y="1" width="21" height="10" rx="2.6" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" />
                  <rect x="2.4" y="2.6" width="17.7" height="6.8" rx="1.4" fill="currentColor" />
                  <path d="M23.1 4.2c.65.25 1.1.95 1.1 1.8s-.45 1.55-1.1 1.8V4.2Z" fill="currentColor" fillOpacity="0.45" />
                </svg>
              </div>
            </div>
          )}

          <div className="relative min-h-0 flex-1 overflow-hidden bg-white">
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
              className={`${interactive ? 'pointer-events-auto' : 'pointer-events-none'} h-full w-full border-0 bg-white transition-opacity duration-150 ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>

          {showCapsule && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-[10px] z-20 flex select-none items-center justify-evenly rounded-full border border-black/10 bg-white/80 text-[#111318] backdrop-blur-sm"
              style={{
                top: shell.safeTop + Math.max(4, Math.round((44 - (shell.capsuleHeight || 30)) / 2)),
                width: shell.capsuleInset || 87,
                height: shell.capsuleHeight || 30,
              }}
            >
              <svg width="18" height="10" viewBox="0 0 18 10" fill="none">
                <circle cx="3.5" cy="5" r="1.4" fill="currentColor" />
                <circle cx="9" cy="5" r="2" fill="currentColor" />
                <circle cx="14.5" cy="5" r="1.4" fill="currentColor" />
              </svg>
              <span className="h-3.5 w-px bg-black/15" />
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="8" cy="8" r="2.3" fill="currentColor" />
              </svg>
            </div>
          )}

          {showHomeIndicator && (
            <div
              aria-hidden="true"
              className="flex w-full shrink-0 select-none items-end justify-center bg-white pb-[7px]"
              style={{ height: shell.safeBottom }}
            >
              <div className="h-[4.5px] w-[128px] rounded-full bg-[#111318]/80" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
