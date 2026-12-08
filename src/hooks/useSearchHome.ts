'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { isDesktopNow } from '@/hooks/useIsDesktop';
import type { ErrorCode } from '@/lib/client-errors';
import { MAP_CLUSTERS_REVISION, MAP_COMMUNITIES_REVISION, type GraphMapClustersResponse, type GraphMapCommunitiesResponse, type GraphMapMeResponse } from '@/lib/types/graphMap';
import type { SearchCommunity, SearchResponse } from '@/lib/types/search';
import { apiRequest } from '@/lib/v3/apiRequest';
import {
  SEARCH_HOME_ROWS,
  appendSearchPage,
  isSearchMemoryFresh,
  searchHomeCommunities,
  searchHomeCommunityData,
  searchHomeSections,
  searchMemoryLeftAt,
  searchRequestUrl,
  type SearchHomeCommunityData,
  type SearchHomeSections,
  type SearchHomeStatus,
} from '@/lib/v3/searchScreen';

/**
 * La page du champ vide de la recherche (Fanny, 07/12 ; cadrage
 * `CADRAGE_recherche_champ_vide_2026-12-07.md`, dossier de travail) : ce qu'elle lit, et quand.
 *
 * - « Votre communauté » : ma communauté de GET /api/graph/v3/map/me (mon nœud X, sinon 132), ses
 *   sous-communautés et leurs tailles par les routes publiques de la carte (`communities`, `map/clusters`,
 *   gardées une heure par le navigateur, souvent déjà lues par la carte) ; les noms, du catalogue de l'onglet.
 *   Les tailles illisibles : des cartes sans chiffre. `map/me` illisible : la section n'est pas là, sans erreur
 *   affichée et sans repli (ce n'est pas « pas de communauté »).
 * - « À découvrir » : GET /api/search?list=relevant&limit=3 à champ vide (la route le sert, sans compter dans
 *   le quota des recherches) ; illisible : la carte d'erreur à sa place, « Réessayer ».
 * - « Les plus suivis » : list=popular&limit=3, lue seulement quand une des deux sections est vide.
 * - Desktop (DK7) : chaque liste arrive avec la place de ses comptes (`positions=1`), pour allumer la
 *   balise de la ligne survolée.
 * - **La page se garde dix minutes après la sortie de l'écran**, comme la recherche (`useSearch`) : en
 *   mémoire du module, jamais dans un stockage. `reload()` (après un suivi) relit les deux listes de comptes.
 */

type HomeMemory = {
  savedAt: number;
  relevant: SearchResponse | null;
  popular: SearchResponse | null;
  /** undefined : pas encore lue ; null : pas de communauté. */
  community: SearchHomeCommunityData | null | undefined;
};

let memory: HomeMemory | null = null;

function recall(): HomeMemory | null {
  if (memory && !isSearchMemoryFresh(memory.savedAt, Date.now())) memory = null;
  return memory;
}

type Failure = { attempt: number; code: ErrorCode };

export type SearchHome = {
  sections: SearchHomeSections;
  /** Les cartes de « Votre communauté » (la communauté d'abord) ; vide tant qu'elle n'est pas montrée. */
  communities: SearchCommunity[];
  discover: { status: SearchHomeStatus; data: SearchResponse | null; code: ErrorCode | null };
  popular: { status: SearchHomeStatus; data: SearchResponse | null; code: ErrorCode | null };
  /** Ce que la carte desktop peut allumer : les comptes des deux listes, avec leurs places. */
  mapResponse: SearchResponse | null;
  retry: () => void;
  reload: () => void;
};

function listStatus(data: SearchResponse | null, failure: Failure | null, attempt: number): SearchHomeStatus {
  if (data) return data.accounts.length > 0 ? 'shown' : 'empty';
  return failure && failure.attempt === attempt ? 'error' : 'loading';
}

