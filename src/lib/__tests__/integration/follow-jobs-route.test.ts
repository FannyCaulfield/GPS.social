import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * POST /api/follow-jobs, GET /api/follow-jobs/status et le passage d'automatic_reconnect à true
 * — le job de follow de l'écran Relations v3. Routes et service réels ; middleware, repository,
 * Redis et logger mockés (`TEST_SKIP_DB=1`). Les fonctions SQL (migration 043) sont testées sur
 * vraie base dans pg-follow-jobs-repository.test.ts.
 */

const mockEnqueue = vi.fn()
const mockEnqueueFeedAuthor = vi.fn()
const mockEnqueueSearchAccount = vi.fn()
const mockGetStatus = vi.fn()
const mockLpush = vi.fn()
const mockRedisSet = vi.fn()
const mockUpdateUser = vi.fn()
const mockSetAutomaticReconnect = vi.fn()
const mockGetUser = vi.fn()
const mockGetAutomaticReconnectState = vi.fn()
const mockConfirmAutomaticReconnect = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/jobs/pg-follow-jobs-repository', () => ({
  pgFollowJobsRepository: { enqueue: mockEnqueue, enqueueFeedAuthor: mockEnqueueFeedAuthor, enqueueSearchAccount: mockEnqueueSearchAccount, getStatus: mockGetStatus },
}))
vi.mock('@/lib/repositories/auth/pg-user-repository', () => ({
  pgUserRepository: { updateUser: mockUpdateUser, getUser: mockGetUser },
}))
vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({
  pgConsentRepository: {
    setAutomaticReconnect: mockSetAutomaticReconnect,
    getAutomaticReconnectState: mockGetAutomaticReconnectState,
    confirmAutomaticReconnect: mockConfirmAutomaticReconnect,
  },
}))
vi.mock('@/lib/redis', () => ({ redis: { lpush: mockLpush, set: mockRedisSet } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const JOB_ID = '7f1c2a4e-1111-4222-8333-444455556666'

function statusRow(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID, status: 'pending', total: 2, done: 0,
    counts: { bluesky: { pending: 2 } }, resume_at: null, reauth_provider: null, resolving: false,
    triggered_by: 'relations', finished_at: null,
    ...overrides,
  }
}

const request = (params: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function post(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/follow-jobs/route')
  return (POST as any)(request(), body, session)
}

async function status(params: Record<string, string> = {}, session: any = SESSION) {
  const { GET } = await import('@/app/api/follow-jobs/status/route')
  return (GET as any)(request(params), {}, session)
}

async function confirmAutomaticReconnect(session: any = SESSION) {
  const { POST } = await import('@/app/api/users/automatic-reconnect/confirm/route')
  return (POST as any)({ ...request(), headers: new Headers({ 'x-real-ip': '203.0.113.7', 'user-agent': 'UA' }) }, {}, session)
}

/** Réglage allumé et déjà confirmé (ligne d'après la livraison) : la question « on continue ? » n'est pas due. */
const CONFIRMED = { enabled: true, line: { at: '2026-12-20T10:00:00.000Z', origin: 'settings' } }

async function setAutomaticReconnect(value: boolean) {
  const { POST } = await import('@/app/api/users/automatic-reconnect/route')
  return (POST as any)({ ...request(), headers: new Headers() }, { automatic_reconnect: value }, SESSION)
}

describe('job de follow — routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    process.env.FOLLOW_JOBS_ENABLED = 'true'
    mockEnqueue.mockResolvedValue(JOB_ID)
    mockSetAutomaticReconnect.mockResolvedValue({ changed: true })
    mockEnqueueFeedAuthor.mockResolvedValue(JOB_ID)
    mockEnqueueSearchAccount.mockResolvedValue(JOB_ID)
    mockGetStatus.mockResolvedValue(statusRow())
    mockLpush.mockResolvedValue(1)
    mockRedisSet.mockResolvedValue(true)
    mockUpdateUser.mockResolvedValue(undefined)
    mockGetUser.mockResolvedValue({ id: 'user-1', automatic_reconnect: true })
    mockGetAutomaticReconnectState.mockResolvedValue(CONFIRMED)
    mockConfirmAutomaticReconnect.mockResolvedValue({ confirmed: true })
  })

  afterEach(() => {
    delete process.env.FOLLOW_JOBS_ENABLED
  })

  describe('POST /api/follow-jobs — auteur du feed (F8)', () => {
    const AUTHOR = '00000000-0000-4000-8000-0000000000f8'

    it('seule l’identité part à la base, par l’entrée dédiée ; le worker est réveillé', async () => {
      const res = await post({ feedAuthor: AUTHOR })
      expect(res.status).toBeUndefined()
      expect(mockEnqueueFeedAuthor).toHaveBeenCalledWith('user-1', AUTHOR, null)
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(mockLpush).toHaveBeenCalledTimes(1)
      expect(res.data.job.jobId).toBe(JOB_ID)
    })

    it('un réseau choisi est transmis', async () => {
      await post({ feedAuthor: AUTHOR, networks: ['mastodon'] })
      expect(mockEnqueueFeedAuthor).toHaveBeenCalledWith('user-1', AUTHOR, ['mastodon'])
    })

    it('rien à suivre (non consentant, soi-même, déjà suivi, réseau non lié, identité d’autrui) : { job: null }, worker pas réveillé', async () => {
      mockEnqueueFeedAuthor.mockResolvedValueOnce(null)
      const res = await post({ feedAuthor: AUTHOR })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ job: null })
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('400 : identité mal formée, mélange avec une sélection ou « tout suivre », cible reçue du navigateur', async () => {
      for (const body of [
        { feedAuthor: 'abc' },
        { feedAuthor: AUTHOR, identityIds: [AUTHOR] },
        { feedAuthor: AUTHOR, all: true },
        { feedAuthor: AUTHOR, did: 'did:plc:autre' },
        { feedAuthor: AUTHOR, handle: 'autre.bsky.social' },
        { feedAuthor: AUTHOR, networks: ['twitter'] },
      ]) {
        const res = await post(body)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockEnqueueFeedAuthor).not.toHaveBeenCalled()
    })

    it('file fermée : 503, rien en base ; entrée refusée par la base (22023) : 400', async () => {
      delete process.env.FOLLOW_JOBS_ENABLED
      const closed = await post({ feedAuthor: AUTHOR })
      expect(closed.status).toBe(503)
      expect(mockEnqueueFeedAuthor).not.toHaveBeenCalled()

      process.env.FOLLOW_JOBS_ENABLED = 'true'
      mockEnqueueFeedAuthor.mockRejectedValueOnce(Object.assign(new Error('follow_job: unknown network'), { code: '22023' }))
      const refused = await post({ feedAuthor: AUTHOR })
      expect(refused.status).toBe(400)
      expect(refused.data.code).toBe('ERR_SRV_VALIDATION')
    })

    it('401 sans session', async () => {
      const res = await post({ feedAuthor: AUTHOR }, { user: null })
      expect(res.status).toBe(401)
      expect(mockEnqueueFeedAuthor).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/follow-jobs — résultat de la recherche (S3, 064)', () => {
    const ACCOUNT = '00000000-0000-4000-8000-0000000000a3'

    it('seule l’identité part à la base, par l’entrée de la recherche ; le worker est réveillé', async () => {
      const res = await post({ searchAccount: ACCOUNT })
      expect(res.status).toBeUndefined()
      expect(mockEnqueueSearchAccount).toHaveBeenCalledWith('user-1', ACCOUNT, null)
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(mockEnqueueFeedAuthor).not.toHaveBeenCalled()
      expect(mockLpush).toHaveBeenCalledTimes(1)
      expect(res.data.job.jobId).toBe(JOB_ID)

      await post({ searchAccount: ACCOUNT, networks: ['bluesky'] })
      expect(mockEnqueueSearchAccount).toHaveBeenLastCalledWith('user-1', ACCOUNT, ['bluesky'])
    })

    it('le déclencheur `search` est rendu tel quel', async () => {
      mockGetStatus.mockResolvedValueOnce(statusRow({ triggered_by: 'search' }))
      const res = await post({ searchAccount: ACCOUNT })
      expect(res.data.job.triggeredBy).toBe('search')
    })

    it('rien à suivre (non montrable, soi-même, déjà suivi, réseau non lié) : { job: null }, worker pas réveillé', async () => {
      mockEnqueueSearchAccount.mockResolvedValueOnce(null)
      const res = await post({ searchAccount: ACCOUNT })
      expect(res.data).toEqual({ job: null })
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('400 : identité mal formée, mélange avec une autre entrée, cible reçue du navigateur', async () => {
      for (const body of [
        { searchAccount: 'x:123' },
        { searchAccount: ACCOUNT, feedAuthor: ACCOUNT },
        { searchAccount: ACCOUNT, identityIds: [ACCOUNT] },
        { searchAccount: ACCOUNT, all: true },
        { searchAccount: ACCOUNT, handle: 'autre.bsky.social' },
        { searchAccount: ACCOUNT, networks: ['twitter'] },
      ]) {
        const res = await post(body)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockEnqueueSearchAccount).not.toHaveBeenCalled()
    })

    it('file fermée : 503 ; entrée refusée par la base (22023) : 400 ; 401 sans session', async () => {
      delete process.env.FOLLOW_JOBS_ENABLED
      expect((await post({ searchAccount: ACCOUNT })).status).toBe(503)
      expect(mockEnqueueSearchAccount).not.toHaveBeenCalled()

      process.env.FOLLOW_JOBS_ENABLED = 'true'
      mockEnqueueSearchAccount.mockRejectedValueOnce(Object.assign(new Error('follow_job: unknown network'), { code: '22023' }))
      expect((await post({ searchAccount: ACCOUNT })).status).toBe(400)
      expect((await post({ searchAccount: ACCOUNT }, { user: null })).status).toBe(401)
    })
  })

  describe('POST /api/follow-jobs', () => {
    it('401 ERR_AUTH_REQUIRED sans session, sans toucher la base', async () => {
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] }, { user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('400 ERR_SRV_VALIDATION : corps vide, identité invalide, id X (avant 048), trop de cibles, réseau inconnu, champ en trop', async () => {
      const cas: unknown[] = [
        {},
        { identityIds: [] },
        { identityIds: ['abc'] },
        // L'ancien corps (id X) n'est plus accepté : la clé est l'identité depuis 048.
        { nodeIds: ['12'] },
        { identityIds: Array.from({ length: 1001 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) },
        { identityIds: ['00000000-0000-4000-8000-000000000012'], networks: ['twitter'] },
        { identityIds: ['00000000-0000-4000-8000-000000000012'], networks: [] },
        { all: false },
        { identityIds: ['00000000-0000-4000-8000-000000000012'], all: true },
        // Ce que send_follow acceptait du navigateur et que cette route refuse :
        { identityIds: ['00000000-0000-4000-8000-000000000012'], bluesky_handle: 'autre.bsky.social' },
      ]
      for (const body of cas) {
        const res = await post(body)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('une sélection : seules des identités partent à la base, dédoublonnées, et le worker est réveillé', async () => {
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000034', '00000000-0000-4000-8000-000000000012'] })

      expect(res.status).toBeUndefined()
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', ['00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000034'], null, 'relations')
      expect(mockLpush).toHaveBeenCalledWith('follow:pending', JSON.stringify({ id: JOB_ID, job_id: JOB_ID }))
      expect(mockRedisSet).toHaveBeenCalledWith(`worker_runtime:follow_job:queued:${JOB_ID}`, '1', 60)
      expect(mockGetStatus).toHaveBeenCalledWith('user-1', JOB_ID)
      expect(res.data).toEqual({
        job: {
          jobId: JOB_ID, state: 'running', total: 2, done: 0, resolving: false,
          counts: { bluesky: { pending: 2 } }, resumeAt: null, reauthProvider: null, errorCode: null,
          triggeredBy: 'relations', finishedAt: null,
        },
      })
    })

    it('un réseau choisi est transmis', async () => {
      await post({ identityIds: ['00000000-0000-4000-8000-000000000012'], networks: ['mastodon'] })
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', ['00000000-0000-4000-8000-000000000012'], ['mastodon'], 'relations')
    })

    it('tout À suivre : aucune cible transmise, le worker résoudra', async () => {
      mockGetStatus.mockResolvedValue(statusRow({ total: 0, counts: {}, resolving: true }))
      const res = await post({ all: true })
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', null, null, 'relations')
      expect(res.data.job).toMatchObject({ state: 'running', total: 0, resolving: true })
    })

    it('rien à suivre : { job: null }, le worker n’est pas réveillé', async () => {
      mockEnqueue.mockResolvedValue(null)
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ job: null })
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('Redis en panne : le job existe quand même, la réponse est normale', async () => {
      mockLpush.mockRejectedValue(new Error('redis down'))
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })
      expect(res.status).toBeUndefined()
      expect(res.data.job.jobId).toBe(JOB_ID)
    })

    it('400 quand la base refuse l’entrée (22023)', async () => {
      mockEnqueue.mockRejectedValue(Object.assign(new Error('follow_job: unknown network'), { code: '22023' }))
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })

    it('503 ERR_SRV_UNAVAILABLE tant que la file n’est pas ouverte, sans créer de job', async () => {
      delete process.env.FOLLOW_JOBS_ENABLED
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('503 base injoignable, 500 sinon', async () => {
      mockEnqueue.mockRejectedValue(Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' }))
      expect((await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })).data.code).toBe('ERR_SRV_UNAVAILABLE')

      mockEnqueue.mockRejectedValue(new Error('function jobs.enqueue_follow_job does not exist'))
      const res = await post({ identityIds: ['00000000-0000-4000-8000-000000000012'] })
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to start follow job')
    })
  })

  describe('POST /api/follow-jobs — « tout suivre » relancé sans clic (reconnexion automatique, 17/12)', () => {
    const FINISHED_LONG_AGO = '2026-01-01T00:00:00.000Z'

    it('fin de l’onboarding, fin d’une récupération : « tout suivre » au titre de la reconnexion automatique', async () => {
      mockGetStatus.mockResolvedValue(statusRow({ total: 0, counts: {}, resolving: true, triggered_by: 'automatic_reconnect' }))
      for (const moment of ['onboarding', 'sync_done']) {
        const res = await post({ automatic: moment })
        expect(res.status).toBeUndefined()
        expect(res.data.job).toMatchObject({ jobId: JOB_ID, resolving: true, triggeredBy: 'automatic_reconnect' })
      }
      expect(mockEnqueue).toHaveBeenCalledTimes(2)
      expect(mockEnqueue).toHaveBeenNthCalledWith(1, 'user-1', null, null, 'automatic_reconnect')
      expect(mockGetAutomaticReconnectState).toHaveBeenCalledWith('user-1')
    })

    it('réglage à false en base, ou file fermée : { job: null }, jamais 503, rien en base', async () => {
      mockGetAutomaticReconnectState.mockResolvedValue({ ...CONFIRMED, enabled: false })
      expect((await post({ automatic: 'sync_done' })).data).toEqual({ job: null })
      mockGetAutomaticReconnectState.mockResolvedValue(null)
      expect((await post({ automatic: 'catchup' })).data).toEqual({ job: null })
      mockGetAutomaticReconnectState.mockResolvedValue(CONFIRMED)
      delete process.env.FOLLOW_JOBS_ENABLED
      const closed = await post({ automatic: 'onboarding' })
      expect(closed.status).toBeUndefined()
      expect(closed.data).toEqual({ job: null })
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('rattrapage : dû sans job, ou après un suivi automatique fini depuis 24 h ou plus', async () => {
      mockGetStatus.mockResolvedValueOnce(null).mockResolvedValue(statusRow({ triggered_by: 'automatic_reconnect' }))
      expect((await post({ automatic: 'catchup' })).data.job.jobId).toBe(JOB_ID)
      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'success', triggered_by: 'automatic_reconnect', finished_at: FINISHED_LONG_AGO }))
      expect((await post({ automatic: 'catchup' })).data.job.jobId).toBe(JOB_ID)
      expect(mockEnqueue).toHaveBeenCalledTimes(2)
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', null, null, 'automatic_reconnect')
    })

    it('rattrapage pas dû : un suivi en cours, un suivi automatique fini il y a moins de 24 h → { job: null }, rien en base', async () => {
      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'running', triggered_by: 'relations' }))
      expect((await post({ automatic: 'catchup' })).data).toEqual({ job: null })
      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'partial', triggered_by: 'automatic_reconnect', finished_at: new Date(Date.now() - 60_000).toISOString() }))
      expect((await post({ automatic: 'catchup' })).data).toEqual({ job: null })
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('la question « on continue ? » pas répondue (18/12) : { job: null, confirm: true } aux trois moments, rien en base', async () => {
      const due = [
        { enabled: true, line: null },
        { enabled: true, line: { at: '2026-12-20T10:00:00.000Z', origin: 'default' } },
        { enabled: true, line: { at: '2026-11-02T10:00:00.000Z', origin: 'settings' } },
      ]
      for (const state of due) {
        mockGetAutomaticReconnectState.mockResolvedValue(state)
        for (const moment of ['onboarding', 'sync_done', 'catchup']) {
          const res = await post({ automatic: moment })
          expect(res.status).toBeUndefined()
          expect(res.data).toEqual({ job: null, confirm: true })
        }
      }
      expect(mockEnqueue).not.toHaveBeenCalled()
      // Pas même la lecture du dernier job pour le rattrapage : la question passe avant.
      expect(mockGetStatus).not.toHaveBeenCalled()
    })

    it('400 : moment inconnu, mélange avec une sélection ou des réseaux', async () => {
      for (const body of [{ automatic: 'login' }, { automatic: true }, { automatic: 'catchup', all: true }, { automatic: 'catchup', networks: ['mastodon'] }]) {
        const res = await post(body)
        expect(res.status).toBe(400)
      }
      expect(mockEnqueue).not.toHaveBeenCalled()
    })
  })

  describe('GET /api/follow-jobs/status', () => {
    it('401 sans session', async () => {
      const res = await status({}, { user: null })
      expect(res.status).toBe(401)
      expect(mockGetStatus).not.toHaveBeenCalled()
    })

    it('400 sur un jobId qui n’est pas un uuid, ou un paramètre en trop', async () => {
      const cas: Array<Record<string, string>> = [{ jobId: '12' }, { foo: '1' }]
      for (const params of cas) {
        const res = await status(params)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
    })

    it('sans jobId : le dernier job de la personne, ou { job: null }', async () => {
      const res = await status()
      expect(mockGetStatus).toHaveBeenCalledWith('user-1', null)
      expect(res.data.job.jobId).toBe(JOB_ID)

      mockGetStatus.mockResolvedValue(null)
      expect((await status()).data).toEqual({ job: null })
    })

    it('404 ERR_JOB_NOT_FOUND pour un job inconnu ou d’une autre personne (même réponse)', async () => {
      mockGetStatus.mockResolvedValue(null)
      const res = await status({ jobId: JOB_ID })
      expect(mockGetStatus).toHaveBeenCalledWith('user-1', JOB_ID)
      expect(res.status).toBe(404)
      expect(res.data.code).toBe('ERR_JOB_NOT_FOUND')
    })

    it('les sept états de la sheet, et qui a lancé le job', async () => {
      const cas: Array<[Record<string, unknown>, Record<string, unknown>]> = [
        [{ status: 'running', done: 1 }, { state: 'running', done: 1, errorCode: null }],
        [{ status: 'success', done: 2 }, { state: 'done', errorCode: null }],
        [{ status: 'partial', done: 2 }, { state: 'partial', errorCode: null }],
        [{ status: 'failed', done: 2 }, { state: 'failed', errorCode: 'ERR_JOB_FAILED' }],
        [{ status: 'paused', resume_at: '2026-09-29T14:00:00.000Z' }, { state: 'paused', resumeAt: '2026-09-29T14:00:00.000Z' }],
        [{ status: 'needs_reauth', reauth_provider: 'mastodon' }, { state: 'needs_reauth', reauthProvider: 'mastodon', errorCode: 'ERR_AUTH_REAUTH_REQUIRED' }],
        // Reconnexion automatique désactivée (054) : arrêté, pas un échec.
        [{ status: 'cancelled', triggered_by: 'automatic_reconnect' }, { state: 'cancelled', errorCode: null, triggeredBy: 'automatic_reconnect' }],
        [{ triggered_by: 'prospective' }, { triggeredBy: 'prospective' }],
        [{ triggered_by: 'inconnu' }, { triggeredBy: null }],
      ]
      for (const [row, attendu] of cas) {
        mockGetStatus.mockResolvedValue(statusRow(row))
        expect((await status()).data.job).toMatchObject(attendu)
      }
    })

    it('répond même quand la file est fermée (lecture seule)', async () => {
      delete process.env.FOLLOW_JOBS_ENABLED
      const res = await status()
      expect(res.status).toBeUndefined()
      expect(res.data.job.jobId).toBe(JOB_ID)
    })

    it('ne fuit ni l’id de la personne ni un message du worker', async () => {
      mockGetStatus.mockResolvedValue({ ...statusRow({ status: 'failed' }), last_error: 'secret du worker', user_id: 'user-1' })
      const res = await status()
      expect(JSON.stringify(res.data)).not.toContain('secret')
      expect(JSON.stringify(res.data)).not.toContain('user-1')
    })
  })

  describe('POST /api/users/automatic-reconnect', () => {
    it('passer à true lance « tout suivre » et rend l’état du job', async () => {
      mockGetStatus.mockResolvedValue(statusRow({ total: 0, counts: {}, resolving: true }))
      const res = await setAutomaticReconnect(true)

      expect(mockSetAutomaticReconnect).toHaveBeenCalledWith('user-1', true, { ip_address: null, user_agent: null }, 'settings')
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', null, null, 'automatic_reconnect')
      expect(res.data).toMatchObject({ success: true, automatic_reconnect: true, followJob: { jobId: JOB_ID, resolving: true } })
    })

    it('passer à false ne lance rien', async () => {
      const res = await setAutomaticReconnect(false)
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(res.data).toEqual({ success: true, automatic_reconnect: false, followJob: null })
    })

    it('file fermée : le réglage est enregistré, aucun job', async () => {
      delete process.env.FOLLOW_JOBS_ENABLED
      const res = await setAutomaticReconnect(true)
      expect(mockSetAutomaticReconnect).toHaveBeenCalled()
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(res.data).toEqual({ success: true, automatic_reconnect: true, followJob: null })
    })

    it('le job ne part pas : le réglage reste enregistré, pas d’erreur HTTP', async () => {
      mockEnqueue.mockRejectedValue(new Error('boom'))
      const res = await setAutomaticReconnect(true)
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ success: true, automatic_reconnect: true, followJob: null })
    })
  })

  describe('POST /api/users/automatic-reconnect/confirm (« Oui, continuer », 18/12)', () => {
    it('enregistre la réponse avec l’adresse et le navigateur, sans lancer de job', async () => {
      const res = await confirmAutomaticReconnect()
      expect(mockConfirmAutomaticReconnect).toHaveBeenCalledWith('user-1', { ip_address: '203.0.113.7', user_agent: 'UA' })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ confirmed: true })
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(mockSetAutomaticReconnect).not.toHaveBeenCalled()
    })

    it('réglage éteint entre-temps : { confirmed: false }, sans erreur', async () => {
      mockConfirmAutomaticReconnect.mockResolvedValue({ confirmed: false })
      const res = await confirmAutomaticReconnect()
      expect(res.data).toEqual({ confirmed: false })
    })

    it('401 sans session ; 500 ERR_SRV_INTERNAL si la base échoue', async () => {
      const anon = await confirmAutomaticReconnect({ user: {} })
      expect(anon.status).toBe(401)
      expect(anon.data.code).toBe('ERR_AUTH_REQUIRED')
      mockConfirmAutomaticReconnect.mockRejectedValue(new Error('boom'))
      const failed = await confirmAutomaticReconnect()
      expect(failed.status).toBe(500)
      expect(failed.data.code).toBe('ERR_SRV_INTERNAL')
    })

    it('a sa limite par personne', () => {
      const config = RATE_LIMIT_CONFIGS['/api/users/automatic-reconnect/confirm']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
    })
  })

  describe('rate limit', () => {
    it('l’entrée de lancement existe, par personne', () => {
      const config = RATE_LIMIT_CONFIGS['/api/follow-jobs']
      expect(config).toBeDefined()
      expect(config.identifier).toBe('userId')
    })

    it('bloque au-delà du plafond, sans toucher une autre personne', async () => {
      const { maxRequests } = RATE_LIMIT_CONFIGS['/api/follow-jobs']
      const moi = `rl-follow-jobs-${Date.now()}`
      for (let i = 0; i < maxRequests; i += 1) {
        expect((await checkRateLimit('/api/follow-jobs', moi)).allowed).toBe(true)
      }
      expect((await checkRateLimit('/api/follow-jobs', moi)).allowed).toBe(false)
      expect((await checkRateLimit('/api/follow-jobs', `${moi}-autre`)).allowed).toBe(true)
    })
  })
})
