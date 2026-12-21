import { describe, expect, it } from 'vitest'
import {
  FEED_FILTER_NETWORKS,
  RELATIONS_FILTER_NETWORKS,
  TO_FOLLOW_FILTER_NETWORKS,
  isLastChecked,
  networkShown,
  networksParam,
  normalizeNetworks,
  parseNetworksParam,
  relationRowShown,
  restrictNetworks,
  toggleNetwork,
  toggleNetworkInSubset,
  type NetworkSelection,
  type RelationsFilterNetwork,
} from '@/lib/v3/networkFilter'

const rel = (...values: RelationsFilterNetwork[]): NetworkSelection<RelationsFilterNetwork> => values

/** Filtrer par plateforme (Fanny, 18/12) : les règles pures du feed et de Relations. */

describe('normalizeNetworks', () => {
  it('ordre de l’écran, sans doublon ni inconnu ; vide ou tout = null (pas de filtre)', () => {
    expect(normalizeNetworks(['youtube', 'bluesky', 'bluesky', 'x'], FEED_FILTER_NETWORKS)).toEqual(['bluesky', 'youtube'])
    expect(normalizeNetworks([], FEED_FILTER_NETWORKS)).toBeNull()
    expect(normalizeNetworks(['twitter'], FEED_FILTER_NETWORKS)).toBeNull()
    expect(normalizeNetworks(['mastodon', 'youtube', 'bluesky'], FEED_FILTER_NETWORKS)).toBeNull()
    expect(normalizeNetworks(null, FEED_FILTER_NETWORKS)).toBeNull()
  })
})

describe('toggleNetwork', () => {
  it('décocher depuis « toutes », recocher jusqu’à revenir à null', () => {
    const one = toggleNetwork(null, 'youtube', FEED_FILTER_NETWORKS)
    expect(one).toEqual(['bluesky', 'mastodon'])
    expect(toggleNetwork(one, 'youtube', FEED_FILTER_NETWORKS)).toBeNull()
  })

  it('la dernière cochée ne se décoche pas : la même sélection est rendue', () => {
    const only = ['mastodon'] as const
    expect(toggleNetwork(only, 'mastodon', FEED_FILTER_NETWORKS)).toBe(only)
    expect(isLastChecked(only, 'mastodon', FEED_FILTER_NETWORKS)).toBe(true)
    expect(isLastChecked(only, 'bluesky', FEED_FILTER_NETWORKS)).toBe(false)
    expect(isLastChecked(null, 'bluesky', FEED_FILTER_NETWORKS)).toBe(false)
  })

  it('networkShown et networksParam', () => {
    expect(networkShown(null, 'youtube')).toBe(true)
    expect(networkShown(['bluesky'], 'youtube')).toBe(false)
    expect(networksParam(null)).toBeNull()
    expect(networksParam(['bluesky', 'youtube'])).toBe('bluesky,youtube')
  })
})

describe('parseNetworksParam', () => {
  it('absent = null ; les trois = null ; un sous-ensemble normalisé', () => {
    expect(parseNetworksParam(undefined, FEED_FILTER_NETWORKS)).toBeNull()
    expect(parseNetworksParam('youtube,bluesky,mastodon', FEED_FILTER_NETWORKS)).toBeNull()
    expect(parseNetworksParam('youtube,mastodon', FEED_FILTER_NETWORKS)).toEqual(['mastodon', 'youtube'])
    expect(parseNetworksParam('twitter', RELATIONS_FILTER_NETWORKS)).toEqual(['twitter'])
  })

  it.each(['', 'twitter', 'bluesky,bluesky', 'Bluesky', 'bluesky,', 'bluesky=1', 'bluesky--', 'a,b,c,d,e,f'])('refusé : « %s »', (raw) => {
    expect(parseNetworksParam(raw, FEED_FILTER_NETWORKS)).toBe('invalid')
  })
})

describe('« À suivre » : Bluesky et Mastodon seulement', () => {
  it('restrictNetworks : X seul coché ou rien de X = pas de filtre sur À suivre', () => {
    expect(restrictNetworks(rel('twitter'), TO_FOLLOW_FILTER_NETWORKS)).toBeNull()
    expect(restrictNetworks(rel('twitter', 'mastodon'), TO_FOLLOW_FILTER_NETWORKS)).toEqual(['mastodon'])
    expect(restrictNetworks(rel('bluesky', 'mastodon'), TO_FOLLOW_FILTER_NETWORKS)).toBeNull()
    expect(restrictNetworks(null, TO_FOLLOW_FILTER_NETWORKS)).toBeNull()
  })

  it('toggleNetworkInSubset : X garde son état, la dernière cochée du sous-ensemble reste', () => {
    expect(toggleNetworkInSubset(null, 'mastodon', TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)).toEqual(['twitter', 'bluesky'])
    expect(toggleNetworkInSubset(['twitter'], 'mastodon', TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)).toEqual(['twitter', 'bluesky'])
    expect(toggleNetworkInSubset(['bluesky'], 'mastodon', TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)).toEqual(['bluesky', 'mastodon'])
    const only = ['twitter', 'bluesky'] as const
    expect(toggleNetworkInSubset(only, 'bluesky', TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)).toBe(only)
    expect(toggleNetworkInSubset(['twitter', 'bluesky'], 'mastodon', TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS)).toBeNull()
  })
})

describe('relationRowShown', () => {
  const row = (accounts: string[], targets: string[] | null = null) => ({
    accounts: accounts.map((network) => ({ network })),
    follow: targets ? { targets: targets.map((network) => ({ network })) } : null,
  })

  it('Vous suit, Suivi, Lien mutuel : un compte sur une plateforme cochée', () => {
    expect(relationRowShown('followers', row(['twitter', 'bluesky']), ['mastodon'])).toBe(false)
    expect(relationRowShown('followers', row(['twitter', 'bluesky']), ['bluesky'])).toBe(true)
    expect(relationRowShown('mutual', row(['youtube']), ['twitter', 'bluesky'])).toBe(false)
    expect(relationRowShown('following', row([]), null)).toBe(true)
  })

  it('À suivre : une cible Bluesky ou Mastodon cochée ; X seul coché ne filtre pas', () => {
    expect(relationRowShown('to_follow', row(['twitter', 'bluesky'], ['bluesky']), ['twitter', 'mastodon'])).toBe(false)
    expect(relationRowShown('to_follow', row(['twitter', 'mastodon'], ['mastodon']), ['mastodon'])).toBe(true)
    expect(relationRowShown('to_follow', row(['twitter'], []), ['twitter'])).toBe(true)
    expect(relationRowShown('to_follow', row(['twitter'], null), ['bluesky'])).toBe(false)
  })
})
