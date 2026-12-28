'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isDesktopNow } from '@/hooks/useIsDesktop';
import type { ErrorCode } from '@/lib/client-errors';
import type { SearchResponse } from '@/lib/types/search';
import { apiRequest } from '@/lib/v3/apiRequest';
import {
  SEARCH_DEBOUNCE_MS,
  appendSearchPage,
  effectiveSearchQuery,
  isSearchMemoryFresh,
  searchMemoryLeftAt,
  pruneSearchCache,
  searchCacheKey,
  searchListFor,
  searchRequestUrl,
  type SearchFilter,
} from '@/lib/v3/searchScreen';
import { trackUmami } from '@/lib/v3/umami';

/**
 * L'écran de recherche : GET /api/search (contrat dans src/lib/types/search.ts).
 *
 * - `input` : ce qui est tapé. `query` : ce qui est envoyé — rien sous trois caractères, et
 *   SEARCH_DEBOUNCE_MS après la dernière frappe (un champ vidé s'applique tout de suite).
 * - `filter` : le filtre coché, ou null (« Tous »), avec une saisie (`searchListFor`). Vider le champ
 *   décoche le filtre.
 * - **Champ vide : la page de découverte** (07/12, `useSearchHome`) — `home` vrai, rien n'est lu ici.
 *   « Tout voir › » d'« À découvrir » (`seeAll`) : la liste « Pertinent pour vous » à champ vide, 20 au
 *   plus, comme la route la rend ; `closeSeeAll()` ramène à la page, vider le champ aussi. « Tous » à
 *   champ vide n'est plus demandé (sa graine et son plafond restent dans la base, au nettoyage).
 * - `loadMore()` demande la suite d'une liste qui en a une (`nextCursor`, « Tous » à champ vide
 *   seulement côté route : plus aucune depuis la page de découverte) ; `loadingMore`, `moreCode`.
 * - Mémoire des réponses : la liste de « Tout voir » et chaque filtre de la saisie
 *   en cours ; revenir sur une liste déjà lue ne rappelle pas le serveur. Une erreur n'est jamais
 *   gardée.
 * - **La recherche survit à un aller-retour dans l'app** (`memory`, variable du module) : saisie,
 *   filtre, réponses et position de défilement, dix minutes après la sortie de l'écran (04/12 ;
 *   avant : après la dernière frappe ou le dernier défilement). Un rechargement de la page
 *   repart de zéro ; rien n'est écrit dans un stockage (la saisie, ce sont des noms).
 * - `stale` : pendant un appel, la dernière liste affichée (la saisie change, la liste reste
 *   lisible au lieu de clignoter).
 * - `reload()` : oublie les réponses et relit (après un job de follow : les statuts ont changé).
 * - Umami `search_query` à chaque réponse du serveur pour une saisie : sa longueur, jamais le texte.
 * - Desktop (DK7) : chaque page arrive avec la place de ses comptes sur la carte (`positions=1`,
 *   décidé à l'appel par la largeur de la fenêtre) ; sur mobile, rien de plus n'est demandé.
 */
export type SearchView =
  | { status: 'loading'; stale: SearchResponse | null }
  | { status: 'ready'; data: SearchResponse }
  | { status: 'error'; code: ErrorCode };

type SearchMemory = {
  savedAt: number;
  input: string;
  query: string;
  filter: SearchFilter | null;
  seeAll: boolean;
  cache: Map<string, SearchResponse>;
  scrollTop: number;
};

let memory: SearchMemory | null = null;

/**
 * Oublie la recherche gardée. Appelée quand « Visibilité sur le graphe » change (28/12) : une réponse d'avant
 * redirait « aucun résultat » à qui vient de se rendre visible et cherche de nouveau son nom.
 */
export function forgetSearch(): void {
  memory = null;
}

function recall(): SearchMemory | null {
  if (memory && !isSearchMemoryFresh(memory.savedAt, Date.now())) memory = null;
  return memory;
}

