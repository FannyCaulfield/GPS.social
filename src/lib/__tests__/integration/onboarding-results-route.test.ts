import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/onboarding/results — l'écran Résultat de l'onboarding v3.
 *
 * Fige le contrat `{ sources: [{ provider, status, contacts, matched, jobFinishedAt }] }`, le cache
 * et le renommage Fediverse. La route et le service sont réels ; repository, Redis et instances
 * sont mockés. Lancer avec `TEST_SKIP_DB=1`. Le calcul lui-même (dédoublonnage, source en cours,
 * isolation entre deux personnes) est testé sur une vraie base dans
 * `pg-onboarding-results-repository.test.ts`.
 */

const mockGetResults = vi.fn()
const mockGetFingerprint = vi.fn()
const mockRedisGet = vi.fn()
const mockRedisSet = vi.fn()
const mockGetInstance = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/network/pg-onboarding-results-repository', () => ({
  pgOnboardingResultsRepository: { getResults: mockGetResults, getJobsFingerprint: mockGetFingerprint },
}))

vi.mock('@/lib/redis', () => ({
  redis: { get: mockRedisGet, set: mockRedisSet },
}))

vi.mock('@/lib/repositories/instances/pg-fediverse-instance-repository', () => ({
  pgFediverseInstanceRepository: { getInstance: mockGetInstance },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', social_accounts: [] as any[] } }
const FIN = '2026-09-22T10:00:00.000Z'

const row = (provider: string, extra: Record<string, unknown> = {}) => ({
  provider,
  status: 'success',
  contacts: 120,
  matched: 30,
  job_finished_at: FIN,
  ...extra,
})

async function appeler(session: any = SESSION) {
  const { GET } = await import('@/app/api/onboarding/results/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams() } }, {}, session)
}

describe('GET /api/onboarding/results', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetFingerprint.mockResolvedValue('fp-1')
    mockGetResults.mockResolvedValue([])
    mockRedisGet.mockResolvedValue(null)
    mockRedisSet.mockResolvedValue(true)
    mockGetInstance.mockResolvedValue(null)
  })

  describe('contrat', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans toucher la base', async () => {
      const res = await appeler({ user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockGetResults).not.toHaveBeenCalled()
      expect(mockGetFingerprint).not.toHaveBeenCalled()
    })

    it('aucun job terminal : { sources: [] }', async () => {
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ sources: [] })
    })

    it('archive X terminée : contacts, matched et date repris tels quels, en camelCase', async () => {
      mockGetResults.mockResolvedValue([row('twitter', { contacts: 51, matched: 5 })])
      const res = await appeler()
      expect(res.data).toEqual({
        sources: [{ provider: 'twitter', status: 'success', contacts: 51, matched: 5, jobFinishedAt: FIN }],
      })
    })

    it('source failed ou needs_reauth : présente, à 0, pas d’erreur HTTP', async () => {
      mockGetResults.mockResolvedValue([
        row('bluesky', { status: 'failed', contacts: 0, matched: 0 }),
        row('youtube', { status: 'needs_reauth', contacts: 0, matched: 0 }),
      ])
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.sources).toEqual([
        { provider: 'bluesky', status: 'failed', contacts: 0, matched: 0, jobFinishedAt: FIN },
        { provider: 'youtube', status: 'needs_reauth', contacts: 0, matched: 0, jobFinishedAt: FIN },
      ])
    })

    it('la réponse ne porte que les cinq champs du contrat', async () => {
      mockGetResults.mockResolvedValue([row('linkedin', { matched: 0 })])
      const res = await appeler()
      expect(Object.keys(res.data.sources[0]).sort()).toEqual(['contacts', 'jobFinishedAt', 'matched', 'provider', 'status'])
      expect(JSON.stringify(res.data)).not.toContain('user-1')
    })
  })

  describe('Eurosky et Fediverse', () => {
    it('un compte Eurosky reste rangé sous bluesky', async () => {
      mockGetResults.mockResolvedValue([row('bluesky')])
      const res = await appeler({ user: { id: 'user-1', social_accounts: [{ provider: 'bluesky', username: 'moi.eurosky.social' }] } })
      expect(res.data.sources.map((s: any) => s.provider)).toEqual(['bluesky'])
    })

    it('mastodon sur une instance Fediverse enregistrée (Pixelfed) → fediverse', async () => {
      mockGetResults.mockResolvedValue([row('mastodon')])
      mockGetInstance.mockResolvedValue({ instance_type: 'pixelfed' })
      const res = await appeler({ user: { id: 'user-1', social_accounts: [{ provider: 'mastodon', instance: 'https://pixelfed.social' }] } })
      expect(mockGetInstance).toHaveBeenCalledWith('pixelfed.social')
      expect(res.data.sources[0].provider).toBe('fediverse')
    })

    it('mastodon sur un serveur Mastodon → mastodon', async () => {
      mockGetResults.mockResolvedValue([row('mastodon')])
      const res = await appeler({ user: { id: 'user-1', social_accounts: [{ provider: 'mastodon', instance: 'https://piaille.fr' }] } })
      expect(res.data.sources[0].provider).toBe('mastodon')
    })

    it('la recherche d’instance échoue : on retombe sur mastodon', async () => {
      mockGetResults.mockResolvedValue([row('mastodon')])
      mockGetInstance.mockRejectedValue(new Error('connection refused'))
      const res = await appeler({ user: { id: 'user-1', social_accounts: [{ provider: 'mastodon', instance: 'https://pixelfed.social' }] } })
      expect(res.status).toBeUndefined()
      expect(res.data.sources[0].provider).toBe('mastodon')
    })

    it('pas de source mastodon : aucune recherche d’instance', async () => {
      mockGetResults.mockResolvedValue([row('twitter')])
      await appeler({ user: { id: 'user-1', social_accounts: [{ provider: 'mastodon', instance: 'https://pixelfed.social' }] } })
      expect(mockGetInstance).not.toHaveBeenCalled()
    })
  })

  describe('cache', () => {
    it('clé par personne et par état des jobs, 5 min', async () => {
      mockGetResults.mockResolvedValue([row('twitter')])
      await appeler()
      expect(mockRedisGet).toHaveBeenCalledWith('onboarding:results:user-1:fp-1')
      expect(mockRedisSet).toHaveBeenCalledWith('onboarding:results:user-1:fp-1', expect.any(String), 300)
    })

    it('présent en cache : servi sans recalcul', async () => {
      const cached = { sources: [{ provider: 'twitter', status: 'success', contacts: 9, matched: 1, jobFinishedAt: FIN }] }
      mockRedisGet.mockResolvedValue(JSON.stringify(cached))
      const res = await appeler()
      expect(res.data).toEqual(cached)
      expect(mockGetResults).not.toHaveBeenCalled()
    })

    it('un job qui se termine change l’empreinte, donc la clé : l’ancien résultat n’est pas relu', async () => {
      mockGetFingerprint.mockResolvedValue('fp-2')
      await appeler()
      expect(mockRedisGet).toHaveBeenCalledWith('onboarding:results:user-1:fp-2')
      expect(mockGetResults).toHaveBeenCalledTimes(1)
    })

    it('entrée illisible : recalcul', async () => {
      mockRedisGet.mockResolvedValue('{pas du json')
      mockGetResults.mockResolvedValue([row('twitter')])
      const res = await appeler()
      expect(res.data.sources).toHaveLength(1)
      expect(mockGetResults).toHaveBeenCalledTimes(1)
    })

    it('Redis indisponible (get null, set false) : le résultat est servi quand même', async () => {
      mockRedisSet.mockResolvedValue(false)
      mockGetResults.mockResolvedValue([row('twitter')])
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.sources).toHaveLength(1)
    })
  })

  describe('isolation', () => {
    it('la base n’est interrogée qu’avec l’id de la session', async () => {
      await appeler({ user: { id: 'user-2', social_accounts: [] } })
      expect(mockGetFingerprint).toHaveBeenCalledWith('user-2')
      expect(mockGetResults).toHaveBeenCalledWith('user-2')
      expect(mockRedisGet).toHaveBeenCalledWith('onboarding:results:user-2:fp-1')
    })
  })

  describe('panne de notre côté', () => {
    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable', async () => {
      mockGetFingerprint.mockRejectedValue(Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' }))
      const res = await appeler()
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500 ERR_SRV_INTERNAL si la fonction manque (039 non appliquée)', async () => {
      mockGetResults.mockRejectedValue(new Error('function network.get_onboarding_results(uuid) does not exist'))
      const res = await appeler()
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to fetch onboarding results')
    })
  })

  describe('rate limit', () => {
    it('l’entrée existe, par personne', () => {
      const config = RATE_LIMIT_CONFIGS['/api/onboarding/results']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/onboarding/results']
      const moi = `rl-results-${Date.now()}`
      for (let i = 0; i < maxRequests; i += 1) {
        expect((await checkRateLimit('/api/onboarding/results', moi)).allowed).toBe(true)
      }
      expect((await checkRateLimit('/api/onboarding/results', moi)).allowed).toBe(false)
      expect((await checkRateLimit('/api/onboarding/results', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
