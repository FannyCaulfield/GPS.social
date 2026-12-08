import { describe, expect, it } from 'vitest'
import type { FeedResponse } from '@/lib/types/feed'
import {
  FEED_CACHE_MAX_AGE_MS,
  applyPendingFeedScroll,
  createFeedCache,
  feedArrival,
  feedCacheFor,
  feedCacheIsFresh,
  markFollowsChanged,
  recordFeedDeparture,
  type FeedCache,
  type FeedDeparture,
} from '@/lib/v3/feedCache'
import { GLOBAL_PILL, PERSONAL_PILL, feedListKey, pillKey } from '@/lib/v3/feedScreen'

/** F12 — retrouver son feed en revenant d'un autre onglet (07/10 et 05/11). */

const NOW = Date.parse('2026-11-05T12:00:00Z')
const MIN = 60 * 1000

function response(uri: string, mode: FeedResponse['mode'] = 'global'): FeedResponse {
  return {
    mode,
    posts: [
      {
        platform: 'bluesky', uri, url: 'https://bsky.app/profile/a/post/1', handle: 'a.bsky.social', displayName: 'A',
        avatarUrl: null, text: 'Un post', createdAt: new Date(NOW - 10 * MIN).toISOString(), likes: 0, reposts: 0,
        replies: 0, media: [], actions: { liked: false, reposted: false }, twin: null,
      },
    ],
    meta: { served: mode, fallbackReason: null, community: null, computedAt: new Date(NOW - 2 * MIN).toISOString(), windowPosts: 120, snapshot: false },
  }
}

function departure(over: Partial<FeedDeparture> = {}): FeedDeparture {
  return { pill: GLOBAL_PILL, verified: false, leftAt: NOW - 5 * MIN, scrollTop: 1840, endReached: 'global:list:1:at://x', depth: { listKey: 'global:list:1:at://x', max: 7 }, ...over }
}

function cacheWith(over: Partial<FeedDeparture> = {}): FeedCache {
  const cache = createFeedCache('user-1')
  cache.lists.set(pillKey(GLOBAL_PILL), response('at://global'))
  cache.lists.set(pillKey(PERSONAL_PILL), response('at://personal', 'personal'))
  cache.lists.set(pillKey({ kind: 'community', id: 4 }), response('at://c4', 'community'))
  cache.communities = { mine: 4, communities: [{ id: 4, mine: true }] }
  recordFeedDeparture(cache, departure(over))
  return cache
}

describe('le délai : 15 min au plus', () => {
  it('une seule constante, 15 min', () => {
    expect(FEED_CACHE_MAX_AGE_MS).toBe(15 * MIN)
  })

  it('gardé juste avant 15 min, périmé à 15 min pile et au-delà', () => {
    expect(feedCacheIsFresh(NOW, NOW)).toBe(true)
    expect(feedCacheIsFresh(NOW - FEED_CACHE_MAX_AGE_MS + 1, NOW)).toBe(true)
    expect(feedCacheIsFresh(NOW - FEED_CACHE_MAX_AGE_MS, NOW)).toBe(false)
    expect(feedCacheIsFresh(NOW - 2 * FEED_CACHE_MAX_AGE_MS, NOW)).toBe(false)
  })

  it('une horloge qui recule ne garde rien', () => {
    expect(feedCacheIsFresh(NOW + MIN, NOW)).toBe(false)
  })
})

