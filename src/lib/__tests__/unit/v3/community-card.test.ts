import { describe, expect, it } from 'vitest'
import type { FeedNetworkPost } from '@/lib/types/feed'
import { COMMUNITY_POST_WINDOW_MS, COMMUNITY_SUBS_COLLAPSED, communityShare, mapWithConcurrency, mostPopularPost, rankCommunityCards, visibleSubCommunities, withoutViewerState } from '@/lib/v3/communityCard'

const NOW = Date.parse('2026-10-13T12:00:00Z')
const HOUR = 60 * 60 * 1000
const post = (id: string, likes: number, reposts: number, hoursAgo: number) => ({
  id, likes, reposts, createdAt: new Date(NOW - hoursAgo * HOUR).toISOString(),
})

describe('fiche de communauté : le post', () => {
  it('liste vide : rien', () => {
    expect(mostPopularPost([], NOW)).toBeNull()
  })

  it('le plus de ♡ + ↻ parmi les posts de moins de 48 h', () => {
    const posts = [post('a', 10, 0, 2), post('b', 4, 9, 30), post('c', 500, 500, 72)]
    expect(mostPopularPost(posts, NOW)?.id).toBe('b')
  })

  it('la fenêtre est de 48 h, bornes comprises', () => {
    expect(COMMUNITY_POST_WINDOW_MS).toBe(48 * HOUR)
    expect(mostPopularPost([post('bord', 1, 0, 48), post('vieux', 99, 0, 48.1)], NOW)?.id).toBe('bord')
  })

  it('à égalité : le plus récent', () => {
    expect(mostPopularPost([post('ancien', 5, 5, 20), post('recent', 10, 0, 3)], NOW)?.id).toBe('recent')
  })

  it('aucun post dans la fenêtre : le plus populaire de la liste', () => {
    expect(mostPopularPost([post('a', 3, 0, 60), post('b', 8, 1, 100)], NOW)?.id).toBe('b')
  })

  it('date illisible : hors fenêtre, mais reste candidat de repli', () => {
    const broken = { id: 'x', likes: 50, reposts: 0, createdAt: 'pas une date' }
    expect(mostPopularPost([broken, post('a', 1, 0, 1)], NOW)?.id).toBe('a')
    expect(mostPopularPost([broken], NOW)?.id).toBe('x')
  })
})

describe('fiche de communauté : la part de mes abonnés', () => {
  const stats = { communities: [{ community: 6, percentage: 51 }, { community: 1, percentage: 12.4 }], totalFollowersInGraph: 300 }

  it('le pourcentage de la communauté demandée', () => {
    expect(communityShare(stats, 6)).toBe(51)
    expect(communityShare(stats, 1)).toBe(12.4)
  })

  it('des abonnés, aucun dans cette communauté : 0', () => {
    expect(communityShare(stats, 9)).toBe(0)
  })

  it('aucun abonné connu dans le graphe, ou pas de stats : null', () => {
    expect(communityShare(null, 6)).toBeNull()
    expect(communityShare({ communities: [], totalFollowersInGraph: 0 }, 6)).toBeNull()
  })

  it('valeur aberrante bornée', () => {
    expect(communityShare({ communities: [{ community: 6, percentage: 140 }], totalFollowersInGraph: 5 }, 6)).toBe(100)
  })
})

describe('fiche de communauté : le post en cache', () => {
  it('sans l’état de la lectrice, jumeau compris ; le reste intact', () => {
    const source = {
      platform: 'bluesky', uri: 'u', url: 'https://x.test', handle: 'h', displayName: null, avatarUrl: null, text: 't',
      createdAt: new Date(NOW).toISOString(), likes: 3, reposts: 1, replies: 0, media: [],
      actions: { liked: true, reposted: true },
      twin: { platform: 'mastodon', uri: 'tw', url: 'https://y.test', actions: { liked: true, reposted: false } },
    } as FeedNetworkPost
    const cleaned = withoutViewerState(source)
    expect(cleaned.actions).toEqual({ liked: false, reposted: false })
    expect(cleaned.twin?.actions).toEqual({ liked: false, reposted: false })
    expect(cleaned).toMatchObject({ uri: 'u', likes: 3, reposts: 1, twin: { uri: 'tw' } })
    expect(source.actions.liked).toBe(true)
    expect(withoutViewerState({ ...source, twin: null }).twin).toBeNull()
  })
})

describe('vue Liste (C4) : l’ordre des cartes', () => {
  const card = (community: number, size: number | null, share: number | null) => ({ community, size, share })

  it('par part de mon réseau, la plus grande d’abord, rang 1, 2… ; à égalité par taille', () => {
    const ranked = rankCommunityCards([card(0, 100, 10), card(1, 500, 51), card(2, 900, 10), card(3, 50, 0)])
    expect(ranked.map((c) => [c.community, c.rank])).toEqual([[1, 1], [2, 2], [0, 3], [3, 4]])
  })

  it('une part inconnue va à la fin, sans rang', () => {
    const ranked = rankCommunityCards([card(0, 100, null), card(1, 10, 3), card(2, 900, null)])
    expect(ranked.map((c) => [c.community, c.rank])).toEqual([[1, 1], [2, null], [0, null]])
  })

  it('sans aucune part connue (pas de réseau) : par taille directement, aucun rang (15/10)', () => {
    const ranked = rankCommunityCards([card(0, 100, null), card(1, 900, null), card(2, null, null), card(3, 900, null)])
    expect(ranked.map((c) => [c.community, c.rank])).toEqual([[1, null], [3, null], [0, null], [2, null]])
  })

  it('quel que soit le nombre de communautés (jamais dix en dur)', () => {
    const many = Array.from({ length: 31 }, (_, i) => card(i, 1000 - i, i % 7))
    const ranked = rankCommunityCards(many)
    expect(ranked).toHaveLength(31)
    expect(ranked[0].share).toBe(6)
    expect(ranked.map((c) => c.rank)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1))
  })

  it('les lectures par communauté : jamais plus de `limit` en même temps, l’ordre gardé', async () => {
    let running = 0
    let peak = 0
    const results = await mapWithConcurrency([5, 1, 4, 2, 3, 0], 4, async (n) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, n))
      running -= 1
      return n * 10
    })
    expect(results).toEqual([50, 10, 40, 20, 30, 0])
    expect(peak).toBe(4)
    expect(await mapWithConcurrency([], 4, async (n: number) => n)).toEqual([])
  })
})

describe('fiche de communauté : « Voir + » des sous-communautés (10/11)', () => {
  const subs = (n: number) => Array.from({ length: n }, (_, i) => `1.${i}`)
  it('cinq ou moins : toutes, pas de bouton', () => {
    expect(COMMUNITY_SUBS_COLLAPSED).toBe(5)
    expect(visibleSubCommunities([], false)).toEqual({ shown: [], toggle: null })
    expect(visibleSubCommunities(subs(5), false)).toEqual({ shown: subs(5), toggle: null })
    expect(visibleSubCommunities(subs(5), true)).toEqual({ shown: subs(5), toggle: null })
  })
  it('six et plus, repliée : les 5 premières dans l\'ordre reçu, « Voir + »', () => {
    expect(visibleSubCommunities(subs(6), false)).toEqual({ shown: subs(5), toggle: 'more' })
    expect(visibleSubCommunities(subs(12), false).shown).toEqual(['1.0', '1.1', '1.2', '1.3', '1.4'])
  })
  it('dépliée : toute la liste, « Voir − »', () => {
    expect(visibleSubCommunities(subs(12), true)).toEqual({ shown: subs(12), toggle: 'less' })
  })
})
