import { useEffect, useRef, useState } from 'react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';

export function ReviewPrototypePreview({
  src,
  title,
  onFrameLoad,
}: {
  src: string;
  title: string;
  onFrameLoad?: (frame: HTMLIFrameElement | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'slow' | 'ready'>('loading');
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = window.setTimeout(() => setState('slow'), 8000);
    return () => window.clearTimeout(timer);
  }, [state, attempt]);

  return (
    <div className="relative h-full w-full bg-white">
      <IsolatedPrototypeFrame
        key={attempt}
        ref={frame}
        src={src}
        title={title}
        className="block h-full w-full border-0 bg-white"
        aria-busy={state !== 'ready'}
        onLoad={() => {
          setState('ready');
          onFrameLoad?.(frame.current);
        }}
      />
      <div
        aria-hidden={state === 'ready'}
        className={`pointer-events-none absolute inset-0 z-[5] flex flex-col items-center justify-center gap-3 bg-white/80 text-sm text-slate-600 transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none ${state === 'ready' ? 'opacity-0' : 'opacity-100'}`}
      >
        <span role="status">{state === 'slow' ? '原型仍在加载，可继续等待或重新加载。' : '正在加载原型…'}</span>
        {state === 'slow' && (
          <button
            type="button"
            onClick={() => {
              setState('loading');
              setAttempt((n) => n + 1);
            }}
            className="pointer-events-auto min-h-11 rounded-lg border border-slate-300 bg-white px-4 font-semibold focus-visible:outline-2"
          >
            重新加载原型
          </button>
        )}
      </div>
    </div>
  );
}
