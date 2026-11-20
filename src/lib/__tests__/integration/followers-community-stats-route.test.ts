import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/graph/followers-community-stats — bloc « Communautés de vos followers » de Relations v3
 * et /reconnect mobile (ancien front).
 *
 * Fige la forme de la réponse (lue telle quelle par l'ancien front), le cache Redis d'une personne
 * onboardée et l'entrée de rate limit. Repository, empreinte et Redis sont mockés. Lancer avec
 * `TEST_SKIP_DB=1`.
 */

const mockGetOwnStats = vi.fn()
const mockGetTargetStats = vi.fn()
const mockGetFingerprint = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/network/pg-matching-hash-repository', () => ({
  pgMatchingHashRepository: {
    getFollowerCommunityStats: mockGetOwnStats,
    getFollowerCommunityStatsForTarget: mockGetTargetStats,
  },
}))

vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: mockGetFingerprint },
}))

vi.mock('@/lib/services/graphMapService', () => ({
  graphMapService: { currentVersion: async () => ({ id: 3, calculatedAt: '2025-11-02T23:00:00.000Z' }) },
}))
vi.mock('@/lib/redis', () => ({
  redis: { get: mockRedisGet, set: mockRedisSet },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const ONBOARDED = { user: { id: 'user-1', has_onboarded: true } }
const STATS = {
  communities: [
    { community: 7, count: 30, percentage: 60 },
    { community: 1, count: 20, percentage: 40 },
  ],
  totalFollowersInGraph: 50,
}
// Par version du graphe (C6), par personne, par état des jobs.
const KEY = 'graph:followers-communities:3:user-1:fp-1'

async function appeler(session: any = ONBOARDED) {
  const { GET } = await import('@/app/api/graph/followers-community-stats/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {}, session)
}

describe('GET /api/graph/followers-community-stats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetFingerprint.mockResolvedValue('fp-1')
    mockGetOwnStats.mockResolvedValue({ data: STATS, error: null })
    mockGetTargetStats.mockResolvedValue({ data: STATS, error: null })
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue(true)
  })

  describe('contrat', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans toucher la base', async () => {
      const res = await appeler({ user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockGetOwnStats).not.toHaveBeenCalled()
    })

    it('forme inchangée pour l’ancien front : label et color par communauté, meta', async () => {
      const res = await appeler()
      expect(res.data.totalFollowersInGraph).toBe(50)
      expect(res.data.communities[0]).toEqual({
        community: 7,
        count: 30,
        percentage: 60,
        label: 'Science / Research',
        color: '#F7DC6F',
      })
      expect(res.data.meta.labels[7]).toBe('Science / Research')
    })

    it('onboardée sans archive X (Bluesky seul) : communities vide, pas d’erreur', async () => {
      mockGetOwnStats.mockResolvedValue({ data: { communities: [], totalFollowersInGraph: 0 }, error: null })
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.communities).toEqual([])
      expect(res.data.totalFollowersInGraph).toBe(0)
    })

    it('erreur du repository : 500 { error, code }, rien en cache', async () => {
      mockGetOwnStats.mockResolvedValue({ data: null, error: new Error('boom') })
      const res = await appeler()
      expect(res.status).toBe(500)
      expect(res.data.code).toBeDefined()
      expect(mockRedisSet).not.toHaveBeenCalled()
    })
  })

  describe('cache (personne onboardée)', () => {
    it('clé par personne et par état des jobs, 10 min', async () => {
      await appeler()
      expect(mockGetFingerprint).toHaveBeenCalledWith('user-1')
      expect(mockRedisGet).toHaveBeenCalledWith(KEY)
      expect(mockRedisSet).toHaveBeenCalledWith(KEY, JSON.stringify(STATS), 600)
    })

    it('présent en cache : servi sans requête', async () => {
      mockRedisGet.mockResolvedValue(JSON.stringify(STATS))
      const res = await appeler()
      expect(mockGetOwnStats).not.toHaveBeenCalled()
      expect(res.data.communities).toHaveLength(2)
      expect(res.data.communities[0].label).toBe('Science / Research')
    })

    it('un import qui se termine change l’empreinte, donc la clé', async () => {
      mockGetFingerprint.mockResolvedValue('fp-2')
      await appeler()
      expect(mockRedisGet).toHaveBeenCalledWith('graph:followers-communities:3:user-1:fp-2')
    })

    it('entrée illisible : recalcul', async () => {
      mockRedisGet.mockResolvedValue('{pas du json')
      await appeler()
      expect(mockGetOwnStats).toHaveBeenCalledWith('user-1')
    })

    it('Redis indisponible (get null, set false) : la réponse part quand même', async () => {
      mockRedisSet.mockResolvedValue(false)
      const res = await appeler()
      expect(res.data.communities).toHaveLength(2)
    })

    it('empreinte en échec : calcul sans cache', async () => {
      mockGetFingerprint.mockRejectedValue(new Error('jobs injoignable'))
      const res = await appeler()
      expect(res.data.communities).toHaveLength(2)
      expect(mockRedisGet).not.toHaveBeenCalled()
      expect(mockRedisSet).not.toHaveBeenCalled()
    })

    it('non onboardée avec twitter_id : chemin « cible », hors cache', async () => {
      await appeler({ user: { id: 'user-1', has_onboarded: false, twitter_id: '42' } })
      expect(mockGetTargetStats).toHaveBeenCalledWith('42')
      expect(mockRedisGet).not.toHaveBeenCalled()
    })
  })

  describe('rate limit', () => {
    it('l’entrée existe, par personne, au-dessus du défaut', () => {
      const config = RATE_LIMIT_CONFIGS['/api/graph/followers-community-stats']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
      expect(config.maxRequests).toBeGreaterThan(RATE_LIMIT_CONFIGS.default.maxRequests)
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/graph/followers-community-stats']
      const moi = `followers-communities-${Date.now()}`
      for (let i = 0; i < maxRequests; i++) {
        expect((await checkRateLimit('/api/graph/followers-community-stats', moi)).allowed).toBe(true)
      }
      expect((await checkRateLimit('/api/graph/followers-community-stats', moi)).allowed).toBe(false)
      expect((await checkRateLimit('/api/graph/followers-community-stats', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
