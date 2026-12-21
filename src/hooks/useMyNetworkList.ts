'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ErrorCode } from '@/lib/client-errors';
import type { MyNetworkItem, MyNetworkResponse, MyNetworkTab, MyNetworkUnlinkedBlock } from '@/lib/types/myNetwork';
import { apiRequest } from '@/lib/v3/apiRequest';
import { FOLLOW_BATCH_SIZE, hasDisplayName } from '@/lib/v3/relations';
import { networksParam, type NetworkSelection, type RelationsFilterNetwork } from '@/lib/v3/networkFilter';

/**
 * Une liste de Relations — GET /api/my_network?tab=…&cursor=…, keyset. Première page au montage (et
 * à chaque changement d'onglet), la suite à la demande (`loadMore`, déclenché par le défilement).
 * Pas de cache en v1 (décidé le 23/09) : `reload` relit la première page, par exemple à la fin
 * d'un job de follow. `tab` null : rien n'est lu.
 *
 * Une réponse arrivée après un changement d'onglet ou un rechargement est ignorée (numéro de
 * requête) : la liste affichée est toujours celle de l'onglet courant.
 *
 * `community` (090, Vous suit seulement) : la liste réduite à une communauté du bloc « Communautés
 * de vos followers ». Un changement de filtre repart de la première page et annule la requête en
 * vol (clics rapides) ; le curseur rendu par la route porte le filtre.
 *
 * `networks` (filtrer par plateforme, 18/12, tous les onglets) : de même, un changement repart de la
 * première page. Une page filtrée peut revenir courte ou vide avec une suite : la suite est demandée d'elle-même
 * tant que la liste a moins de `FILTERED_MIN_ITEMS` lignes, `FILTERED_AUTO_PAGES` fois au plus.
 */
const FILTERED_MIN_ITEMS = 20;
const FILTERED_AUTO_PAGES = 5;

export type MyNetworkListState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: MyNetworkItem[];
  nextCursor: string | null;
  /** Première page d'À suivre seulement. */
  unlinked: MyNetworkUnlinkedBlock[];
  linked: MyNetworkResponse['linked'];
  /** Première page en échec. */
  code: ErrorCode | null;
  loadingMore: boolean;
  /** Page suivante en échec : la liste reste, « Réessayer » en bas. */
  moreCode: ErrorCode | null;
  /** Première page telle que reçue (onglet d'arrivée, point « nouveaux contacts »). */
  firstPage: MyNetworkResponse | null;
};

const EMPTY: MyNetworkListState = {
  status: 'idle',
  items: [],
  nextCursor: null,
  unlinked: [],
  linked: { bluesky: false, mastodon: false },
  code: null,
  loadingMore: false,
  moreCode: null,
  firstPage: null,
};

function pageUrl(tab: MyNetworkTab, cursor: string | null, community: number | null, sub: string | null = null, networks: string | null = null): string {
  const params = new URLSearchParams({ tab });
  // Filtrer par plateforme (18/12) : `networks=twitter,mastodon` (les virgules restent lisibles).
  if (networks) params.set('networks', networks);
  if (community !== null) params.set('community', String(community));
  // DK5 (06/11) : une sous-communauté de la communauté (122), desktop seulement.
  if (community !== null && sub) params.set('sub', sub);
  if (cursor) params.set('cursor', cursor);
  // À suivre : une page = un lot de suivi (« Tout sélectionner », 100). Autres onglets : 50 par défaut.
  if (tab === 'to_follow') params.set('limit', String(FOLLOW_BATCH_SIZE));
  return `/api/my_network?${params}`.replace(/%2C/g, ',');
}

