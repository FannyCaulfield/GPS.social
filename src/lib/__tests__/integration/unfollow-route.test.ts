import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * POST /api/unfollow et GET /api/unfollow/status — « Ne plus suivre » depuis la carte de profil
 * (U3). Routes et service réels ; middleware, repository, Redis et logger mockés
 * (`TEST_SKIP_DB=1`). Les fonctions SQL (migration 089) ne sont pas testées sur vraie base ici.
 */

const mockEnqueue = vi.fn()
const mockGetStatus = vi.fn()
const mockLpush = vi.fn()
const mockRedisSet = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/jobs/pg-unfollow-jobs-repository', () => ({
  pgUnfollowJobsRepository: { enqueue: mockEnqueue, getStatus: mockGetStatus },
}))
vi.mock('@/lib/redis', () => ({ redis: { lpush: mockLpush, set: mockRedisSet } }))
vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const JOB_ID = '7f1c2a4e-1111-4222-8333-444455556666'
const IDENTITY = '00000000-0000-4000-8000-0000000000aa'

function statusRow(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID, identity_id: IDENTITY, status: 'pending', total: 2, done: 0,
    counts: { bluesky: { pending: 1 }, mastodon: { pending: 1 } }, resume_at: null, reauth_provider: null, finished_at: null,
    ...overrides,
  }
}

const request = (params: Record<string, string> = {}) => ({ nextUrl: { searchParams: new URLSearchParams(params) } })

async function post(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/unfollow/route')
  return (POST as any)(request(), body, session)
}

async function status(params: Record<string, string> = {}, session: any = SESSION) {
  const { GET } = await import('@/app/api/unfollow/status/route')
  return (GET as any)(request(params), {}, session)
}

