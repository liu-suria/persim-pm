import type { TextDiffLine } from '@persim/shared';
import { memo } from 'react';

// Keep the text searchable; let the browser skip off-screen chunks without unmounting rows on filter changes.
export const DiffRows = memo(function DiffRows({ lines }: { lines: TextDiffLine[] }) {
  const chunks = [];
  for (let offset = 0; offset < lines.length; offset += 64) {
    const group = lines.slice(offset, offset + 64);
    chunks.push(
      <div
        key={offset}
        data-unchanged={group.every((line) => line.type === 'equal') || undefined}
        style={{ contentVisibility: 'auto', containIntrinsicBlockSize: 'auto ' + group.length * 28 + 'px' }}
        className="divide-y divide-stone-100/70"
      >
        {group.map((line, idx) => (
          <div
            key={idx}
            data-unchanged={line.type === 'equal' || undefined}
            className={`flex items-start px-3 py-1 leading-relaxed ${
              line.type === 'add'
                ? 'bg-emerald-50/90 text-emerald-950'
                : line.type === 'remove'
                  ? 'bg-rose-50/90 text-rose-950'
                  : 'bg-white text-stone-700'
            }`}
          >
            <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
              {line.oldLineNo ?? ''}
            </span>
            <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
              {line.newLineNo ?? ''}
            </span>
            <span
              className={`w-5 shrink-0 text-center font-bold select-none ${
                line.type === 'add'
                  ? 'text-emerald-600'
                  : line.type === 'remove'
                    ? 'text-rose-600'
                    : 'text-stone-300'
              }`}
            >
              {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
            </span>
            <span className="flex-1 whitespace-pre-wrap break-words">{line.text || ' '}</span>
          </div>
        ))}
      </div>,
    );
  }
  return chunks;
});
