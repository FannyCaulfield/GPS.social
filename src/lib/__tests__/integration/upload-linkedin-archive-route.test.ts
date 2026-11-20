import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/upload/linkedin-archive — relations d'une archive LinkedIn, lues dans le navigateur.
 * Entièrement mocké : ni disque, ni base, ni Redis. Lancer avec `TEST_SKIP_DB=1`.
 * Le schéma zod est appliqué par withValidation (remplacé ici) : on passe des données déjà validées.
 */

const mockHasActiveJob = vi.fn()
const mockCreateJob = vi.fn()
const mockEnqueueJob = vi.fn()
const mockWriteFile = vi.fn()
const mockMkdir = vi.fn()

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))

vi.mock('@/lib/repositories/jobs/pg-import-jobs-repository', () => ({
  pgImportJobsRepository: { hasActiveJob: mockHasActiveJob, createJob: mockCreateJob },
}))

vi.mock('@/lib/redis', () => ({ redis: { enqueueJob: mockEnqueueJob } }))

vi.mock('fs/promises', () => ({ writeFile: mockWriteFile, mkdir: mockMkdir }))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', has_onboarded: true } }

function record(url: string, firstName = 'Ada') {
  return {
    firstName,
    lastName: 'Lovelace',
    profileUrl: url,
    profileUrlNormalized: 'ignored-by-the-route',
    emailAddress: null,
    company: null,
    position: null,
    connectedOn: '2023-12-10',
  }
}

async function appeler(records: unknown[], session: any = SESSION) {
  const { POST } = await import('@/app/api/upload/linkedin-archive/route')
  return (POST as any)({}, { records }, session)
}

describe('POST /api/upload/linkedin-archive', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockHasActiveJob.mockResolvedValue(false)
    mockCreateJob.mockImplementation(async (input: any) => ({
      id: 'job-1', user_id: input.userId, status: 'pending', total_items: input.totalItems, job_type: input.jobType,
      file_paths: input.filePaths, stats: input.stats, created_at: new Date(), updated_at: new Date(),
    }))
    mockEnqueueJob.mockResolvedValue(true)
  })

  it('renormalise, dédoublonne, crée un job linkedin_archive_import et renvoie son id', async () => {
    const res = await appeler([
      record('https://www.linkedin.com/in/ada-lovelace/'),
      record('https://linkedin.com/in/Ada-Lovelace', 'Ada bis'),
      record('https://www.linkedin.com/in/alan-turing'),
    ])
    expect(res.data.jobId).toBe('job-1')
    expect(mockCreateJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'linkedin_archive_import', totalItems: 2 }))
    const written = JSON.parse(mockWriteFile.mock.calls[0][1])
    expect(written.map((r: any) => r.profileUrlNormalized)).toEqual(['ada-lovelace', 'alan-turing'])
  })

  it('pas de garde has_onboarded (comme la branche d’origine)', async () => {
    const res = await appeler([record('https://www.linkedin.com/in/ada')])
    expect(res.data.jobId).toBe('job-1')
  })

  it('réussit même si Redis refuse la mise en file', async () => {
    mockEnqueueJob.mockResolvedValue(false)
    const res = await appeler([record('https://www.linkedin.com/in/ada')])
    expect(res.data.jobId).toBe('job-1')
  })

  it('401 ERR_AUTH_REQUIRED sans utilisateur', async () => {
    const res = await appeler([record('https://www.linkedin.com/in/ada')], { user: null })
    expect(res.status).toBe(401)
    expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
  })

  it('ne cherche qu’un import LinkedIn en cours : une archive X peut tourner en même temps', async () => {
    await appeler([record('https://www.linkedin.com/in/ada')])
    expect(mockHasActiveJob).toHaveBeenCalledWith('user-1', 'linkedin_archive_import')
  })

  it('400 ERR_UPLOAD_JOB_IN_PROGRESS quand un import tourne déjà', async () => {
    mockHasActiveJob.mockResolvedValue(true)
    const res = await appeler([record('https://www.linkedin.com/in/ada')])
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_UPLOAD_JOB_IN_PROGRESS')
    expect(mockCreateJob).not.toHaveBeenCalled()
  })

  it('400 ERR_UPLOAD_INVALID_FORMAT pour une URL qui n’est pas un profil LinkedIn', async () => {
    const res = await appeler([record('https://evil.example/in/ada')])
    expect(res.status).toBe(400)
    expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
    expect(mockWriteFile).not.toHaveBeenCalled()
  })

  it('500 ERR_SRV_INTERNAL si la création du job échoue (ex. contrainte job_type sans la migration 035)', async () => {
    mockCreateJob.mockRejectedValue(Object.assign(new Error('violates check constraint "import_jobs_job_type_check"'), { code: '23514' }))
    const res = await appeler([record('https://www.linkedin.com/in/ada')])
    expect(res.status).toBe(500)
    expect(res.data.code).toBe('ERR_SRV_INTERNAL')
  })
})
