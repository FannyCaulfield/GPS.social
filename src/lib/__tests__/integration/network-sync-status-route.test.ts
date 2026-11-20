import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * GET /api/network-sync/status — l'écran d'attente d'un sync API (BACK 03).
 *
 * Fige le contrat que l'écran 4 de l'onboarding consomme : `{ jobs, allDone, hasOnboarded }`.
 * La route et le service sont réels ; les deux repositories sont mockés.
 * Lancer avec `TEST_SKIP_DB=1`. L'isolation entre deux personnes sur une vraie base est dans
 * `pg-network-sync-jobs-repository.test.ts`.
 */

const mockGetLatestJobs = vi.fn()
const mockMarkOnboarded = vi.fn()
const mockLogWarning = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/jobs/pg-network-sync-jobs-repository', () => ({
  pgNetworkSyncJobsRepository: { getLatestJobsForUser: mockGetLatestJobs },
}))

vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { markOnboarded: mockMarkOnboarded },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', has_onboarded: false } }
const JOURNAL_WORKER = 'UNKNOWN_ERROR: connect ECONNRESET at /app/src/network/services/relationsFetchService.ts:88'

const job = (extra: Record<string, unknown> = {}) => ({
  id: '42',
  user_id: 'user-1',
  provider: 'bluesky',
  scope: 'full_sync',
  status: 'running',
  attempt_count: 1,
  next_retry_at: null,
  last_error: null,
  payload: null,
  created_at: '2026-09-18T10:00:00.000Z',
  started_at: '2026-09-18T10:00:01.000Z',
  finished_at: null,
  ...extra,
})

const finished = (status: string, extra: Record<string, unknown> = {}) =>
  job({
    status,
    finished_at: '2026-09-18T10:00:09.000Z',
    payload: { phase: 'completed', followers_fetched: 12, followings_fetched: 30, fetched_total: 42 },
    ...extra,
  })

