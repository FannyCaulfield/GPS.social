import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET /api/import-status (sans jobId) — reprendre l'écran d'attente quand le front a perdu
 * le jobId. Renvoie `{ job }` : le dernier import de la personne, ou `{ job: null }`.
 *
 * La route et la mise en forme partagée sont réelles ; Redis et le repository sont mockés.
 * Lancer avec `TEST_SKIP_DB=1`. Le contrat de `[jobId]` est figé dans
 * `import-status-route.test.ts`, qui doit passer sans modification.
 */

const mockRedisGet = vi.fn()
const mockGetLatestJobForUser = vi.fn()
const mockGetJobForUser = vi.fn()
const mockLogWarning = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/redis', () => ({ redis: { get: mockRedisGet } }))

vi.mock('@/lib/repositories/jobs/pg-import-jobs-repository', () => ({
  pgImportJobsRepository: { getLatestJobForUser: mockGetLatestJobForUser, getJobForUser: mockGetJobForUser },
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: mockLogWarning, logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1' } }
const JOURNAL_WORKER = 'Error: 3 follower chunks failed: ECONNRESET at /app/worker/src/import/jobProcessor.ts:583'

const ligne = (extra: Record<string, unknown> = {}) => ({
  id: 'job-2',
  user_id: 'user-1',
  status: 'processing',
  total_items: 10,
  error_log: null,
  stats: { total: 10, processed: 2 },
  job_type: 'large_file_import',
  created_at: '2026-09-18T10:00:00.000Z',
  ...extra,
})

/** Ce que le worker écrit réellement sous `job:{id}` : ni `id`, ni statut tant que ça tourne. */
const entreeRedis = (extra: Record<string, unknown> = {}) => ({
  user_id: 'user-1',
  stats: { total: 10, progress: 50, processed: 5, followers: { total: 5, processed: 5 }, following: { total: 5, processed: 0 } },
  phase: 'edges',
  phase_progress: 40,
  ...extra,
})

async function appeler(query = '', session: any = SESSION) {
  const { GET } = await import('@/app/api/import-status/route')
  return (GET as any)({ nextUrl: { searchParams: new URLSearchParams(query) } }, {}, session)
}

describe('GET /api/import-status', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockRedisGet.mockResolvedValue(null)
    mockGetLatestJobForUser.mockResolvedValue(null)
  })

  it('1. 401 ERR_AUTH_REQUIRED sans session', async () => {
    const res = await appeler('', { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockGetLatestJobForUser).not.toHaveBeenCalled()
  })

  it('2. aucun job : 200 { job: null }, pas un 404', async () => {
    const res = await appeler()
    expect(res.status).toBeUndefined()
    expect(res.data).toEqual({ job: null })
    expect(mockRedisGet).not.toHaveBeenCalled()
  })

  describe('3. job en cours', () => {
    it('renvoie le jobId et la progression lue dans Redis', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne())
      mockRedisGet.mockResolvedValue(JSON.stringify(entreeRedis()))
      const res = await appeler()
      expect(mockRedisGet).toHaveBeenCalledWith('job:job-2')
      expect(res.data.job).toMatchObject({
        jobId: 'job-2',
        progress: 5,
        totalItems: 10,
        phase: 'edges',
        phase_progress: 40,
        error: null,
      })
      expect(res.data.job.stats.followers).toEqual({ total: 5, processed: 5 })
      expect(res.data.job.code).toBeUndefined()
    })

    it('le statut absent de Redis est pris dans la base', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne())
      mockRedisGet.mockResolvedValue(JSON.stringify(entreeRedis()))
      const res = await appeler()
      expect(res.data.job.status).toBe('processing')
    })

    it('le statut présent dans Redis l’emporte sur la base', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ status: 'processing' }))
      mockRedisGet.mockResolvedValue(JSON.stringify(entreeRedis({ status: 'completed', phase: 'completed' })))
      const res = await appeler()
      expect(res.data.job.status).toBe('completed')
    })
  })

  describe('4. clé Redis expirée : repli sur la base', () => {
    it('job terminé, même forme que le repli de [jobId]', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ status: 'completed', stats: { total: 10, processed: 10 } }))
      const res = await appeler()
      expect(res.data).toEqual({
        job: {
          jobId: 'job-2',
          status: 'completed',
          progress: 10,
          totalItems: 10,
          stats: { total: 10, processed: 10 },
          error: null,
          phase: 'pending',
          phase_progress: undefined,
          jobType: 'large_file_import',
          createdAt: '2026-09-18T10:00:00.000Z',
        },
      })
    })

    it('Redis en panne : repli silencieux, pas d’erreur', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne())
      mockRedisGet.mockRejectedValue(new Error('ECONNREFUSED'))
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.job).toMatchObject({ jobId: 'job-2', status: 'processing', progress: 2 })
    })

    it('entrée Redis illisible : repli sur la base', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne())
      mockRedisGet.mockResolvedValue('{pas du json')
      const res = await appeler()
      expect(res.data.job.jobId).toBe('job-2')
      expect(res.data.job.progress).toBe(2)
    })
  })

  it('5. deux jobs : c’est le plus récent, celui que rend le repository, qui est lu dans Redis', async () => {
    // Le tri (`ORDER BY created_at DESC LIMIT 1`) est dans le repository ; la route ne doit
    // suivre que l'id qu'il rend, jamais un autre.
    mockGetLatestJobForUser.mockResolvedValue(ligne({ id: 'job-recent' }))
    mockRedisGet.mockImplementation(async (key: string) =>
      key === 'job:job-recent' ? JSON.stringify(entreeRedis({ phase: 'nodes' })) : JSON.stringify(entreeRedis({ phase: 'completed' })))
    const res = await appeler()
    expect(mockGetLatestJobForUser).toHaveBeenCalledTimes(1)
    expect(mockRedisGet).toHaveBeenCalledTimes(1)
    expect(res.data.job).toMatchObject({ jobId: 'job-recent', phase: 'nodes' })
  })

  describe('6 bis. jobType', () => {
    it('filtre sur le type demandé (archive X et archive LinkedIn suivies à part)', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ job_type: 'linkedin_archive_import' }))
      const res = await appeler('jobType=linkedin_archive_import')
      expect(mockGetLatestJobForUser).toHaveBeenCalledWith('user-1', undefined, 'linkedin_archive_import')
      expect(res.data.job.jobType).toBe('linkedin_archive_import')
    })

    it('type inconnu : 400 ERR_SRV_VALIDATION', async () => {
      const res = await appeler('jobType=autre')
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
    })
  })

  describe('6. since', () => {
    it('transmis tel quel au repository ; aucun job après cette date → { job: null }', async () => {
      const res = await appeler('since=2026-09-18T12:00:00.000Z')
      expect(mockGetLatestJobForUser).toHaveBeenCalledWith('user-1', '2026-09-18T12:00:00.000Z', undefined)
      expect(res.data).toEqual({ job: null })
    })

    it('sans since : undefined', async () => {
      await appeler()
      expect(mockGetLatestJobForUser).toHaveBeenCalledWith('user-1', undefined, undefined)
    })

    it('400 ERR_SRV_VALIDATION sur une date illisible', async () => {
      const res = await appeler('since=hier')
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(mockGetLatestJobForUser).not.toHaveBeenCalled()
    })

    it('une date ISO passe les contrôles de sécurité du middleware', async () => {
      const { detectSqlInjectionPayload } = await import('@/lib/security/sql-detection')
      const { detectDangerousContent } = await import('@/lib/security-utils')
      const iso = new Date().toISOString()
      expect(iso.includes(';')).toBe(false)
      expect(detectSqlInjectionPayload(iso).isVulnerable).toBe(false)
      expect(detectDangerousContent(iso)).toBe(false)
    })
  })

  describe('7. isolation', () => {
    it('le repository n’est interrogé qu’avec l’id de la session', async () => {
      await appeler('', { user: { id: 'user-2' } })
      expect(mockGetLatestJobForUser).toHaveBeenCalledWith('user-2', undefined, undefined)
    })

    it('400 sur un paramètre user_id ou jobId : le schéma est strict', async () => {
      for (const query of ['user_id=user-2', 'jobId=job-dune-autre']) {
        const res = await appeler(query)
        expect(res.status).toBe(400)
      }
      expect(mockGetLatestJobForUser).not.toHaveBeenCalled()
    })

    it('une entrée Redis au nom d’une autre personne est ignorée : la base fait foi', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne())
      mockRedisGet.mockResolvedValue(JSON.stringify(entreeRedis({ user_id: 'quelqu-un-dautre', phase: 'completed', stats: { total: 999, processed: 999 } })))
      const res = await appeler()
      expect(res.data.job).toMatchObject({ jobId: 'job-2', progress: 2, totalItems: 10 })
      expect(JSON.stringify(res.data)).not.toContain('999')
      expect(JSON.stringify(res.data)).not.toContain('quelqu-un-dautre')
    })

    it('la réponse ne porte ni user_id, ni error_log, ni file_paths', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ file_paths: ['/data/u1/follower.js'], error_log: JOURNAL_WORKER }))
      const corps = JSON.stringify((await appeler()).data)
      expect(corps).not.toContain('user_id')
      expect(corps).not.toContain('follower.js')
      expect(corps).not.toContain('ECONNRESET')
    })
  })

  describe('job échoué', () => {
    it('ERR_JOB_FAILED par le repli base, et le journal du worker ne sort pas', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ status: 'failed', error_log: JOURNAL_WORKER }))
      const res = await appeler()
      expect(res.status).toBeUndefined()
      expect(res.data.job).toMatchObject({ jobId: 'job-2', status: 'failed', code: 'ERR_JOB_FAILED', error: 'Import job failed' })
      expect(JSON.stringify(res.data)).not.toContain('jobProcessor')
      expect(mockLogWarning).toHaveBeenCalledWith(
        'API', 'GET /api/import-status', 'Import job failed', 'user-1',
        expect.objectContaining({ jobId: 'job-2', errorLog: JOURNAL_WORKER }),
      )
    })

    it('échec connu de la base seule, entrée Redis sans statut : ERR_JOB_FAILED quand même', async () => {
      mockGetLatestJobForUser.mockResolvedValue(ligne({ status: 'failed', error_log: JOURNAL_WORKER }))
      mockRedisGet.mockResolvedValue(JSON.stringify(entreeRedis()))
      const res = await appeler()
      expect(res.data.job).toMatchObject({ status: 'failed', code: 'ERR_JOB_FAILED', phase: 'edges' })
      expect(JSON.stringify(res.data)).not.toContain('ECONNRESET')
    })
  })

  describe('panne de notre côté', () => {
    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable', async () => {
      mockGetLatestJobForUser.mockRejectedValue(Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' }))
      const res = await appeler()
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500 ERR_SRV_INTERNAL sur une erreur non classée, sans err.message dans la réponse', async () => {
      mockGetLatestJobForUser.mockRejectedValue(new Error('relation "jobs.import_jobs" does not exist'))
      const res = await appeler()
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(res.data.error).toBe('Failed to fetch job status')
      expect(JSON.stringify(res.data)).not.toContain('does not exist')
    })
  })
})