describe('Ne plus suivre — routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    process.env.UNFOLLOW_ENABLED = 'true'
    mockEnqueue.mockResolvedValue({ jobId: JOB_ID, created: true })
    mockGetStatus.mockResolvedValue(statusRow())
    mockLpush.mockResolvedValue(1)
    mockRedisSet.mockResolvedValue(true)
  })

  afterEach(() => {
    delete process.env.UNFOLLOW_ENABLED
  })

  describe('POST /api/unfollow', () => {
    it('seule l’identité part à la base ; le worker est réveillé sur sa file, avec la clé de dédoublonnage du worker', async () => {
      const res = await post({ identityId: IDENTITY })
      expect(res.status).toBeUndefined()
      expect(mockEnqueue).toHaveBeenCalledWith('user-1', IDENTITY)
      expect(mockLpush).toHaveBeenCalledWith('unfollow:pending', JSON.stringify({ id: JOB_ID, job_id: JOB_ID }))
      expect(mockRedisSet).toHaveBeenCalledWith(`worker_runtime:unfollow_job:queued:${JOB_ID}`, '1', 60)
      expect(mockGetStatus).toHaveBeenCalledWith('user-1', JOB_ID)
      expect(res.data.job).toMatchObject({ jobId: JOB_ID, identityId: IDENTITY, state: 'running', total: 2, done: 0, errorCode: null })
    })

    it('deuxième tap : le job déjà actif est rendu, sans repousser dans la file', async () => {
      mockEnqueue.mockResolvedValueOnce({ jobId: JOB_ID, created: false })
      const res = await post({ identityId: IDENTITY })
      expect(res.data.job.jobId).toBe(JOB_ID)
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('rien à retirer (soi-même, pas suivie d’après mes données) : { job: null }, worker pas réveillé', async () => {
      mockEnqueue.mockResolvedValueOnce(null)
      const res = await post({ identityId: IDENTITY })
      expect(res.status).toBeUndefined()
      expect(res.data).toEqual({ job: null })
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('une panne de Redis ne fait pas échouer la demande : la mère du worker relève les jobs dus', async () => {
      mockLpush.mockRejectedValueOnce(new Error('redis down'))
      const res = await post({ identityId: IDENTITY })
      expect(res.status).toBeUndefined()
      expect(res.data.job.jobId).toBe(JOB_ID)
    })

    it('400 : identité mal formée, réseau, handle ou toute autre clé reçue du navigateur', async () => {
      for (const body of [
        {},
        { identityId: 'abc' },
        { identityId: IDENTITY, networks: ['bluesky'] },
        { identityId: IDENTITY, did: 'did:plc:autre' },
        { identityId: IDENTITY, handle: 'autre.bsky.social' },
        { identityIds: [IDENTITY] },
      ]) {
        const res = await post(body)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
      expect(mockEnqueue).not.toHaveBeenCalled()
    })

    it('400 : la base refuse l’entrée (22023)', async () => {
      mockEnqueue.mockRejectedValueOnce(Object.assign(new Error('bad'), { code: '22023' }))
      const res = await post({ identityId: IDENTITY })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })

    it('503 ERR_SRV_UNAVAILABLE tant que UNFOLLOW_ENABLED n’est pas `true` — FOLLOW_JOBS_ENABLED n’y suffit pas', async () => {
      delete process.env.UNFOLLOW_ENABLED
      process.env.FOLLOW_JOBS_ENABLED = 'true'
      const res = await post({ identityId: IDENTITY })
      delete process.env.FOLLOW_JOBS_ENABLED
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
      expect(mockEnqueue).not.toHaveBeenCalled()
      expect(mockLpush).not.toHaveBeenCalled()
    })

    it('401 sans session', async () => {
      const res = await post({ identityId: IDENTITY }, null)
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    })

    it('500 ERR_SRV_INTERNAL sur une panne de la base', async () => {
      mockEnqueue.mockRejectedValueOnce(new Error('connection refused'))
      const res = await post({ identityId: IDENTITY })
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
    })

    it('a sa limite explicite (30 / 5 min par personne), pas le défaut', () => {
      expect(RATE_LIMIT_CONFIGS['/api/unfollow']).toMatchObject({ windowMs: 5 * 60 * 1000, maxRequests: 30, identifier: 'userId' })
    })
  })

  describe('GET /api/unfollow/status', () => {
    it('sans jobId : le dernier job de la personne', async () => {
      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'success', done: 2, counts: { bluesky: { unfollowed: 1 }, mastodon: { not_following: 1 } }, finished_at: '2026-10-21T12:00:00.000Z' }))
      const res = await status()
      expect(mockGetStatus).toHaveBeenCalledWith('user-1', null)
      expect(res.data.job).toMatchObject({ state: 'done', done: 2, finishedAt: '2026-10-21T12:00:00.000Z' })
    })

    it('sans jobId et sans job : { job: null }', async () => {
      mockGetStatus.mockResolvedValueOnce(null)
      const res = await status()
      expect(res.data).toEqual({ job: null })
    })

    it('404 ERR_JOB_NOT_FOUND identique pour un job inconnu ou d’autrui', async () => {
      mockGetStatus.mockResolvedValueOnce(null)
      const res = await status({ jobId: JOB_ID })
      expect(res.status).toBe(404)
      expect(res.data.code).toBe('ERR_JOB_NOT_FOUND')
    })

    it('répond file fermée (lecture seule)', async () => {
      delete process.env.UNFOLLOW_ENABLED
      const res = await status({ jobId: JOB_ID })
      expect(res.data.job.jobId).toBe(JOB_ID)
    })

    it('400 sur un paramètre inconnu ou mal formé', async () => {
      for (const params of [{ jobId: 'abc' }, { identityId: IDENTITY }] as Record<string, string>[]) {
        const res = await status(params)
        expect(res.status).toBe(400)
        expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      }
    })

    it('needs_reauth et paused : le réseau et l’heure de reprise passent, pas ailleurs', async () => {
      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'needs_reauth', reauth_provider: 'mastodon', resume_at: '2026-10-21T13:00:00.000Z' }))
      const reauth = await status({ jobId: JOB_ID })
      expect(reauth.data.job).toMatchObject({ state: 'needs_reauth', reauthProvider: 'mastodon', resumeAt: null, errorCode: 'ERR_AUTH_REAUTH_REQUIRED' })

      mockGetStatus.mockResolvedValueOnce(statusRow({ status: 'paused', reauth_provider: 'bluesky', resume_at: '2026-10-21T13:00:00.000Z' }))
      const paused = await status({ jobId: JOB_ID })
      expect(paused.data.job).toMatchObject({ state: 'paused', reauthProvider: null, resumeAt: '2026-10-21T13:00:00.000Z', errorCode: null })
    })
  })
})
