import { useEffect, useRef, type RefObject } from 'react';
import {
  isNavParseError,
  parseNavAttr,
  resolveNav,
  type NavContext,
  type NavRef,
  type NavResolution,
  type NavigateMessageV2,
} from '@persim/shared';
import { isCurrentPrototypeMessage } from '../../components/IsolatedPrototypeFrame';

interface NavigateBridgeMeta {
  version: 2;
  ref: NavRef;
  frameId?: string;
  sourceView?: string;
  requestId?: string;
  raw: unknown;
}

interface UseNavigateBridgeOptions {
  context: NavContext | ((ref: NavRef, meta: NavigateBridgeMeta) => NavContext | null) | null;
  onResolved: (resolution: NavResolution, meta: NavigateBridgeMeta) => void;
  onBack?: (meta: NavigateBridgeMeta) => void;
  onExternal?: (href: string, meta: NavigateBridgeMeta) => void;
  pageId?: string;
  iframeRef?: RefObject<HTMLIFrameElement | null>;
  frameId?: string;
  enabled?: boolean;
}

const MAX_STR = 2048;

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every((v) => typeof v === 'string' && v.length <= MAX_STR);
}

function parseV2Ref(rawRef: unknown, extraParams?: Record<string, string>): NavRef | null {
  if (typeof rawRef === 'string') {
    const parsed = parseNavAttr(rawRef);
    if (isNavParseError(parsed)) return null;
    if (extraParams && (parsed.kind === 'page' || parsed.kind === 'view')) {
      return { ...parsed, params: { ...parsed.params, ...extraParams } };
    }
    return parsed;
  }
  if (!rawRef || typeof rawRef !== 'object') return null;
  const obj = rawRef as Record<string, unknown>;
  if (obj.kind === 'back') return { kind: 'back' };
  if (obj.kind === 'external' && typeof obj.href === 'string' && /^https:\/\/[^\s]+$/i.test(obj.href)) {
    return { kind: 'external', href: obj.href };
  }
  const baseParams = isStringRecord(obj.params) ? obj.params : {};
  const params = extraParams ? { ...baseParams, ...extraParams } : baseParams;
  if (obj.kind === 'view' && typeof obj.view === 'string' && obj.view.trim()) {
    return { kind: 'view', view: obj.view.trim().toLowerCase(), params };
  }
  if (obj.kind === 'page' && typeof obj.pageKey === 'string' && obj.pageKey.trim()) {
    const view = typeof obj.view === 'string' && obj.view.trim() ? obj.view.trim().toLowerCase() : undefined;
    return view
      ? { kind: 'page', pageKey: obj.pageKey.trim().toLowerCase(), view, params }
      : { kind: 'page', pageKey: obj.pageKey.trim().toLowerCase(), params };
  }
  return null;
}

function defaultSnapshotAnchor(ref: NavRef): string {
  if (ref.kind === 'page') return ref.view ? `page:${ref.pageKey}#${ref.view}` : `page:${ref.pageKey}`;
  if (ref.kind === 'view') return `view:${ref.view}`;
  return ref.kind;
}

/**
 * Unified `suria:navigate-page` message bridge (§2.3).
 * Pure v2: accepts only `{ v: 2, ref, params, sourceView, frameId }` from the prototype iframe
 * (v1 `{ pageCode, href }` messages are ignored), resolves them via `resolveNav`, and dispatches
 * to `onResolved`.
 */
export function useNavigateBridge(options: UseNavigateBridgeOptions): void {
  const latest = useRef(options);
  latest.current = options;

  const enabled = options.enabled ?? true;

  useEffect(() => {
    if (!enabled) return;

    const onMessage = (event: MessageEvent) => {
      const opts = latest.current;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.type !== 'suria:navigate-page') return;

      // Verify opaque-origin prototype iframe source.
      if (opts.iframeRef?.current) {
        if (event.origin !== 'null' || event.source !== opts.iframeRef.current.contentWindow) return;
      } else if (!isCurrentPrototypeMessage(event, opts.pageId)) {
        return;
      }

      if (data.v !== 2) return;
      const msg = data as unknown as NavigateMessageV2;
      const frameId = typeof msg.frameId === 'string' ? msg.frameId : undefined;
      if (opts.frameId && frameId && frameId !== opts.frameId) return;
      const sourceView = typeof msg.sourceView === 'string' ? msg.sourceView : undefined;
      const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined;
      const ref = parseV2Ref(msg.ref, isStringRecord(msg.params) ? msg.params : undefined);

      if (!ref) return;
      const meta: NavigateBridgeMeta = { version: 2, ref, frameId, sourceView, requestId, raw: data };
      if (ref.kind === 'back' && opts.onBack) return opts.onBack(meta);
      if (ref.kind === 'external' && opts.onExternal) return opts.onExternal(ref.href, meta);

      const ctx = typeof opts.context === 'function' ? opts.context(ref, meta) : opts.context;
      if (!ctx) return;
      const effectiveCtx: NavContext =
        ctx.mode === 'snapshot' && !ctx.anchor ? { ...ctx, anchor: defaultSnapshotAnchor(ref) } : ctx;
      opts.onResolved(resolveNav(ref, effectiveCtx), meta);
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [enabled]);
}