export function useSearch() {
  // Lu une fois, au montage : la recherche d'avant si elle est encore fraîche.
  const [restored] = useState(recall);
  const [filter, setFilter] = useState<SearchFilter | null>(restored?.filter ?? null);
  const [input, setInput] = useState(restored?.input ?? '');
  const [seeAll, setSeeAll] = useState(restored?.seeAll ?? false);
  const [query, setQuery] = useState(restored?.query ?? '');
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ key: string; attempt: number; code: ErrorCode } | null>(null);
  const quotaTracked = useRef(false);
  // Les réponses vivent dans une ref ; `version` fait relire l'écran quand elles changent.
  const cache = useRef(restored?.cache ?? new Map<string, SearchResponse>());
  const shown = useRef<SearchResponse | null>(null);
  const scrollTop = useRef(restored?.scrollTop ?? 0);
  const [, setVersion] = useState(0);

  useEffect(() => {
    const next = effectiveSearchQuery(input);
    if (next === query) return;
    const timer = window.setTimeout(
      () => {
        setQuery(next);
        if (next === '') {
          setFilter(null);
          // Vider le champ ramène à la page de découverte (pas à la liste de « Tout voir »).
          setSeeAll(false);
        }
      },
      next === '' ? 0 : SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [input, query]);

  // Champ vide : la page (rien à lire ici), ou « Tout voir » = « Pertinent pour vous ».
  const home = query === '' && !seeAll;
  const list = query === '' ? 'relevant' : searchListFor(query, filter);
  const key = searchCacheKey(list, query);

  const remember = useCallback(() => {
    memory = { savedAt: Date.now(), input, query, filter, seeAll, cache: cache.current, scrollTop: scrollTop.current };
  }, [input, query, filter, seeAll]);
  useEffect(remember, [remember]);
  // Quitter l'écran date la mémoire : les dix minutes partent de là (04/12).
  useEffect(
    () => () => {
      memory = searchMemoryLeftAt(memory, Date.now());
    },
    [],
  );

  useEffect(() => {
    if (home || cache.current.has(key)) return;
    let cancelled = false;
    void apiRequest<SearchResponse>(searchRequestUrl(list, query, null, { positions: isDesktopNow() }), { cache: 'no-store' }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        // Le quota atteint : mesuré une fois par écran (chaque saisie suivante le reçoit aussi).
        if (result.code === 'ERR_SEARCH_DAILY_QUOTA' && !quotaTracked.current) {
          quotaTracked.current = true;
          trackUmami('search_quota_search_reached');
        }
        setFailure({ key, attempt, code: result.code });
        return;
      }
      pruneSearchCache(cache.current, query);
      cache.current.set(key, result.data);
      if (query !== '') {
        const length = [...query].length;
        trackUmami('search_query', { length, results: result.data.accounts.length, list });
        // Ni compte ni communauté : la saisie ne trouve rien. `search_no_result` porte la saisie (Fanny, 18/12),
        // 64 caractères au plus ; le seul événement qui la porte (le relais /api/op la refuse ailleurs).
        if (result.data.accounts.length === 0 && result.data.communities.length === 0) {
          trackUmami('search_no_result', { list, length, query: [...query].slice(0, 64).join('') });
        }
      }
      setVersion((version) => version + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [home, key, list, query, attempt]);

  const data = cache.current.get(key) ?? null;
  useEffect(() => {
    if (data) shown.current = data;
  }, [data]);

  const view: SearchView = data
    ? { status: 'ready', data }
    : failure && failure.key === key && failure.attempt === attempt
      ? { status: 'error', code: failure.code }
      : { status: 'loading', stale: shown.current };

  // La suite de la liste affichée. Un seul appel à la fois ; une page qui revient après que la
  // liste a été relue (`reload`) est jetée.
  const [more, setMore] = useState<{ key: string; code: ErrorCode | null } | null>(null);
  const loadingMoreRef = useRef(false);
  const loadMore = useCallback(() => {
    const current = cache.current.get(key);
    if (!current?.nextCursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setMore({ key, code: null });
    void apiRequest<SearchResponse>(searchRequestUrl(list, query, current.nextCursor, { positions: isDesktopNow() }), { cache: 'no-store' }).then((result) => {
      loadingMoreRef.current = false;
      if (cache.current.get(key) !== current) {
        setMore(null);
        return;
      }
      if (!result.ok) {
        setMore({ key, code: result.code });
        return;
      }
      cache.current.set(key, appendSearchPage(current, result.data));
      setMore(null);
      setVersion((version) => version + 1);
    });
  }, [key, list, query]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const reload = useCallback(() => {
    cache.current.clear();
    setAttempt((value) => value + 1);
  }, []);
  const clear = useCallback(() => setInput(''), []);
  const openSeeAll = useCallback(() => setSeeAll(true), []);
  const closeSeeAll = useCallback(() => setSeeAll(false), []);
  /** La position de défilement de l'écran, gardée avec la recherche. */
  const rememberScroll = useCallback(
    (top: number) => {
      scrollTop.current = top;
      remember();
    },
    [remember],
  );

  return {
    /** Champ vide, sans « Tout voir » : la page de découverte s'affiche (`useSearchHome`). */
    home,
    /** « Tout voir › » ouvert, champ vide : la liste « Pertinent pour vous », un retour à la page. */
    seeAll: query === '' && seeAll,
    openSeeAll,
    closeSeeAll,
    list,
    filter,
    setFilter,
    input,
    setInput,
    clear,
    query,
    view,
    retry,
    reload,
    loadMore,
    /** Une page de plus est en cours de lecture pour la liste affichée. */
    loadingMore: more !== null && more.key === key && more.code === null,
    /** Le code de la dernière page en échec ; `loadMore()` réessaie. */
    moreCode: more !== null && more.key === key ? more.code : null,
    /** Une recherche retrouvée au montage : pas de focus (le clavier couvrirait les résultats). */
    // La page de découverte défilée compte aussi : on y revient où on était, sans clavier.
    restored: restored !== null && (restored.input !== '' || restored.seeAll || restored.scrollTop > 0),
    restoredScrollTop: restored?.scrollTop ?? 0,
    rememberScroll,
  };
}