export function useMyNetworkList(
  tab: MyNetworkTab | null,
  community: number | null = null,
  sub: string | null = null,
  networks: NetworkSelection<RelationsFilterNetwork> = null,
) {
  const [state, setState] = useState<MyNetworkListState>(EMPTY);
  const requestRef = useRef(0);
  // Requêtes en vol : annulées par la suivante (changement de filtre, d'onglet) et au démontage.
  const firstController = useRef<AbortController | null>(null);
  const moreController = useRef<AbortController | null>(null);
  const filter = tab === 'followers' ? community : null;
  const subFilter = filter !== null ? sub : null;
  const networksFilter = networksParam(networks);
  /** Pages demandées d'elles-mêmes depuis la première (liste filtrée trop courte). */
  const autoPages = useRef(0);

  const abortInFlight = useCallback(() => {
    firstController.current?.abort();
    moreController.current?.abort();
    firstController.current = null;
    moreController.current = null;
  }, []);

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    abortInFlight();
    if (!tab) {
      setState(EMPTY);
      return;
    }
    // On garde les lignes pendant un rechargement (fin de job) : pas de squelette qui clignote.
    setState((previous) => ({ ...previous, status: previous.status === 'ready' ? 'ready' : 'loading', code: null }));
    const controller = new AbortController();
    firstController.current = controller;
    autoPages.current = 0;
    const result = await apiRequest<MyNetworkResponse>(pageUrl(tab, null, filter, subFilter, networksFilter), { cache: 'no-store', signal: controller.signal });
    if (request !== requestRef.current) return;
    if (!result.ok) {
      setState({ ...EMPTY, status: 'error', code: result.code });
      return;
    }
    const page = result.data;
    setState({
      status: 'ready',
      // Une ligne qu'on ne sait pas nommer n'est pas affichée (hasDisplayName).
      items: page.items.filter(hasDisplayName),
      nextCursor: page.nextCursor,
      unlinked: (page.unlinked ?? []).map((block) => ({ ...block, preview: block.preview.filter(hasDisplayName) })),
      linked: page.linked,
      code: null,
      loadingMore: false,
      moreCode: null,
      firstPage: page,
    });
  }, [tab, filter, subFilter, networksFilter, abortInFlight]);

  const loadMore = useCallback(async () => {
    if (!tab) return;
    const current = state;
    if (current.status !== 'ready' || !current.nextCursor || current.loadingMore) return;
    const request = requestRef.current;
    setState((previous) => ({ ...previous, loadingMore: true, moreCode: null }));
    const controller = new AbortController();
    moreController.current = controller;
    const result = await apiRequest<MyNetworkResponse>(pageUrl(tab, current.nextCursor, filter, subFilter, networksFilter), {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (request !== requestRef.current) return;
    if (!result.ok) {
      setState((previous) => ({ ...previous, loadingMore: false, moreCode: result.code }));
      return;
    }
    // Une ligne déjà affichée (liste rechargée entre-temps) n'est pas dupliquée.
    setState((previous) => {
      const seen = new Set(previous.items.map((item) => item.id));
      return {
        ...previous,
        items: [...previous.items, ...result.data.items.filter((item) => !seen.has(item.id) && hasDisplayName(item))],
        nextCursor: result.data.nextCursor,
        loadingMore: false,
      };
    });
  }, [tab, filter, subFilter, networksFilter, state]);

  // Une liste filtrée par plateforme trop courte (18/12) : la suite, d'elle-même, quelques fois.
  useEffect(() => {
    if (!networksFilter || state.status !== 'ready' || state.loadingMore || state.moreCode || !state.nextCursor) return;
    if (state.items.length >= FILTERED_MIN_ITEMS || autoPages.current >= FILTERED_AUTO_PAGES) return;
    autoPages.current += 1;
    void loadMore();
  }, [networksFilter, state.status, state.loadingMore, state.moreCode, state.nextCursor, state.items.length, loadMore]);

  useEffect(() => {
    setState(EMPTY);
    void reload();
  }, [reload]);

  useEffect(() => abortInFlight, [abortInFlight]);

  return { ...state, reload, loadMore };
}
