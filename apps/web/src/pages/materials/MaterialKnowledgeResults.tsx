import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { MaterialFinding, MaterialKnowledgePage } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { buttonClass } from './controls';

interface ResultsProps {
  base: string;
  query: string;
  cited?: MaterialFinding[];
  children: (item: MaterialFinding) => ReactNode;
}

type Receipt = { key: string; page: MaterialKnowledgePage } | { key: string; error: string };

export function MaterialKnowledgeResults({ base, query, cited, children }: ResultsProps) {
  const scope = JSON.stringify([base, query]);
  const [navigation, setNavigation] = useState({ scope, cursors: [''] });
  const [retry, setRetry] = useState(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  if (navigation.scope !== scope) setNavigation({ scope, cursors: [''] });
  const cursors = navigation.cursors;
  const params = new URLSearchParams({ q: query, cursor: cursors[cursors.length - 1] });
  const url = base + '/knowledge?' + params;
  const key = JSON.stringify([url, retry]);

  useEffect(() => {
    const controller = new AbortController();
    requestJson<MaterialKnowledgePage>(url, { signal: controller.signal })
      .then(page => { if (!controller.signal.aborted) setReceipt({ key, page }); })
      .catch(err => { if (!controller.signal.aborted) setReceipt({ key, error: err.message }); });
    return () => controller.abort();
  }, [url, key]);

  const current = receipt?.key === key ? receipt : null;
  const result = current && 'page' in current ? current.page : null;
  const available = result?.items.filter(item => !cited?.some(existing => existing.id === item.id));
  const nextCursor = result?.nextCursor;
  return (
    <>
      {!current && <p role="status">正在查找已确认知识…</p>}
      {current && 'error' in current && (
        <div>
          <p role="alert">{current.error}</p>
          <button className={buttonClass} onClick={() => setRetry(n => n + 1)}>重新查找知识</button>
        </div>
      )}
      {available?.map(item => <Fragment key={item.id}>{children(item)}</Fragment>)}
      {available?.length === 0 && <p>{result?.items.length ? '本页知识均已引用。' : '暂无匹配的已确认知识。'}</p>}
      {cursors.length > 1 && (
        <button className={buttonClass} onClick={() => setNavigation({ scope, cursors: cursors.slice(0, -1) })}>
          上一页
        </button>
      )}
      {nextCursor != null && (
        <button className={buttonClass} onClick={() => setNavigation({ scope, cursors: [...cursors, nextCursor] })}>
          下一页
        </button>
      )}
    </>
  );
}
