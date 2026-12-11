import { useCallback, useEffect, useState } from 'react';
import type { StrategyDeliveryResponse } from '@persim/shared';
import { architectureApi } from '../../lib/api';

export function useStrategyDelivery(projectId: string) {
  const [data, setData] = useState<StrategyDeliveryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await architectureApi.getStrategyDelivery(projectId);
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, reload: load };
}
