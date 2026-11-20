import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * pgMatchingHashRepository.getFollowerCommunityStats : appel de network.get_follower_community_stats
 * (migration 046) et repli sur l'ancien calcul (archive X seule) tant que 046 n'est pas appliquée.
 * Base simulée. Le calcul SQL est testé sur vraie base dans pg-follower-community-stats.test.ts.
 */
const mockQueryNetwork = vi.fn()
const mockQueryPublic = vi.fn()
const mockLogWarning = vi.fn()

vi.mock('@/lib/database', () => ({ queryNetwork: mockQueryNetwork, queryPublic: mockQueryPublic }))
vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn() } }))

async function repo() {
  const { pgMatchingHashRepository } = await import('@/lib/repositories/network/pg-matching-hash-repository')
  return pgMatchingHashRepository
}

describe('pgMatchingHashRepository.getFollowerCommunityStats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('lit la fonction de 046 avec l’id reçu ; bigint en texte converti, pourcentages sur le total', async () => {
    mockQueryNetwork.mockResolvedValue({ rows: [{ community: 3, count: '3' }, { community: 7, count: '1' }] })
    const { data, error } = await (await repo()).getFollowerCommunityStats('user-1')
    expect(error).toBeNull()
    expect(mockQueryNetwork).toHaveBeenCalledWith(expect.stringContaining('network.get_follower_community_stats($1::uuid)'), ['user-1'])
    expect(mockQueryPublic).not.toHaveBeenCalled()
    expect(data).toEqual({
      communities: [{ community: 3, count: 3, percentage: 75 }, { community: 7, count: 1, percentage: 25 }],
      totalFollowersInGraph: 4,
    })
  })

  it('046 absente (42883) : ancien calcul, archive X seule, avertissement', async () => {
    mockQueryNetwork.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
    mockQueryPublic.mockResolvedValue({ rows: [{ community: 5, count: '2' }] })
    const { data, error } = await (await repo()).getFollowerCommunityStats('user-1')
    expect(error).toBeNull()
    expect(mockQueryPublic).toHaveBeenCalledWith(expect.stringContaining('network.sources_followers'), ['user-1'])
    expect(mockLogWarning).toHaveBeenCalled()
    expect(data?.communities).toEqual([{ community: 5, count: 2, percentage: 100 }])
  })

  it('autre erreur : rendue telle quelle, pas de repli', async () => {
    const boom = Object.assign(new Error('permission denied'), { code: '42501' })
    mockQueryNetwork.mockRejectedValue(boom)
    const { data, error } = await (await repo()).getFollowerCommunityStats('user-1')
    expect(data).toBeNull()
    expect(error).toBe(boom)
    expect(mockQueryPublic).not.toHaveBeenCalled()
  })
})
