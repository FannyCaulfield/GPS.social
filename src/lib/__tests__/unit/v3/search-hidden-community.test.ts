import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchAccount } from '@/lib/types/search'

/** La recherche et une communauté masquée (159) : qui sort, qui reste. */

const { accounts } = vi.hoisted(() => ({ accounts: { current: [] as unknown[] } }))

vi.mock('@/lib/services/communityCatalogService', () => ({
  communityCatalogService: { hidden: async () => new Set([5]), current: async () => null },
}))
vi.mock('@/lib/repositories/network/pg-search-repository', () => ({
  pgSearchRepository: { searchAccounts: async () => ({ rows: [], followingKnown: true }) },
}))
vi.mock('@/lib/services/searchRowNetworks', () => ({
  toSearchAccountsWithNetworks: async () => accounts.current,
}))

import { searchService } from '@/lib/services/searchService'

const account = (id: string, over: Partial<SearchAccount>): SearchAccount => ({
  id, identityId: id, handle: id, handleNetwork: 'bluesky', name: null, avatarUrl: null,
  community: 5, relation: null, level: 'graph', networks: ['bluesky'], ...over,
})

const found = async () =>
  (await searchService.search('u1', { list: 'all', query: 'martin', limit: 20, after: null })).accounts.map((a) => a.id)

describe('la recherche et une communauté masquée', () => {
  beforeEach(() => { accounts.current = [] })

  it('moi, dans une communauté masquée : je me trouve ; un inconnu de la même communauté, non', async () => {
    accounts.current = [account('moi', { self: true }), account('inconnu', {})]
    expect(await found()).toEqual(['moi'])
  })

  it('un abonnement reste, un abonné seul sort, une autre communauté reste', async () => {
    accounts.current = [
      account('suivi', { relation: 'following' }),
      account('mutuel', { relation: 'mutual' }),
      account('abonne', { relation: 'follows_you' }),
      account('ailleurs', { community: 3 }),
    ]
    expect(await found()).toEqual(['suivi', 'mutuel', 'ailleurs'])
  })
})
