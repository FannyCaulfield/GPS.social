import { useEffect, useState } from 'react';
import type { GlobalStats } from '@/lib/types/stats';

/**
 * Stats globales publiques — `GET /api/stats/public`, sans session.
 * `useStats` ne convient pas à un écran anonyme : il appelle `/api/stats/total`
 * (authentifié) et embarque SSE et cache cookie.
 *
 * `stats.communities` est absent quand le nombre est inconnu côté base.
 */
export type PublicStatsState = {
  stats: GlobalStats | null;
  isLoading: boolean;
  isError: boolean;
};

export function usePublicStats(): PublicStatsState {
  const [state, setState] = useState<PublicStatsState>({ stats: null, isLoading: true, isError: false });

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      try {
        const response = await fetch('/api/stats/public', { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: { success?: boolean; stats?: GlobalStats } = await response.json();
        if (!data.success || !data.stats) throw new Error('Unexpected payload');
        setState({ stats: data.stats, isLoading: false, isError: false });
      } catch {
        if (controller.signal.aborted) return;
        setState({ stats: null, isLoading: false, isError: true });
      }
    })();

    return () => controller.abort();
  }, []);

  return state;
}
