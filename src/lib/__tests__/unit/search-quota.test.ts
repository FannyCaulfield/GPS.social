import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le quota de recherches de GET /api/search (S6) : 100 appels avec une saisie par jour UTC et par
 * personne, compteur Redis, repli en mémoire. Redis et logger mockés.
 */
const mockIncr = vi.fn()
const mockExpire = vi.fn()
const mockLogWarning = vi.fn()

vi.mock('@/lib/redis', () => ({ redis: { incr: mockIncr, expire: mockExpire } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const { consumeSearchProfileQuota, consumeSearchQuota, resetSearchQuotaFallback, searchQuotaDay, searchQuotaKey, secondsUntilUtcMidnight } =
  await import('@/lib/services/searchQuota')
const { SEARCH_DAILY_QUOTA, SEARCH_PROFILE_DAILY_QUOTA } = await import('@/lib/types/search')

const NOON = new Date('2026-10-13T12:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  resetSearchQuotaFallback()
  mockExpire.mockResolvedValue(true)
})

describe('quota de recherches', () => {
  it('le jour est le jour UTC, et il change à minuit UTC', () => {
    expect(searchQuotaDay(new Date('2026-10-13T23:59:59Z'))).toBe('20261013')
    expect(searchQuotaDay(new Date('2026-10-14T00:00:00Z'))).toBe('20261014')
    // 01:30 à Paris le 14 = 23:30 UTC le 13.
    expect(searchQuotaDay(new Date('2026-10-14T01:30:00+02:00'))).toBe('20261013')
    expect(secondsUntilUtcMidnight(NOON)).toBe(12 * 3600)
    expect(secondsUntilUtcMidnight(new Date('2026-10-13T23:59:59.500Z'))).toBe(1)
    expect(secondsUntilUtcMidnight(new Date('2026-10-14T00:00:00Z'))).toBe(24 * 3600)
  })

  it('une clé par personne et par jour, qui ne porte qu’un identifiant ; expirée à sa création', async () => {
    mockIncr.mockResolvedValue(1)
    expect(await consumeSearchQuota('user-1', NOON)).toEqual({ allowed: true })
    expect(mockIncr).toHaveBeenCalledWith('search:quota:user-1:20261013')
    expect(searchQuotaKey('user-1', '20261013')).toBe('search:quota:user-1:20261013')
    expect(mockExpire).toHaveBeenCalledWith('search:quota:user-1:20261013', 48 * 3600)

    mockIncr.mockResolvedValue(2)
    await consumeSearchQuota('user-1', NOON)
    expect(mockExpire).toHaveBeenCalledTimes(1)
  })

  it('la 100e passe, la 101e est refusée jusqu’à minuit UTC', async () => {
    mockIncr.mockResolvedValue(SEARCH_DAILY_QUOTA)
    expect(await consumeSearchQuota('user-1', NOON)).toEqual({ allowed: true })
    mockIncr.mockResolvedValue(SEARCH_DAILY_QUOTA + 1)
    expect(await consumeSearchQuota('user-1', NOON)).toEqual({ allowed: false, retryAfter: 12 * 3600 })
  })

  it('l’alerte au journal : une seule fois, au premier appel refusé', async () => {
    mockIncr.mockResolvedValue(SEARCH_DAILY_QUOTA)
    await consumeSearchQuota('user-1', NOON)
    expect(mockLogWarning).not.toHaveBeenCalled()
    mockIncr.mockResolvedValue(SEARCH_DAILY_QUOTA + 1)
    await consumeSearchQuota('user-1', NOON)
    expect(mockLogWarning).toHaveBeenCalledTimes(1)
    expect(mockLogWarning.mock.calls[0]).toEqual(expect.arrayContaining(['Daily search quota reached', 'user-1']))
    mockIncr.mockResolvedValue(SEARCH_DAILY_QUOTA + 2)
    await consumeSearchQuota('user-1', NOON)
    expect(mockLogWarning).toHaveBeenCalledTimes(1)
  })

  it('Redis en panne : la recherche continue, le compte se tient en mémoire, par personne et par jour', async () => {
    mockIncr.mockResolvedValue(null)
    for (let call = 1; call <= SEARCH_DAILY_QUOTA; call++) {
      expect(await consumeSearchQuota('user-1', NOON)).toEqual({ allowed: true })
    }
    expect(await consumeSearchQuota('user-1', NOON)).toMatchObject({ allowed: false })
    // Une autre personne, puis le lendemain : chacun son compte.
    expect(await consumeSearchQuota('user-2', NOON)).toEqual({ allowed: true })
    expect(await consumeSearchQuota('user-1', new Date('2026-10-14T00:00:01Z'))).toEqual({ allowed: true })
    expect(mockExpire).not.toHaveBeenCalled()
    // Un avertissement pour le repli (une fois par jour), une alerte pour le quota atteint.
    const messages = mockLogWarning.mock.calls.map(call => call[2])
    expect(messages.filter(message => String(message).startsWith('Redis unavailable'))).toHaveLength(2)
    expect(messages.filter(message => message === 'Daily search quota reached')).toHaveLength(1)
  })

  describe('les cartes ouvertes (S8)', () => {
    it('un compteur à part, une clé par personne et par jour', async () => {
      mockIncr.mockResolvedValue(1)
      expect(await consumeSearchProfileQuota('user-1', NOON)).toEqual({ allowed: true })
      expect(mockIncr).toHaveBeenCalledWith('search:profile_quota:user-1:20261013')
      expect(searchQuotaKey('user-1', '20261013', 'profile')).toBe('search:profile_quota:user-1:20261013')
      expect(mockExpire).toHaveBeenCalledWith('search:profile_quota:user-1:20261013', 48 * 3600)
    })

    it('la 100e passe, la 101e est refusée jusqu’à minuit UTC, avec son alerte', async () => {
      mockIncr.mockResolvedValue(SEARCH_PROFILE_DAILY_QUOTA)
      expect(await consumeSearchProfileQuota('user-1', NOON)).toEqual({ allowed: true })
      mockIncr.mockResolvedValue(SEARCH_PROFILE_DAILY_QUOTA + 1)
      expect(await consumeSearchProfileQuota('user-1', NOON)).toEqual({ allowed: false, retryAfter: 12 * 3600 })
      expect(mockLogWarning.mock.calls.map(call => call[2])).toEqual(['Daily search profile quota reached'])
    })

    it('Redis en panne : les deux quotas se comptent séparément en mémoire', async () => {
      mockIncr.mockResolvedValue(null)
      for (let call = 1; call <= SEARCH_DAILY_QUOTA; call++) await consumeSearchQuota('user-1', NOON)
      expect(await consumeSearchQuota('user-1', NOON)).toMatchObject({ allowed: false })
      expect(await consumeSearchProfileQuota('user-1', NOON)).toEqual({ allowed: true })
    })
  })
})
