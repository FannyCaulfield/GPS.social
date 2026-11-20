'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ErrorCode } from '@/lib/client-errors';
import type { CommonRelationsResponse } from '@/lib/types/commonRelations';
import type { SearchProfile } from '@/lib/types/search';
import { apiRequest } from '@/lib/v3/apiRequest';
import { commonRelationsUrl } from '@/lib/v3/commonRelations';

export type CommonRelationsState =
  | { status: 'loading' }
  | { status: 'error'; code: ErrorCode }
  | {
      status: 'ready';
      items: SearchProfile[];
      shownTotal: number;
      hiddenTotal: number;
      nextCursor: string | null;
      loadingMore: boolean;
      /** La suite au défilement en échec : la liste reste, un texte et « Réessayer » dessous. */
      moreCode: ErrorCode | null;
    };

/**
 * La liste des relations en commun avec la personne d'une carte (GET /api/my_network/common) :
 * la première page à l'ouverture (elle compte dans le quota des cartes), la suite au défilement.
 * `identityId` null : rien n'est lu. Une autre personne : la liste repart de zéro, la lecture en
 * vol est oubliée.
 */
export function useCommonRelations(identityId: string | null, proof: string | null | undefined) {
  const [state, setState] = useState<CommonRelationsState>({ status: 'loading' });
  const generation = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(() => {
    if (!identityId) return;
    const mine = ++generation.current;
    setState({ status: 'loading' });
    void apiRequest<CommonRelationsResponse>(commonRelationsUrl(identityId, null, proof), { cache: 'no-store' }).then((result) => {
      if (mine !== generation.current) return;
      setState(
        result.ok
          ? { status: 'ready', ...result.data, loadingMore: false, moreCode: null }
          : { status: 'error', code: result.code },
      );
    });
  }, [identityId, proof]);

  useEffect(() => {
    load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (!identityId || current.status !== 'ready' || !current.nextCursor || current.loadingMore) return;
    const mine = generation.current;
    setState({ ...current, loadingMore: true, moreCode: null });
    void apiRequest<CommonRelationsResponse>(commonRelationsUrl(identityId, current.nextCursor, proof), { cache: 'no-store' }).then((result) => {
      if (mine !== generation.current) return;
      setState((previous) => {
        if (previous.status !== 'ready') return previous;
        if (!result.ok) return { ...previous, loadingMore: false, moreCode: result.code };
        const seen = new Set(previous.items.map((item) => item.id));
        return {
          ...previous,
          items: [...previous.items, ...result.data.items.filter((item) => !seen.has(item.id))],
          nextCursor: result.data.nextCursor,
          loadingMore: false,
          moreCode: null,
        };
      });
    });
  }, [identityId, proof]);

  return { state, reload: load, loadMore };
}
