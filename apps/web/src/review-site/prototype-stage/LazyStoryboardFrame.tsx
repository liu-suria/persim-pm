import { useEffect, useRef, useState } from 'react';
import { defaultShellProfile, type EndpointKind } from '@persim/shared';
import { DeviceStatusBar, HomeIndicator, WeChatCapsule } from '../../components/DeviceShell';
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
  const [hostSize, setHostSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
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

  const resolvedKind: EndpointKind =
    endpointKind ?? (nativeWidth <= 500 ? 'mobile' : nativeWidth < 1000 ? 'tablet' : 'desktop');
  const shell = defaultShellProfile(resolvedKind);
  const showStatusBar = shell.safeTop > 0 && resolvedKind !== 'desktop';
  const showDynamicIsland = showStatusBar && nativeWidth <= 500 && shell.safeTop >= 44;
  const showCapsule = resolvedKind === 'miniprogram' && shell.capsule === true;
  const showHomeIndicator = shell.homeIndicator && shell.safeBottom > 0 && resolvedKind !== 'desktop';

  const effectiveScale = hostSize.w > 0 ? hostSize.w / nativeWidth : scale;
  const effectiveNativeHeight =
    hostSize.w > 0 && hostSize.h > 0
      ? Math.round(hostSize.h / effectiveScale)
      : nativeHeight;

  const shellMetricsRef = useRef({
    topOffset: showStatusBar ? shell.safeTop : 0,
    bottomOffset: showHomeIndicator ? shell.safeBottom : 0,
    totalH: effectiveNativeHeight,
  });
  shellMetricsRef.current = {
    topOffset: showStatusBar ? shell.safeTop : 0,
    bottomOffset: showHomeIndicator ? shell.safeBottom : 0,
    totalH: effectiveNativeHeight,
  };

  useEffect(() => {
    if (!loaded || (!entryKeywordsKey && !portalTargetsKey) || !frameRef.current?.contentWindow) return;
    let cancelled = false;
    const mapIframeRectToShell = (rect: { top: string; left: string; width: string; height: string }) => {
      const { topOffset, bottomOffset, totalH } = shellMetricsRef.current;
      const safeTotalH = Math.max(1, totalH);
      const contentH = Math.max(1, safeTotalH - topOffset - bottomOffset);
      const rawTop = parseFloat(rect.top);
      const rawH = parseFloat(rect.height);
      if (!Number.isFinite(rawTop) || !Number.isFinite(rawH)) return rect;
      const mappedTop = ((topOffset + (rawTop / 100) * contentH) / safeTotalH) * 100;
      const mappedH = (((rawH / 100) * contentH) / safeTotalH) * 100;
      const clampedTop = Math.max(0, Math.min(98, mappedTop));
      const clampedH = Math.max(1, Math.min(100 - clampedTop, mappedH));
      return {
        ...rect,
        top: `${clampedTop.toFixed(2)}%`,
        height: `${clampedH.toFixed(2)}%`,
      };
    };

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
        if (!cancelled && rect) onEntryRectRef.current?.(mapIframeRectToShell(rect));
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
            const mapped = mapIframeRectToShell(rect);
            const topNum = parseFloat(mapped.top);
            const hNum = parseFloat(mapped.height);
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

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setHostSize(prev => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={hostRef} className="relative h-full w-full overflow-hidden bg-white">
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
            height: effectiveNativeHeight,
            transform: `scale(${effectiveScale})`,
            transformOrigin: 'top left',
          }}
        >
          {showStatusBar && (
            <DeviceStatusBar shell={shell} showDynamicIsland={showDynamicIsland} />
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

          {showCapsule && <WeChatCapsule shell={shell} />}

          {showHomeIndicator && <HomeIndicator shell={shell} />}
        </div>
      )}
    </div>
  );
}
