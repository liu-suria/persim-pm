import { useState } from 'react';
import { Button } from './Button';

export function usePagedList<T>(items: T[], filter: string) {
  const size = 50;
  const [selection, setSelection] = useState({ filter, index: 0 });
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const page = selection.filter === filter ? Math.min(selection.index, last) : 0;
  const jump = (index: number) => setSelection({ filter, index });
  const controls = last > 0 && (
    <nav aria-label="分页" className="flex items-center justify-center gap-3 py-2 text-xs">
      <Button disabled={page === 0} onClick={() => jump(page - 1)}>上一页</Button>
      <span>{page + 1} / {last + 1}</span>
      <Button disabled={page === last} onClick={() => jump(page + 1)}>下一页</Button>
    </nav>
  );
  return { items: items.slice(page * size, (page + 1) * size), controls };
}