/** `enabled` : la page est affichée (champ vide, pas « Tout voir ») ; sinon rien n'est lu. */
export function useSearchHome(enabled: boolean): SearchHome {
  const catalog = useCommunities();
  const [restored] = useState(recall);
  const [relevant, setRelevant] = useState<SearchResponse | null>(restored?.relevant ?? null);
  const [popular, setPopular] = useState<SearchResponse | null>(restored?.popular ?? null);
  const [community, setCommunity] = useState<SearchHomeCommunityData | null | undefined>(restored?.community);
  const [attempt, setAttempt] = useState(0);
  const [relevantFailure, setRelevantFailure] = useState<Failure | null>(null);
  const [popularFailure, setPopularFailure] = useState<Failure | null>(null);
  const [communityFailed, setCommunityFailed] = useState(false);

  useEffect(() => {
    memory = { savedAt: Date.now(), relevant, popular, community };
  }, [relevant, popular, community]);
  // Quitter l'écran date la mémoire : les dix minutes partent de là (comme `useSearch`).
  useEffect(
    () => () => {
      memory = searchMemoryLeftAt(memory, Date.now());
    },
    [],
  );

  // « À découvrir ».
  useEffect(() => {
    if (!enabled || relevant) return;
    let cancelled = false;
    void apiRequest<SearchResponse>(searchRequestUrl('relevant', '', null, { limit: SEARCH_HOME_ROWS, positions: isDesktopNow() }), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      if (result.ok) setRelevant(result.data);
      else setRelevantFailure({ attempt, code: result.code });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, relevant, attempt]);

  // « Votre communauté » : ma position, puis les tailles (publiques, jamais bloquantes).
  const version = catalog.version;
  const hasRef = useRef(catalog.has);
  hasRef.current = catalog.has;
  useEffect(() => {
    if (!enabled || community !== undefined) return;
    if (version === null) {
      setCommunityFailed(true);
      return;
    }
    let cancelled = false;
    void Promise.all([
      apiRequest<GraphMapMeResponse>(`/api/graph/v3/map/me?v=${version}`),
      apiRequest<GraphMapCommunitiesResponse>(`/api/graph/v3/communities?v=${version}&r=${MAP_COMMUNITIES_REVISION}`),
      apiRequest<GraphMapClustersResponse>(`/api/graph/v3/map/clusters?v=${version}&r=${MAP_CLUSTERS_REVISION}`),
    ]).then(([me, sizes, clusters]) => {
      if (cancelled) return;
      if (!me.ok) {
        setCommunityFailed(true);
        return;
      }
      setCommunity(searchHomeCommunityData(me.data, hasRef.current, sizes.ok ? sizes.data : null, clusters.ok ? clusters.data : null));
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, community, version, attempt]);

  const communities = useMemo(() => (community ? searchHomeCommunities(community, catalog) : []), [community, catalog]);
  const communityStatus: SearchHomeStatus = community === undefined ? (communityFailed ? 'error' : 'loading') : communities.length > 0 ? 'shown' : 'empty';
  const discoverStatus = listStatus(relevant, relevantFailure, attempt);
  const sections = searchHomeSections({ community: communityStatus, discover: discoverStatus });

  // « Les plus suivis » : seulement quand une section n'a rien à montrer.
  useEffect(() => {
    if (!enabled || !sections.popular || popular) return;
    let cancelled = false;
    void apiRequest<SearchResponse>(searchRequestUrl('popular', '', null, { limit: SEARCH_HOME_ROWS, positions: isDesktopNow() }), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      if (result.ok) setPopular(result.data);
      else setPopularFailure({ attempt, code: result.code });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, sections.popular, popular, attempt]);

  const retry = useCallback(() => {
    setCommunityFailed(false);
    setAttempt((value) => value + 1);
  }, []);
  // Après un suivi : un compte suivi sort d'« À découvrir » ; la communauté ne change pas.
  const reload = useCallback(() => {
    setRelevant(null);
    setPopular(null);
    setAttempt((value) => value + 1);
  }, []);

  const shownPopular = sections.popular ? popular : null;
  const mapResponse = relevant && shownPopular ? appendSearchPage(relevant, shownPopular) : (relevant ?? shownPopular);

  return {
    sections,
    communities: sections.community ? communities : [],
    discover: { status: discoverStatus, data: relevant, code: discoverStatus === 'error' ? (relevantFailure?.code ?? null) : null },
    popular: (() => {
      const status = listStatus(popular, popularFailure, attempt);
      return { status, data: popular, code: status === 'error' ? (popularFailure?.code ?? null) : null };
    })(),
    mapResponse,
    retry,
    reload,
  };
}
