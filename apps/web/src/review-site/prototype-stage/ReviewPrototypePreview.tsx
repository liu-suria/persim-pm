import { useEffect, useRef, useState } from 'react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

type PreviewProps = {
  src: string;
  title: string;
};

export function ReviewPrototypePreview(props: PreviewProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <PreviewAttempt key={props.src + ':' + attempt} {...props} retry={() => setAttempt(n => n + 1)} />
  );
}

function PreviewAttempt({ src, title, retry }: PreviewProps & { retry: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const cancelProbe = useRef<() => void>(() => {});
  useEffect(() => () => cancelProbe.current(), []);
  const [state, setState] = useState<'loading' | 'slow' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = window.setTimeout(() => setState('slow'), 8000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const messages = {
    failed: '原型加载失败，请重新加载。',
    slow: '原型仍在加载，可继续等待或重新加载。',
    loading: '正在加载原型…',
    ready: '',
  };
  return (
    <div className="relative h-full w-full bg-white">
      <IsolatedPrototypeFrame
        ref={frame}
        src={src}
        title={title}
        className="block h-full w-full border-0 bg-white"
        aria-busy={state !== 'ready'}
        onLoad={() => {
          cancelProbe.current();
          const target = frame.current;
          if (!target?.contentWindow) return;
          const channel = new MessageChannel();
          const timeout = window.setTimeout(() => {
            cancelProbe.current();
            setState('failed');
          }, 2000);
          cancelProbe.current = () => {
            window.clearTimeout(timeout);
            channel.port1.onmessage = null;
            channel.port1.close();
          };
          channel.port1.onmessage = event => {
            if (event.data !== true || frame.current !== target) return;
            cancelProbe.current();
            setState('ready');
          };
          // The sandbox has an opaque origin. Only the loaded frame receives the reply port.
          target.contentWindow.postMessage({ type: 'suria:preview-ready' }, '*', [channel.port2]);
        }}
      />
      <div
        aria-hidden={state === 'ready'}
        className={`pointer-events-none absolute inset-0 z-[5] flex flex-col items-center justify-center gap-3 bg-white/80 text-sm text-slate-600 transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${state === 'ready' ? 'opacity-0' : 'opacity-100'}`}
      >
        <span role="status">{messages[state]}</span>
        {(state === 'slow' || state === 'failed') && (
          <button
            type="button"
            onClick={retry}
            className="pointer-events-auto min-h-11 rounded-lg border border-slate-300 bg-white px-4 font-semibold focus-visible:outline-2"
          >
            重新加载原型
          </button>
        )}
      </div>
    </div>
  );
}
