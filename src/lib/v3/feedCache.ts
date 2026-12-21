import type { FeedCommunitiesResponse, FeedResponse } from '@/lib/types/feed'
import { feedListKey, type FeedPill } from './feedScreen'
import type { FeedFilterNetwork, NetworkSelection } from './networkFilter'

/**
 * F12 — retrouver son feed en revenant d'un autre onglet (07/10 et 05/11).
 *
 * Une mémoire, en mémoire seulement (rien dans localStorage : un rechargement repart de zéro),
 * tenue par le layout de `/app` (`FeedCacheProvider`) : la dernière liste de chaque pastille, et au
 * départ de l'écran la pastille regardée, la position de défilement et l'heure. Revenu dans les
 * 15 min : la pastille quittée, au même endroit, sans squelette, puis une relecture aussitôt. Au-delà :
 * tout est vidé et l'écran s'ouvre comme avant (« Mes abonnements », en haut). Une autre personne :
 * une mémoire neuve, jamais le feed d'une autre.
 */
export const FEED_CACHE_MAX_AGE_MS = 15 * 60 * 1000

/** Ce que l'écran laisse en partant (`recordFeedDeparture`). */
export type FeedDeparture = {
  pill: FeedPill
  /** L'interrupteur « Vérifiés » (08/12) : gardé avec la pastille, 15 min ; un rechargement l'éteint. */
  verified: boolean
  leftAt: number
  /** Position de défilement de `<main>` au départ. */
  scrollTop: number
  /** Umami : la liste dont le bout a déjà été compté (`useFeedEnd`), pour ne pas le recompter. */
  endReached: string | null
  /** Umami : la profondeur déjà envoyée pour cette liste (`useListDepth`). */
  depth: { listKey: string; max: number } | null
}

export type FeedCache = {
  viewerId: string | null
  /** La dernière liste affichée de chaque pastille, filtrée ou non (`feedListKey`) ; aussi le secours d'une lecture en échec. */
  lists: Map<string, FeedResponse>
  /** Les pastilles des communautés (`GET /api/contents/communities`), pour ne pas les voir arriver après coup. */
  communities: FeedCommunitiesResponse | null
  departure: FeedDeparture | null
  /** Une position à remettre après la navigation (Next.js peut ramener le haut de l'écran en vue). */
  pendingScroll: { main: HTMLElement; top: number } | null
  /**
   * Un suivi a fini (n'importe où dans l'app, `useFollowJob`) depuis la dernière lecture de « Mes
   * abonnements » : la liste gardée n'a pas les posts de la personne suivie. Au retour, la relecture
   * compare par post et non par date (`countAddedPosts`) ; effacé par une lecture de « Mes abonnements ».
   */
  followsChanged: boolean
}

export function createFeedCache(viewerId: string | null): FeedCache {
  return { viewerId, lists: new Map(), communities: null, departure: null, pendingScroll: null, followsChanged: false }
}

/** La mémoire de cette personne : la même tant que c'est elle, une neuve sinon (ou sans personne). */
export function feedCacheFor(cache: FeedCache | null, viewerId: string | null): FeedCache {
  if (cache && viewerId !== null && cache.viewerId === viewerId) return cache
  return createFeedCache(viewerId)
}

/** Parti il y a moins de 15 min (15 min pile : périmé). Une horloge qui recule ne garde rien. */
export function feedCacheIsFresh(leftAt: number, now: number): boolean {
  const age = now - leftAt
  return age >= 0 && age < FEED_CACHE_MAX_AGE_MS
}

export function clearFeedCache(cache: FeedCache): void {
  cache.lists.clear()
  cache.communities = null
  cache.departure = null
  cache.pendingScroll = null
}

/** L'arrivée sur l'écran : ce qu'on reprend de la mémoire. */
export type FeedArrival = {
  pill: FeedPill
  /** L'interrupteur « Vérifiés » laissé allumé (08/12). */
  verified: boolean
  /** La liste gardée de cette pastille, affichée sans squelette ; null : lecture comme d'habitude. */
  response: FeedResponse | null
  scrollTop: number
  endReached: string | null
  depth: { listKey: string; max: number } | null
}

/**
 * À l'arrivée sur l'écran. Rien de gardé, ou gardé depuis 15 min ou plus → null (et la mémoire est
 * vidée) : l'ouverture d'aujourd'hui. `?community=<n>` l'emporte sur la pastille quittée : cette
 * pastille, en haut, avec sa liste si elle est gardée — **sauf si c'est la pastille quittée** (04/12,
 * P3 de la navigation : le feed d'une communauté retrouvé au retour d'un post, mobile `/app/feed?community=`
 * et panneau desktop) : elle revient comme les autres, au même endroit. L'interrupteur « Vérifiés »
 * (08/12) reste comme on l'a laissé, sur la pastille rendue. `networks` : les plateformes cochées
 * (17/12, retenues sur l'appareil) — la liste gardée est celle de ce filtre.
 */
export function feedArrival(
  cache: FeedCache,
  now: number,
  initialCommunity: number | null,
  networks: NetworkSelection<FeedFilterNetwork> = null,
): FeedArrival | null {
  const departure = cache.departure
  if (!departure) return null
  if (!feedCacheIsFresh(departure.leftAt, now)) {
    clearFeedCache(cache)
    return null
  }
  const leftThisCommunity = departure.pill.kind === 'community' && departure.pill.id === initialCommunity
  const verified = departure.verified === true
  if (initialCommunity !== null && !leftThisCommunity) {
    const pill: FeedPill = { kind: 'community', id: initialCommunity }
    return { pill, verified, response: cache.lists.get(feedListKey(pill, verified, networks)) ?? null, scrollTop: 0, endReached: null, depth: null }
  }
  const response = cache.lists.get(feedListKey(departure.pill, verified, networks)) ?? null
  return {
    pill: departure.pill,
    verified,
    response,
    scrollTop: response ? Math.max(departure.scrollTop, 0) : 0,
    endReached: response ? departure.endReached : null,
    depth: response ? departure.depth : null,
  }
}

/** Un job de suivi vient de finir : « Mes abonnements » sera relu par post (voir `followsChanged`). */
export function markFollowsChanged(cache: FeedCache): void {
  cache.followsChanged = true
}

export function recordFeedDeparture(cache: FeedCache, departure: FeedDeparture): void {
  cache.departure = departure
}

/** Remet la position demandée si quelque chose l'a changée depuis ; vrai si une position attendait. */
export function applyPendingFeedScroll(cache: FeedCache): boolean {
  const pending = cache.pendingScroll
  if (!pending) return false
  cache.pendingScroll = null
  if (pending.main.scrollTop !== pending.top) pending.main.scrollTop = pending.top
  return true
}
