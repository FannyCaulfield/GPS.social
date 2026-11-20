import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/stats/relations — « Mes relations (133/332) » de l'écran Relations v3.
 *
 * Fige le contrat `{ reconnected, reconnectable }`, le cache Redis (clé par personne et par
 * empreinte : jobs d'import / de sync + dernier job de follow), le plafond de temps (57014 → 503)
 * et l'entrée de rate limit. La route et le service sont réels ; repositories et Redis mockés.
 * Lancer avec `TEST_SKIP_DB=1`. Le calcul SQL est testé sur vraie base dans
 * `pg-relations-counts-repository.test.ts`.
 */

const mockGetCounts = vi.fn()
const mockGetJobsFingerprint = vi.fn()
const mockGetFollowStatus = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/network/pg-relations-counts-repository', () => ({
  pgRelationsCountsRepository: { getCounts: mockGetCounts },
}))

vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getJobsFingerprint: mockGetJobsFingerprint },
}))

vi.mock('@/lib/repositories/jobs/pg-follow-jobs-repository', () => ({
  pgFollowJobsRepository: { getStatus: mockGetFollowStatus },
}))

vi.mock('@/lib/redis', () => ({
  redis: { get: mockRedisGet, set: mockRedisSet },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const COUNTS = { reconnected: 133, reconnectable: 332 }
const FOLLOW = { id: 'job-1', status: 'running', done: 10 }

async function appeler(session: any = SESSION) {
  const { GET } = await import('@/app/api/stats/relations/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {}, session)
}

/** La clé écrite au dernier appel. */
function derniereCle(): string {
  return mockRedisGet.mock.calls.at(-1)?.[0]
}

describe('GET /api/stats/relations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetCounts.mockResolvedValue(COUNTS)
    mockGetJobsFingerprint.mockResolvedValue('jobs-1')
    mockGetFollowStatus.mockResolvedValue(FOLLOW)
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue(true)
  })

  describe('contrat', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans toucher la base', async () => {
      const res = await appeler({ user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockGetCounts).not.toHaveBeenCalled()
    })

    it('{ reconnected, reconnectable } et rien d’autre, pour l’id de la session', async () => {
      const res = await appeler()
      expect(res.data).toEqual(COUNTS)
      expect(mockGetCounts).toHaveBeenCalledWith('user-1')
      expect(mockGetFollowStatus).toHaveBeenCalledWith('user-1', null)
    })

    it('calcul trop long (57014) : 503 ERR_SRV_UNAVAILABLE, rien en cache', async () => {
      mockGetCounts.mockRejectedValue(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
      const res = await appeler()
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      expect(mockRedisSet).not.toHaveBeenCalled()
    })

    it('fonction absente (047 non appliquée) : 500 ERR_SRV_INTERNAL', async () => {
      mockGetCounts.mockRejectedValue(Object.assign(new Error('function does not exist'), { code: '42883' }))
      const res = await appeler()
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
    })
  })

  describe('cache', () => {
    it('clé par personne et par empreinte, 10 min', async () => {
      await appeler()
      const cle = derniereCle()
      expect(cle).toMatch(/^relations:counts:user-1:[0-9a-f]{32}$/)
      expect(mockRedisSet).toHaveBeenCalledWith(cle, JSON.stringify(COUNTS), 600)
    })

    it('présent en cache : servi sans calcul', async () => {
      mockRedisGet.mockResolvedValue(JSON.stringify({ reconnected: 1, reconnectable: 2 }))
      const res = await appeler()
      expect(res.data).toEqual({ reconnected: 1, reconnectable: 2 })
      expect(mockGetCounts).not.toHaveBeenCalled()
    })

    it('le job de follow avance, se termine, ou un import change : la clé change', async () => {
      await appeler()
      const avant = derniereCle()
      mockGetFollowStatus.mockResolvedValue({ ...FOLLOW, done: 11 })
      await appeler()
      const avance = derniereCle()
      mockGetFollowStatus.mockResolvedValue({ ...FOLLOW, done: 11, status: 'done' })
      await appeler()
      const fini = derniereCle()
      mockGetJobsFingerprint.mockResolvedValue('jobs-2')
      await appeler()
      const importe = derniereCle()
      expect(new Set([avant, avance, fini, importe]).size).toBe(4)
    })

    it('aucun job de follow : une clé quand même', async () => {
      mockGetFollowStatus.mockResolvedValue(null)
      await appeler()
      expect(derniereCle()).toMatch(/^relations:counts:user-1:/)
    })

    it('entrée illisible : recalcul', async () => {
      mockRedisGet.mockResolvedValue('{pas du json')
      const res = await appeler()
      expect(mockGetCounts).toHaveBeenCalled()
      expect(res.data).toEqual(COUNTS)
    })

    it('empreinte en échec : calcul sans cache', async () => {
      mockGetFollowStatus.mockRejectedValue(new Error('jobs injoignable'))
      const res = await appeler()
      expect(res.data).toEqual(COUNTS)
      expect(mockRedisGet).not.toHaveBeenCalled()
      expect(mockRedisSet).not.toHaveBeenCalled()
    })

    it('Redis indisponible (get null, set false) : la réponse part quand même', async () => {
      mockRedisSet.mockResolvedValue(false)
      const res = await appeler()
      expect(res.data).toEqual(COUNTS)
    })

    it('isolation : deux personnes, deux clés', async () => {
      await appeler()
      const moi = derniereCle()
      await appeler({ user: { id: 'user-2' } })
      expect(derniereCle()).toMatch(/^relations:counts:user-2:/)
      expect(derniereCle()).not.toBe(moi)
      expect(mockGetCounts).toHaveBeenLastCalledWith('user-2')
    })
  })

  describe('rate limit', () => {
    it('l’entrée existe, par personne, au-dessus du défaut', () => {
      const config = RATE_LIMIT_CONFIGS['/api/stats/relations']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
      expect(config.maxRequests).toBeGreaterThan(RATE_LIMIT_CONFIGS.default.maxRequests)
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/stats/relations']
      const moi = `relations-counts-${Date.now()}`
      for (let i = 0; i < maxRequests; i++) {
        expect((await checkRateLimit('/api/stats/relations', moi)).allowed).toBe(true)
      }
      expect((await checkRateLimit('/api/stats/relations', moi)).allowed).toBe(false)
      expect((await checkRateLimit('/api/stats/relations', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
