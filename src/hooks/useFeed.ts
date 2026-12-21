'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFeedCache } from '@/components/v3/FeedCacheProvider';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedPost, FeedResponse } from '@/lib/types/feed';
import { apiRequest } from '@/lib/v3/apiRequest';
import { withoutReportedPosts } from '@/lib/v3/feedReport';
import { FEED_POLL_INTERVAL_MS, countAddedPosts, countNewPosts, feedListKey, feedRequestUrl, type FeedPill } from '@/lib/v3/feedScreen';
import type { FeedFilterNetwork, NetworkSelection } from '@/lib/v3/networkFilter';

/**
 * Le fil d'une pastille — GET /api/contents/feed (contrat : NOTE_feeds_F6_2026-10-06.md). 200
 * posts au plus, pas de pagination, pas de cache navigateur (rien en localStorage).
 *
 * - Changement de pastille : squelette, puis la liste. Une réponse arrivée après un autre
 *   changement est ignorée (numéro de requête).
 * - Retour d'un autre onglet dans les 15 min (F12, `restored`) : la liste gardée par la mémoire de
 *   Feeds (`useFeedCache`, layout de `/app`) s'affiche sans squelette, puis la relecture discrète
 *   part aussitôt (même règle que celle des 5 min ci-dessous).
 * - Lecture en échec : s'il y a une liste connue pour cette pastille (mémoire de Feeds, vidée au-delà
 *   de 15 min d'absence), on la garde et `refreshFailed` déclenche le bandeau « pas à jour » ; sinon `code`.
 * - Nouveaux posts : la route est relue au rythme du classement (toutes les 5 min), onglet du
 *   navigateur visible seulement, et au retour sur l'onglet si la dernière lecture a plus de
 *   5 min. Des posts plus récents que ceux affichés → ils attendent (`newCount`, `showNewPosts`) :
 *   la liste ne bouge pas sous le doigt. Aucun → seul `meta` est mis à jour (âge du classement,
 *   compteur des 48 h). Limite de la route : 120 / 5 min.
 * - `updatePost` : état d'un ♡ ou d'un ↻ posé à l'écran (useFeedActions), aussi sur la liste en
 *   attente.
 * - `removePost` : un post signalé (et son jumeau) retiré de l'écran dès la réponse de la route.
 * - Après un suivi (05/11), « Mes abonnements » est relu en comparant POST PAR POST, pas par
 *   date (`countAddedPosts`) : les posts de la personne suivie, souvent plus anciens que le premier
 *   affiché, attendent derrière le même bandeau « N nouveaux posts ». `refreshAfterFollow` (suivi
 *   depuis le feed) ; au retour d'un autre onglet après un suivi fait ailleurs, la mémoire de Feeds
 *   le dit (`followsChanged`).
 */
export type FeedState = {
  /** La liste à laquelle cet état appartient (`feedListKey` : pastille et interrupteur « Vérifiés ») ; '' avant la première lecture. */
  pillKey: string;
  response: FeedResponse | null;
  loading: boolean;
  /** Échec de la dernière lecture (à afficher s'il n'y a pas de liste). */
  code: ErrorCode | null;
  /** La liste affichée est gardée faute de mieux : la dernière lecture a échoué. */
  refreshFailed: boolean;
  /** Relecture qui apporte des posts plus récents, en attente d'un tap. */
  pending: FeedResponse | null;
  newCount: number;
};

const EMPTY: FeedState = { pillKey: '', response: null, loading: true, code: null, refreshFailed: false, pending: null, newCount: 0 };

function mapPost(response: FeedResponse | null, uri: string, update: (post: FeedPost) => FeedPost): FeedResponse | null {
  if (!response || !response.posts.some((post) => post.uri === uri)) return response;
  return { ...response, posts: response.posts.map((post) => (post.uri === uri ? update(post) : post)) };
}

function dropPost(response: FeedResponse | null, uri: string): FeedResponse | null {
  if (!response) return response;
  const posts = withoutReportedPosts(response.posts, new Set([uri]));
  return posts.length === response.posts.length ? response : { ...response, posts };
}