describe('l’arrivée sur l’écran', () => {
  it('première visite (rien de gardé) : l’ouverture d’aujourd’hui', () => {
    expect(feedArrival(createFeedCache('user-1'), NOW, null)).toBeNull()
  })

  it('retour dans le délai : la pastille quittée, sa liste, la même position, ce qu’Umami a déjà compté', () => {
    const cache = cacheWith()
    const arrival = feedArrival(cache, NOW, null)
    expect(arrival?.pill).toEqual(GLOBAL_PILL)
    expect(arrival?.response?.posts[0]?.uri).toBe('at://global')
    expect(arrival?.scrollTop).toBe(1840)
    expect(arrival?.endReached).toBe('global:list:1:at://x')
    expect(arrival?.depth).toEqual({ listKey: 'global:list:1:at://x', max: 7 })
  })

  it('une pastille de communauté quittée est rendue telle quelle', () => {
    const arrival = feedArrival(cacheWith({ pill: { kind: 'community', id: 4 } }), NOW, null)
    expect(arrival?.pill).toEqual({ kind: 'community', id: 4 })
    expect(arrival?.response?.posts[0]?.uri).toBe('at://c4')
  })

  it('à 15 min pile : rien, et la mémoire est vidée (listes, pastilles, départ)', () => {
    const cache = cacheWith({ leftAt: NOW - FEED_CACHE_MAX_AGE_MS })
    expect(feedArrival(cache, NOW, null)).toBeNull()
    expect(cache.lists.size).toBe(0)
    expect(cache.communities).toBeNull()
    expect(cache.departure).toBeNull()
  })

  it('`?community=<n>` l’emporte sur la pastille quittée : cette pastille, en haut, rien de recompté à part', () => {
    const arrival = feedArrival(cacheWith(), NOW, 4)
    expect(arrival?.pill).toEqual({ kind: 'community', id: 4 })
    expect(arrival?.response?.posts[0]?.uri).toBe('at://c4')
    expect(arrival?.scrollTop).toBe(0)
    expect(arrival?.endReached).toBeNull()
    expect(arrival?.depth).toBeNull()
  })

  it('`?community=<n>` de la pastille quittée (P3, 04/12) : elle revient au même endroit, ce qu’Umami a compté avec', () => {
    const arrival = feedArrival(cacheWith({ pill: { kind: 'community', id: 4 } }), NOW, 4)
    expect(arrival?.pill).toEqual({ kind: 'community', id: 4 })
    expect(arrival?.response?.posts[0]?.uri).toBe('at://c4')
    expect(arrival?.scrollTop).toBe(1840)
    expect(arrival?.endReached).toBe('global:list:1:at://x')
  })

  it('`?community=<n>` d’une autre communauté que celle quittée : en haut', () => {
    const arrival = feedArrival(cacheWith({ pill: { kind: 'community', id: 4 } }), NOW, 9)
    expect(arrival?.pill).toEqual({ kind: 'community', id: 9 })
    expect(arrival?.scrollTop).toBe(0)
    expect(arrival?.endReached).toBeNull()
  })

  it('`?community=<n>` sans liste gardée pour elle : la pastille, chargée comme d’habitude', () => {
    const arrival = feedArrival(cacheWith(), NOW, 9)
    expect(arrival?.pill).toEqual({ kind: 'community', id: 9 })
    expect(arrival?.response).toBeNull()
  })

  it('« Vérifiés » laissé allumé (08/12) : rendu avec la pastille, et sa liste filtrée, pas l’autre', () => {
    const cache = cacheWith({ verified: true })
    cache.lists.set(feedListKey(GLOBAL_PILL, true), response('at://global-verified'))
    const arrival = feedArrival(cache, NOW, null)
    expect(arrival?.verified).toBe(true)
    expect(arrival?.response?.posts[0]?.uri).toBe('at://global-verified')
    expect(arrival?.scrollTop).toBe(1840)
    // Éteint : la liste de la pastille.
    expect(feedArrival(cacheWith(), NOW, null)?.verified).toBe(false)
  })

  it('« Vérifiés » allumé sans liste filtrée gardée : la pastille filtrée, en haut, chargée', () => {
    const arrival = feedArrival(cacheWith({ verified: true }), NOW, null)
    expect(arrival?.verified).toBe(true)
    expect(arrival?.response).toBeNull()
    expect(arrival?.scrollTop).toBe(0)
  })

  it('« Vérifiés » allumé et `?community=<n>` : la communauté, filtrée', () => {
    const cache = cacheWith({ verified: true })
    cache.lists.set(feedListKey({ kind: 'community', id: 4 }, true), response('at://c4-verified', 'community'))
    const arrival = feedArrival(cache, NOW, 4)
    expect(arrival?.verified).toBe(true)
    expect(arrival?.response?.posts[0]?.uri).toBe('at://c4-verified')
  })

  it('la pastille quittée sans liste (lecture en échec) : la pastille, en haut, chargée', () => {
    const cache = cacheWith()
    cache.lists.delete(pillKey(GLOBAL_PILL))
    const arrival = feedArrival(cache, NOW, null)
    expect(arrival?.pill).toEqual(GLOBAL_PILL)
    expect(arrival?.response).toBeNull()
    expect(arrival?.scrollTop).toBe(0)
    expect(arrival?.endReached).toBeNull()
  })
})

describe('jamais le feed d’une autre personne', () => {
  it('la même personne garde sa mémoire', () => {
    const cache = cacheWith()
    expect(feedCacheFor(cache, 'user-1')).toBe(cache)
  })

  it('une autre personne : une mémoire neuve, vide', () => {
    const next = feedCacheFor(cacheWith(), 'user-2')
    expect(next.viewerId).toBe('user-2')
    expect(next.lists.size).toBe(0)
    expect(next.departure).toBeNull()
    expect(feedArrival(next, NOW, null)).toBeNull()
  })

  it('sans personne (déconnectée) : rien de gardé', () => {
    const cache = feedCacheFor(null, null)
    expect(feedCacheFor(cache, null)).not.toBe(cache)
  })
})

describe('la position remise après la navigation', () => {
  it('remise si quelque chose l’a changée, une fois', () => {
    const cache = createFeedCache('user-1')
    const main = { scrollTop: 0 } as HTMLElement
    cache.pendingScroll = { main, top: 1840 }
    expect(applyPendingFeedScroll(cache)).toBe(true)
    expect(main.scrollTop).toBe(1840)
    main.scrollTop = 0
    expect(applyPendingFeedScroll(cache)).toBe(false)
    expect(main.scrollTop).toBe(0)
  })
})

describe('markFollowsChanged — un suivi fini ailleurs dans l\'app (05/11)', () => {
  it('une mémoire neuve n\'a rien à comparer ; un suivi fini le note, pour la personne seulement', () => {
    const cache = createFeedCache('user-1')
    expect(cache.followsChanged).toBe(false)
    markFollowsChanged(cache)
    expect(cache.followsChanged).toBe(true)
    expect(feedCacheFor(cache, 'user-1').followsChanged).toBe(true)
    expect(feedCacheFor(cache, 'user-2').followsChanged).toBe(false)
  })
})
