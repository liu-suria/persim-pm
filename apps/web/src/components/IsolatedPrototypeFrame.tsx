import { useContext } from 'react';
import { PrototypePrincipal } from './prototype-principal';
import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type IframeHTMLAttributes
} from 'react';
import { isolatePrototypeDocument, prototypeSandbox, type PrototypeBootstrap } from '@persim/shared';
import { readStored, writeStored } from '../lib/storage';

type Attributes = Omit<IframeHTMLAttributes<HTMLIFrameElement>, 'sandbox' | 'name'>;
type StorageArea = 'localStorage' | 'sessionStorage';
type Entry = [string, string];

function readState(area: StorageArea, key: string): Entry[] {
  try {
    const entries: unknown = JSON.parse(readStored(key, area === 'localStorage' ? 'local' : 'session') ?? '[]');
    return Array.isArray(entries)
      ? entries
          .filter(
            (e): e is Entry =>
              Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && typeof e[1] === 'string'
          )
          .slice(0, 128)
      : [];
  } catch {
    return [];
  }
}

// The sandbox origin is intentionally opaque. Only the currently mounted frame
// is allowed to send messages, and each instance can update only its page's state.
export function isCurrentPrototypeMessage(event: MessageEvent, pageId?: string): boolean {
  const message = event.data;
  if (
    !message ||
    !['href', 'pageCode', 'orderNo'].every(
      (key) => message[key] == null || (typeof message[key] === 'string' && message[key].length <= 2048)
    )
  )
    return false;
  return (
    event.origin === 'null' &&
    Array.from(
      document.querySelectorAll<HTMLIFrameElement>('iframe[data-prototype-frame]:not([tabindex="-1"])')
    ).some(
      (frame) => (!pageId || frame.dataset.prototypeFrame === pageId) && frame.contentWindow === event.source
    )
  );
}

export const IsolatedPrototypeFrame = forwardRef<HTMLIFrameElement, Attributes & { pageSource?: string }>(
  function IsolatedPrototypeFrame({ src, srcDoc, pageSource, ...props }, ref) {
    const frame = useRef<HTMLIFrameElement | null>(null);
    const attach = useCallback(
      (node: HTMLIFrameElement | null) => {
        frame.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      },
      [ref]
    );
    const pageUrl = (pageSource ?? src ?? '').match(
      /^\/api\/projects\/([^/]+)\/review-pages\/([^/]+)\/render(?:\?|$)/
    );
    const principal = useContext(PrototypePrincipal);
    const stateKey = pageUrl ? 'suria:prototype:v1:' + principal + ':' + pageUrl[1] + ':' + pageUrl[2] : null;
    const name = useMemo(
      () =>
        JSON.stringify({
          type: 'suria:preview-seed',
          localStorage: stateKey ? readState('localStorage', stateKey) : [],
          sessionStorage: stateKey ? readState('sessionStorage', stateKey) : []
        }),
      [stateKey, src, srcDoc]
    );
    const [bootstrap, setBootstrap] = useState<{ url: string; value: PrototypeBootstrap } | null>(null);
    const [failure, setFailure] = useState('');
    useEffect(() => {
      if (srcDoc === undefined || !pageSource) return;
      const controller = new AbortController();
      const url = new URL(pageSource, window.location.href);
      url.searchParams.set('bootstrap', '1');
      fetch(url, { credentials: 'same-origin', signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) throw Error('原型资源加载失败');
          return (await res.json()) as PrototypeBootstrap;
        })
        .then((value) => {
          if (!controller.signal.aborted) setBootstrap({ url: pageSource, value });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailure(pageSource);
        });
      return () => controller.abort();
    }, [pageSource, srcDoc === undefined]);
    useEffect(() => {
      if (!stateKey || props.tabIndex === -1) return;
      const receive = (e: MessageEvent) => {
        if (
          e.origin !== 'null' ||
          e.source !== frame.current?.contentWindow ||
          e.data?.type !== 'suria:preview-storage'
        )
          return;
        const { area, op, key, value } = e.data;
        if (area !== 'localStorage' && area !== 'sessionStorage') return;
        try {
          const store = new Map(readState(area, stateKey));
          if (op === 'clear') store.clear();
          else if (typeof key === 'string' && key.length <= 512) {
            if (op === 'remove') store.delete(key);
            else if (
              op === 'set' &&
              typeof value === 'string' &&
              value.length <= 131072 &&
              (store.has(key) || store.size < 128)
            )
              store.set(key, value);
            else return;
          } else return;
          const serialized = JSON.stringify(Array.from(store));
          if (serialized.length <= 524288) writeStored(stateKey, serialized, area === 'localStorage' ? 'local' : 'session');
        } catch {
          /* Storage can be unavailable in a private browser. */
        }
      };
      window.addEventListener('message', receive);
      return () => window.removeEventListener('message', receive);
    }, [stateKey, props.tabIndex]);
    const inline = useMemo(() => {
      if (srcDoc === undefined) return undefined;
      if (pageSource && bootstrap?.url !== pageSource)
        return failure === pageSource ? '<p>原型资源加载失败</p>' : '';
      return isolatePrototypeDocument(srcDoc, pageSource ? bootstrap?.value : undefined);
    }, [srcDoc, pageSource, bootstrap, failure]);
    return (
      <iframe
        {...props}
        ref={attach}
        data-prototype-frame={pageUrl?.[2] ?? ''}
        name={name}
        sandbox={prototypeSandbox}
        referrerPolicy="no-referrer"
        src={src}
        srcDoc={inline}
      />
    );
  }
);

export async function hitTestPrototype(frame: HTMLIFrameElement, x: number, y: number) {
  type Hit = { cssSelector: string; elementTag: string; anchorText: string };
  return await new Promise<Hit | null>((resolve) => {
    const channel = new MessageChannel();
    const finish = (value: Hit | null) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 400);
    channel.port1.onmessage = (e) => {
      const v = e.data;
      if (
        typeof v?.cssSelector !== 'string' ||
        typeof v?.elementTag !== 'string' ||
        typeof v?.anchorText !== 'string'
      )
        return finish(null);
      finish({
        cssSelector: v.cssSelector.slice(0, 500),
        elementTag: v.elementTag.slice(0, 50),
        anchorText: v.anchorText.slice(0, 80)
      });
    };
    frame.contentWindow?.postMessage({ type: 'suria:preview-hit', x, y }, '*', [channel.port2]);
  });
}
