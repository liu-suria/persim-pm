import type { MouseEvent } from 'react';
import { Check } from 'lucide-react';
import { useFlash } from '../../hooks/useFlash';
import { copyText } from '../../lib/clipboard';

/** A storyboard node's code and title; clicking either copies it and confirms in place. */
export function FlowNodeCopyLabels({ code, title }: { code: string; title: string }) {
  const [copied, flashCopied] = useFlash<'' | 'code' | 'title'>('');
  const copy = (which: 'code' | 'title', text: string, e: MouseEvent) => {
    e.stopPropagation();
    void copyText(text).then(ok => {
      if (ok) flashCopied(which);
    });
  };
  return (
    <>
      <button
        type="button"
        onMouseDown={e => e.stopPropagation()}
        onClick={e => copy('code', code, e)}
        title={`点击复制编号：${code}`}
        className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[12px] font-semibold transition cursor-pointer ${
          copied === 'code'
            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300'
            : 'bg-white/95 text-slate-700 ring-1 ring-slate-200/90 hover:bg-slate-50 hover:text-slate-950 hover:ring-slate-300'
        }`}
      >
        {copied === 'code' ? (
          <>
            <Check className="h-3 w-3" />
            <span>已复制</span>
          </>
        ) : (
          code
        )}
      </button>
      <button
        type="button"
        onMouseDown={e => e.stopPropagation()}
        onClick={e => copy('title', title, e)}
        title={`点击复制标题：${title}`}
        className={`min-w-0 truncate text-left text-[13.5px] font-bold transition cursor-pointer ${
          copied === 'title' ? 'text-emerald-700' : 'text-slate-900 hover:text-brand'
        }`}
      >
        {copied === 'title' ? '已复制标题' : title}
      </button>
    </>
  );
}