async function appeler(query = '', session: any = SESSION) {
  const { GET } = await import('@/app/api/network-sync/status/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams(query) } }, {}, session)
}

describe('GET /api/network-sync/status', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockGetLatestJobs.mockResolvedValue([])
    mockMarkOnboarded.mockResolvedValue(true)
  })

  describe('cas nominal', () => {
    it('job en cours : pas fini, pas de code, has_onboarded intact', async () => {
      mockGetLatestJobs.mockResolvedValue([job()])
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.allDone).toBe(false)
      expect(res.data.hasOnboarded).toBe(false)
      expect(res.data.jobs).toEqual([
        {
          id: '42',
          provider: 'bluesky',
          scope: 'full_sync',
          status: 'running',
          done: false,
          phase: null,
          processedItems: null,
          followersFetched: null,
          followingsFetched: null,
          expectedTotal: null,
          attemptCount: 1,
          nextRetryAt: null,
          createdAt: '2026-09-18T10:00:00.000Z',
          startedAt: '2026-09-18T10:00:01.000Z',
          finishedAt: null,
          error: null,
        },
      ])
      expect(mockMarkOnboarded).not.toHaveBeenCalled()
    })

    it('job terminé : compteurs lus dans payload, allDone à true', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success')])
      const res = await appeler()
      expect(res.data.allDone).toBe(true)
      expect(res.data.jobs[0]).toMatchObject({
        status: 'success',
        done: true,
        phase: 'completed',
        processedItems: 42,
        followersFetched: 12,
        followingsFetched: 30,
        expectedTotal: null,
        error: null,
      })
    })

    it('job terminé par un worker qui publie expected_total : exposé pour le compteur après rechargement', async () => {
      mockGetLatestJobs.mockResolvedValue([
        finished('success', { payload: { phase: 'completed', fetched_total: 3180, expected_total: 3200 } }),
      ])
      const res = await appeler()
      expect(res.data.jobs[0]).toMatchObject({ processedItems: 3180, expectedTotal: 3200 })
    })

    it('mélange : un provider fini, un autre en cours → allDone à false', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success'), job({ id: '43', provider: 'mastodon', status: 'pending' })])
      const res = await appeler()
      expect(res.data.jobs.map((j: any) => [j.provider, j.done])).toEqual([['bluesky', true], ['mastodon', false]])
      expect(res.data.allDone).toBe(false)
    })

    it('retrying n’est pas terminal, et le prochain essai est exposé', async () => {
      mockGetLatestJobs.mockResolvedValue([job({ status: 'retrying', next_retry_at: '2026-09-18T10:10:00.000Z', last_error: JOURNAL_WORKER })])
      const res = await appeler()
      expect(res.data.jobs[0]).toMatchObject({ status: 'retrying', done: false, nextRetryAt: '2026-09-18T10:10:00.000Z', error: null })
      expect(JSON.stringify(res.data)).not.toContain('ECONNRESET')
    })

    it('aucun job : liste vide et allDone à FALSE — la mise en file peut ne pas être encore faite', async () => {
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ jobs: [], allDone: false, hasOnboarded: false })
    })
  })

  describe('paramètre provider', () => {
    it('sans provider : tous les providers de la personne', async () => {
      await appeler()
      expect(mockGetLatestJobs).toHaveBeenCalledWith('user-1', undefined)
    })

    it('provider transmis au repository', async () => {
      await appeler('provider=mastodon')
      expect(mockGetLatestJobs).toHaveBeenCalledWith('user-1', 'mastodon')
    })

    it('fediverse est ramené à mastodon', async () => {
      await appeler('provider=fediverse')
      expect(mockGetLatestJobs).toHaveBeenCalledWith('user-1', 'mastodon')
    })

    it('400 ERR_SRV_VALIDATION sur un provider inconnu', async () => {
      const res = await appeler('provider=twitter')
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(mockGetLatestJobs).not.toHaveBeenCalled()
    })
  })

  describe('job en échec', () => {
    it('failed → ERR_JOB_FAILED, et le journal du worker ne sort pas de la réponse', async () => {
      mockGetLatestJobs.mockResolvedValue([job({ status: 'failed', finished_at: '2026-09-18T10:00:05.000Z', last_error: JOURNAL_WORKER })])
      const res = await appeler()
      expect(res.data.allDone).toBe(true)
      expect(res.data.jobs[0]).toMatchObject({ status: 'failed', done: true, code: 'ERR_JOB_FAILED', error: 'Network sync job failed' })
      expect(JSON.stringify(res.data)).not.toContain('relationsFetchService')
      expect(mockLogWarning).toHaveBeenCalledWith(
        'Service', 'networkSyncStatusService.getStatus', 'Network sync job failed', 'user-1',
        expect.objectContaining({ lastError: JOURNAL_WORKER }),
      )
    })

    it('needs_reauth → ERR_AUTH_REAUTH_REQUIRED, distinct d’un échec générique', async () => {
      mockGetLatestJobs.mockResolvedValue([job({ status: 'needs_reauth', finished_at: '2026-09-18T10:00:05.000Z', last_error: 'TOKEN_EXPIRED: invalid_grant' })])
      const res = await appeler()
      expect(res.data.jobs[0]).toMatchObject({ status: 'needs_reauth', done: true, code: 'ERR_AUTH_REAUTH_REQUIRED' })
      expect(JSON.stringify(res.data)).not.toContain('invalid_grant')
    })

    it('cancelled est terminal, sans code d’erreur', async () => {
      mockGetLatestJobs.mockResolvedValue([job({ status: 'cancelled', finished_at: '2026-09-18T10:00:05.000Z' })])
      const res = await appeler()
      expect(res.data.jobs[0]).toMatchObject({ done: true, error: null })
      expect(res.data.jobs[0].code).toBeUndefined()
    })
  })

  describe('has_onboarded (décision du 2026-09-18)', () => {
    it('success → posé', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success')])
      const res = await appeler()
      expect(mockMarkOnboarded).toHaveBeenCalledWith('user-1')
      expect(res.data.hasOnboarded).toBe(true)
    })

    it('partial → posé', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('partial', { last_error: 'relations_partially_persisted' })])
      const res = await appeler()
      expect(mockMarkOnboarded).toHaveBeenCalledWith('user-1')
      expect(res.data.hasOnboarded).toBe(true)
    })

    it('success avec 0 abonné et 0 abonnement → posé', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success', { payload: { phase: 'completed', followers_fetched: 0, followings_fetched: 0, fetched_total: 0 } })])
      const res = await appeler()
      expect(res.data.jobs[0].processedItems).toBe(0)
      expect(mockMarkOnboarded).toHaveBeenCalledWith('user-1')
      expect(res.data.hasOnboarded).toBe(true)
    })

    it('un seul provider réussi suffit, même si un autre a échoué', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success'), job({ id: '43', provider: 'mastodon', status: 'failed' })])
      const res = await appeler()
      expect(res.data.hasOnboarded).toBe(true)
    })

    it.each(['pending', 'running', 'retrying', 'failed', 'needs_reauth', 'cancelled'])('%s → pas posé', async (status) => {
      mockGetLatestJobs.mockResolvedValue([job({ status })])
      const res = await appeler()
      expect(mockMarkOnboarded).not.toHaveBeenCalled()
      expect(res.data.hasOnboarded).toBe(false)
    })

    it('déjà onboardée : aucune écriture', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success')])
      const res = await appeler('', { user: { id: 'user-1', has_onboarded: true } })
      expect(mockMarkOnboarded).not.toHaveBeenCalled()
      expect(res.data.hasOnboarded).toBe(true)
    })

    it('l’écriture échoue : l’état des jobs est servi quand même, hasOnboarded reste false', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('success')])
      mockMarkOnboarded.mockRejectedValue(new Error('deadlock detected'))
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.allDone).toBe(true)
      expect(res.data.hasOnboarded).toBe(false)
    })
  })

  describe('isolation', () => {
    it('le repository n’est interrogé qu’avec l’id de la session, jamais un id venu de l’URL', async () => {
      await appeler('provider=bluesky', { user: { id: 'user-2', has_onboarded: false } })
      expect(mockGetLatestJobs).toHaveBeenCalledTimes(1)
      expect(mockGetLatestJobs).toHaveBeenCalledWith('user-2', 'bluesky')
    })

    it('400 sur un paramètre user_id : le schéma est strict', async () => {
      const res = await appeler('user_id=user-2')
      expect(res.status).toBe(400)
      expect(mockGetLatestJobs).not.toHaveBeenCalled()
    })

    it('la réponse ne porte ni user_id, ni payload brut, ni last_error', async () => {
      mockGetLatestJobs.mockResolvedValue([finished('partial', { last_error: JOURNAL_WORKER, payload: { phase: 'completed', fetched_total: 1, provider_account_id: 'did:plc:secret' } })])
      const res = await appeler()
      const corps = JSON.stringify(res.data)
      expect(corps).not.toContain('user_id')
      expect(corps).not.toContain('did:plc:secret')
      expect(corps).not.toContain('ECONNRESET')
    })

    it('401 ERR_AUTH_REQUIRED sans session', async () => {
      const res = await appeler('', { user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockGetLatestJobs).not.toHaveBeenCalled()
    })
  })

  describe('panne de notre côté', () => {
    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable', async () => {
      mockGetLatestJobs.mockRejectedValue(Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' }))
      const res = await appeler()
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500 ERR_SRV_INTERNAL sur une erreur non classée', async () => {
      mockGetLatestJobs.mockRejectedValue(new Error('relation "jobs.network_sync_jobs" does not exist'))
      const res = await appeler()
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to fetch network sync status')
    })
  })

  describe('rate limit', () => {
    it('l’entrée existe, par personne, et laisse passer un appel toutes les 3 s', () => {
      const config = RATE_LIMIT_CONFIGS['/api/network-sync/status']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
      expect(config.maxRequests).toBeGreaterThanOrEqual(config.windowMs / 3000)
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/network-sync/status']
      const moi = `rl-test-${Date.now()}`
      for (let i = 0; i < maxRequests; i += 1) {
        expect((await checkRateLimit('/api/network-sync/status', moi)).allowed).toBe(true)
      }
      const refus = await checkRateLimit('/api/network-sync/status', moi)
      expect(refus.allowed).toBe(false)
      expect(refus.retryAfter).toBeGreaterThan(0)
      expect((await checkRateLimit('/api/network-sync/status', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
