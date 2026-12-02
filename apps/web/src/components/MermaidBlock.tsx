import { useEffect, useId, useState } from 'react';
import { errorText } from '../lib/error-text';

let mermaidInitialized = false;

export function MermaidBlock({ chart }: { chart: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const code = chart.trim();
    if (!code) return;

    void import('mermaid')
      .then(async (mod) => {
        const mermaid = mod.default;
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: 'neutral',
            fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
          });
          mermaidInitialized = true;
        }
        const { svg: rendered } = await mermaid.render(`mmd-${uid}-${Date.now()}`, code);
        if (alive) {
          setSvg(rendered);
          setError(null);
        }
      })
      .catch((err) => {
        if (alive) {
          setError(errorText(err, 'Mermaid 图表渲染失败'));
        }
      });

    return () => {
      alive = false;
    };
  }, [chart, uid]);

  if (error) {
    return (
      <div className="my-4 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/40">
        <div className="border-b border-amber-200/70 px-3.5 py-1.5 text-[11px] font-medium text-amber-800">
          Mermaid 图表源码（渲染回退）
        </div>
        <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-stone-700">
          <code>{chart}</code>
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="my-4 flex items-center justify-center rounded-xl border border-line bg-canvas/60 py-8 text-xs text-stone-400">
        正在渲染 Mermaid 流程图…
      </div>
    );
  }

  return (
    <div
      className="design-token-preview ui-fade my-4 overflow-x-auto rounded-xl border border-line bg-white p-4 shadow-2xs [&_svg]:mx-auto [&_svg]:max-w-full [&_svg]:h-auto"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
