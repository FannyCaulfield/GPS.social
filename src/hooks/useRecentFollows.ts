'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ErrorCode } from '@/lib/client-errors';
import type { MyNetworkItem, MyNetworkRecentBlock, MyNetworkResponse } from '@/lib/types/myNetwork';
import { apiRequest } from '@/lib/v3/apiRequest';

/**
 * Le bloc « Suivis ces 7 derniers jours » de Suivi (052) : ses 20 premières lignes arrivent avec la
 * première page de l'onglet (`recent`) ; « Voir les N autres » lit la suite, une page à la fois
 * (GET /api/my_network?tab=following&section=recent&cursor=…). Repart de zéro quand le bloc
 * change (onglet relu, fin d'un job de follow). Une réponse arrivée après ce changement est ignorée.
 */
export function useRecentFollows(block: MyNetworkRecentBlock | null) {
  const [items, setItems] = useState<MyNetworkItem[]>(block?.items ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(block?.nextCursor ?? null);
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState<ErrorCode | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    setItems(block?.items ?? []);
    setNextCursor(block?.nextCursor ?? null);
    setLoading(false);
    setCode(null);
  }, [block]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading) return;
    const current = generation.current;
    setLoading(true);
    setCode(null);
    const params = new URLSearchParams({ tab: 'following', section: 'recent', cursor: nextCursor });
    const result = await apiRequest<MyNetworkResponse>(`/api/my_network?${params}`, { cache: 'no-store' });
    if (current !== generation.current) return;
    setLoading(false);
    if (!result.ok) {
      setCode(result.code);
      return;
    }
    setItems((previous) => {
      const seen = new Set(previous.map((item) => item.id));
      return [...previous, ...result.data.items.filter((item) => !seen.has(item.id))];
    });
    setNextCursor(result.data.nextCursor);
  }, [nextCursor, loading]);

  const count = block?.count ?? 0;
  return {
    count,
    items,
    /** « Voir les N autres » : ce qui reste à montrer, 0 quand tout est affiché. */
    remaining: nextCursor ? Math.max(0, count - items.length) : 0,
    loading,
    code,
    loadMore,
  };
}