export function useFeed(
  pill: FeedPill,
  restored: FeedResponse | null = null,
  options: { positions?: boolean; verified?: boolean; networks?: NetworkSelection<FeedFilterNetwork> } = {},
) {
  /** Desktop (DK4) : la place des auteurs sur la carte, servie avec les posts (`positions=1`). */
  const positions = options.positions === true;
  /** L'interrupteur « Vérifiés » (08/12) : une autre liste, filtrée par le service (`verified=1`). */
  const verified = options.verified === true;
  /** Les plateformes cochées (17/12) : une autre liste encore, filtrée par le service (`networks=`). */
  const networks = options.networks ?? null;
  const key = feedListKey(pill, verified, networks);
  /** « Mes abonnements », filtré ou non : relu post par post après un suivi. */
  const personal = pill.kind === 'personal';
  const [state, setState] = useState<FeedState>(() =>
    restored ? { ...EMPTY, pillKey: key, response: restored, loading: false } : EMPTY,
  );
  /** La pastille ouverte sur une liste gardée (F12) : relue discrètement, pas rechargée. */
  const restoredKey = useRef<string | null>(restored ? key : null);
  const requestRef = useRef(0);
  const lastReadAt = useRef(0);
  /** Dernière liste connue par pastille : la mémoire de Feeds (F12), gardée d'un onglet à l'autre. */
  const cache = useFeedCache();
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
    if (state.pillKey && state.response && state.response.posts.length > 0) cache.lists.set(state.pillKey, state.response);
  }, [state, cache]);

  const read = useCallback(async () => {
    lastReadAt.current = Date.now();
    return apiRequest<FeedResponse>(feedRequestUrl(pill, { positions, verified, networks }), { cache: 'no-store' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` résume la pastille et le filtre.
  }, [key, positions]);

  /** Lecture qui remplace la liste : ouverture d'une pastille, « Réessayer ». */
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setState((previous) => ({ ...(previous.pillKey === key ? previous : EMPTY), pillKey: key, loading: true, code: null, pending: null, newCount: 0 }));
    const result = await read();
    if (request !== requestRef.current) return;
    if (result.ok) {
      setState({ pillKey: key, response: result.data, loading: false, code: null, refreshFailed: false, pending: null, newCount: 0 });
      return;
    }
    const kept = cache.lists.get(key) ?? null;
    setState({ pillKey: key, response: kept, loading: false, code: result.code, refreshFailed: kept !== null, pending: null, newCount: 0 });
  }, [read, key, cache]);

  useEffect(() => {
    // Une lecture complète de « Mes abonnements » a tout : plus rien à comparer post par post.
    if (personal && !state.loading && state.response && !state.refreshFailed) cache.followsChanged = false;
  }, [personal, state.loading, state.response, state.refreshFailed, cache]);

  /**
   * Relecture discrète : ne touche pas à la liste affichée. `added` (après un suivi) : compte les
   * posts absents de l'écran, quelle que soit leur date, au lieu des seuls plus récents. Rend le
   * nombre de posts mis en attente.
   */
  const check = useCallback(async (mode: 'newer' | 'added' = 'newer'): Promise<number> => {
    const current = stateRef.current;
    if (current.loading || current.pillKey !== key) return 0;
    if (!current.response) {
      void load();
      return 0;
    }
    const request = requestRef.current;
    const result = await read();
    if (request !== requestRef.current) return 0;
    if (!result.ok) {
      setState((previous) => ({ ...previous, code: result.code, refreshFailed: true }));
      return 0;
    }
    const fresh = result.data;
    const count = mode === 'added' ? countAddedPosts : countNewPosts;
    const shownNow = stateRef.current.response;
    const waiting = shownNow ? count(shownNow.posts, fresh.posts) : 0;
    setState((previous) => {
      if (!previous.response) return previous;
      const shown = previous.response;
      const newCount = count(shown.posts, fresh.posts);
      // Desktop (DK4) : les places relues (un consentement retiré éteint son point à la relecture).
      const places = fresh.positions === undefined ? {} : { positions: fresh.positions ?? shown.positions ?? null };
      if (newCount > 0) {
        return { ...previous, response: { ...shown, ...places, meta: { ...shown.meta, windowPosts: fresh.meta.windowPosts } }, code: null, refreshFailed: false, pending: fresh, newCount };
      }
      // Ce qui est servi a changé de nature (le Global remplaçait « Mes abonnements », ou
      // l'inverse) sans post plus récent, ou la liste était vide : on prend la nouvelle réponse.
      if (fresh.meta.served !== shown.meta.served || shown.posts.length === 0) {
        return { pillKey: previous.pillKey, response: fresh, loading: false, code: null, refreshFailed: false, pending: null, newCount: 0 };
      }
      return { ...previous, response: { ...shown, ...places, meta: fresh.meta }, code: null, refreshFailed: false, pending: null, newCount: 0 };
    });
    if (mode === 'added' && personal) cache.followsChanged = false;
    return waiting;
  }, [read, load, key, personal, cache]);

  // Ouverture de la pastille : la liste gardée (F12) est relue sans squelette ; sinon, chargée.
  useEffect(() => {
    if (restoredKey.current === key) {
      void check(personal && cache.followsChanged ? 'added' : 'newer');
      return;
    }
    restoredKey.current = null;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cache.followsChanged` se lit à l'ouverture seulement.
  }, [load, check, key]);

  // Rythme du classement, onglet visible seulement.
  useEffect(() => {
    const due = () => document.visibilityState === 'visible' && Date.now() - lastReadAt.current >= FEED_POLL_INTERVAL_MS - 1000;
    const tick = () => {
      if (due()) void check();
    };
    const interval = window.setInterval(tick, FEED_POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [check]);

  /** Tap sur « N nouveaux posts » : la liste en attente remplace celle affichée. */
  const showNewPosts = useCallback(() => {
    setState((previous) => (previous.pending ? { ...previous, response: previous.pending, pending: null, newCount: 0 } : previous));
  }, []);

  const updatePost = useCallback((uri: string, update: (post: FeedPost) => FeedPost) => {
    setState((previous) => {
      const response = mapPost(previous.response, uri, update);
      const pending = mapPost(previous.pending, uri, update);
      return response === previous.response && pending === previous.pending ? previous : { ...previous, response, pending };
    });
  }, []);

  /**
   * Un post que la personne vient de signaler (F15 C2a) sort de l'écran sans attendre la relecture,
   * son jumeau avec lui : de la liste affichée, de celle en attente et des listes gardées en secours.
   */
  const removePost = useCallback((uri: string) => {
    for (const [pill, response] of cache.lists) {
      const kept = dropPost(response, uri);
      if (kept && kept !== response) cache.lists.set(pill, kept);
    }
    setState((previous) => {
      const response = dropPost(previous.response, uri);
      const pending = dropPost(previous.pending, uri);
      if (response === previous.response && pending === previous.pending) return previous;
      // Le bandeau « N nouveaux posts » ne compte pas un post qui vient d'être retiré.
      const newCount = response && pending ? countNewPosts(response.posts, pending.posts) : 0;
      return { ...previous, response, pending: newCount > 0 ? pending : null, newCount };
    });
  }, [cache]);

  // Entre le changement de pastille et sa première lecture, l'état est encore celui de l'ancienne :
  // on ne le montre pas sous la nouvelle.
  const view = state.pillKey === key ? state : EMPTY;
  /** Après un suivi lancé depuis le feed : « Mes abonnements » relu post par post (0 sur une autre pastille). */
  const refreshAfterFollow = useCallback(() => (personal ? check('added') : Promise.resolve(0)), [personal, check]);
  return { ...view, reload: load, showNewPosts, updatePost, removePost, refreshAfterFollow };
}
