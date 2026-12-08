import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * « Ma communauté » (185) : les clés de ma place (carte et pastilles du feed) et leur vidage au lien,
 * à la déliaison, au rattachement et à la suppression d'une archive. Redis, l'empreinte des jobs et le
 * logger sont mockés.
 */

const mockDeleteByPattern = vi.fn()
const mockFingerprint = vi.fn()
const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }
vi.mock('@/lib/redis', () => ({ redis: { deleteByPattern: mockDeleteByPattern } }))
vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: mockFingerprint },
}))
vi.mock('@/lib/log_utils', () => ({ default: log }))

const cache = await import('@/lib/services/memberPlaceCache')

const USER = '7f1c2a4e-1111-4222-8333-444455556666'

beforeEach(() => {
  mockDeleteByPattern.mockReset()
  mockDeleteByPattern.mockResolvedValue(1)
  mockFingerprint.mockReset()
  for (const fn of Object.values(log)) fn.mockReset()
})

describe('les clés', () => {
  it('map/me : version, règle r3 (185), personne, empreinte des jobs', () => {
    expect(cache.MAP_ME_REVISION).toBe(3)
    expect(cache.mapMeKey(7, USER, 'abc')).toBe(`graph:map:me:7:r3:${USER}:abc`)
  })

  it('pastilles du feed : version (ou none), personne, empreinte', () => {
    expect(cache.viewerCommunityKey(7, USER, 'abc')).toBe(`feed:community:7:${USER}:abc`)
    expect(cache.viewerCommunityKey(null, USER, 'abc')).toBe(`feed:community:none:${USER}:abc`)
  })

  it('les motifs couvrent les deux clés d’une personne, toutes versions et empreintes, et seulement elle', () => {
    const match = (pattern: string, key: string) =>
      new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(key)
    const patterns = cache.memberPlaceCachePatterns(USER)
    const mine = [cache.mapMeKey(7, USER, 'abc'), cache.mapMeKey(8, USER, ''), cache.viewerCommunityKey(null, USER, 'x')]
    for (const key of mine) expect(patterns.some((p) => match(p, key))).toBe(true)
    const other = '7f1c2a4e-1111-4222-8333-999999999999'
    for (const key of [cache.mapMeKey(7, other, 'abc'), cache.viewerCommunityKey(7, other, 'abc'), 'graph:map:names:7']) {
      expect(patterns.some((p) => match(p, key))).toBe(false)
    }
  })
})

describe('memberJobsFingerprint', () => {
  it('l’empreinte des jobs (celle des résultats et de Relations)', async () => {
    mockFingerprint.mockResolvedValue('fp')
    expect(await cache.memberJobsFingerprint(USER)).toBe('fp')
    expect(mockFingerprint).toHaveBeenCalledWith(USER)
  })

  it('illisible : null (pas de cache), jamais d’erreur', async () => {
    mockFingerprint.mockRejectedValue(new Error('jobs down'))
    expect(await cache.memberJobsFingerprint(USER)).toBeNull()
  })
})

describe('clearMemberPlaceCaches', () => {
  it('efface les deux motifs de la personne', async () => {
    await cache.clearMemberPlaceCaches(USER, 'unlink')
    expect(mockDeleteByPattern.mock.calls.map((c) => c[0]).sort()).toEqual([
      `feed:community:*:${USER}:*`,
      `graph:map:me:*:${USER}:*`,
    ])
  })

  it('Redis en panne : un avertissement avec l’origine, jamais d’erreur', async () => {
    mockDeleteByPattern.mockRejectedValue(new Error('redis down'))
    await expect(cache.clearMemberPlaceCaches(USER, 'signIn:twitter')).resolves.toBeUndefined()
    expect(log.logWarning).toHaveBeenCalledWith('Service', 'clearMemberPlaceCaches', expect.any(String), USER,
      expect.objectContaining({ origin: 'signIn:twitter', error: 'redis down' }))
  })
})
