import { useEffect, useState } from 'react';
import type { PageLineageData } from '../types';

/** Upstream/downstream navigation relations of the current page (mobile/app/mini-program pages only). */
export function usePageLineage(pageId: string, isMobile: boolean) {
  const [lineage, setLineage] = useState<PageLineageData>({ upstream: [], downstream: [] });

  // Fetch current-page upstream/downstream navigation relations (Mobile/App/MiniProgram only)
  useEffect(() => {
    if (!pageId || !isMobile) {
      setLineage({ upstream: [], downstream: [] });
      return;
    }
    const controller = new AbortController();
    fetch(`/api/pages/${encodeURIComponent(pageId)}/lineage`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(res => (res.ok ? res.json() : null))
      .then((data: Partial<PageLineageData> | null) => {
        if (controller.signal.aborted) return;
        setLineage({
          upstream: Array.isArray(data?.upstream) ? data.upstream : [],
          downstream: Array.isArray(data?.downstream) ? data.downstream : [],
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLineage({ upstream: [], downstream: [] });
      });
    return () => controller.abort();
  }, [pageId, isMobile]);

  return lineage;
}
