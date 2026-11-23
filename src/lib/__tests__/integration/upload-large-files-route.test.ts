import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST /api/upload/large-files — le dépôt d'archive.
 *
 * Avant : six `400` que seul le texte anglais séparait. Ici chaque refus a son code.
 * Entièrement mocké : ni disque, ni base, ni Redis. Lancer avec `TEST_SKIP_DB=1`.
 */

const mockHasActiveJob = vi.fn()
const mockHasCompletedArchiveImport = vi.fn()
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
  pgImportJobsRepository: {
    hasActiveJob: mockHasActiveJob,
    hasCompletedArchiveImport: mockHasCompletedArchiveImport,
    createJob: mockCreateJob,
  },
}))

vi.mock('@/lib/redis', () => ({ redis: { enqueueJob: mockEnqueueJob } }))

vi.mock('fs/promises', () => ({ writeFile: mockWriteFile, mkdir: mockMkdir }))

vi.mock('@/lib/security-utils', () => ({
  // plafond volontairement bas pour déclencher « trop gros » sans allouer 1 Go
  MAX_UPLOAD_FILE_SIZE: 1024,
}))

vi.mock('@/lib/log_utils', () => ({
  default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() },
}))

const SESSION = { user: { id: 'user-1', has_onboarded: false } }

function archive(type: 'follower' | 'following', ids: string[]) {
  const elements = ids.map((id) => ({ [type]: { accountId: id, userLink: `https://twitter.com/intent/user?user_id=${id}` } }))
  return `window.YTD.${type}.part0 = ${JSON.stringify(elements)}`
}

function fichier(nom = 'following.js', contenu = 'window.YTD.following.part0 = []', type = 'text/javascript') {
  return new File([contenu], nom, { type })
}

function requeteAvec(...fichiers: unknown[]) {
  const fd = new FormData()
  for (const f of fichiers) fd.append('files', f as Blob)
  return { formData: async () => fd }
}

async function appeler(request: any, session: any = SESSION) {
  const { POST } = await import('@/app/api/upload/large-files/route')
  return (POST as any)(request, {}, session)
}

describe('POST /api/upload/large-files', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mockHasActiveJob.mockResolvedValue(false)
    mockHasCompletedArchiveImport.mockResolvedValue(false)
    mockCreateJob.mockResolvedValue({
      id: 'job-1', user_id: 'user-1', status: 'pending', total_items: 0, job_type: 'large_file_import',
      file_paths: ['/app/tmp/user-1/following.js'], stats: null, created_at: new Date(), updated_at: new Date(),
    })
    mockEnqueueJob.mockResolvedValue(true)
  })

  describe('cas nominal', () => {
    it('enregistre le fichier, crée le job et renvoie son id', async () => {
      const res = await appeler(requeteAvec(fichier()))
      expect(res.init?.status ?? res.status).toBeUndefined()
      expect(res.data.jobId).toBe('job-1')
      expect(mockWriteFile).toHaveBeenCalledTimes(1)
      expect(mockWriteFile).toHaveBeenCalledWith(expect.stringMatching(/following\.js$/), 'window.YTD.following.part0 = []', 'utf8')
      expect(mockCreateJob).toHaveBeenCalledTimes(1)
      expect(mockEnqueueJob).toHaveBeenCalledTimes(1)
    })

    it('accepte follower.js et following.js ensemble, chacun écrit sous son nom', async () => {
      const res = await appeler(requeteAvec(
        fichier('follower.js', archive('follower', ['1', '2']), 'application/javascript'),
        fichier('following.js', archive('following', ['3']), 'application/javascript'),
      ))
      expect(res.data.jobId).toBe('job-1')
      expect(mockWriteFile.mock.calls.map((c) => String(c[0]).split('/').pop())).toEqual(['follower.js', 'following.js'])
      expect(mockCreateJob.mock.calls[0][0].filePaths).toHaveLength(2)
    })

    it('réussit même si Redis refuse la mise en file (repli sur la synchro)', async () => {
      mockEnqueueJob.mockResolvedValue(false)
      const res = await appeler(requeteAvec(fichier()))
      expect(res.data.jobId).toBe('job-1')
    })
  })

  describe('refus — chacun avec son code', () => {
    it('401 ERR_AUTH_REQUIRED sans utilisateur en session', async () => {
      const res = await appeler(requeteAvec(fichier()), { user: null })
      expect(res.status).toBe(401)
      expect(res.data.code).toBe('ERR_AUTH_REQUIRED')
    })

    it('403 ERR_UPLOAD_ALREADY_ONBOARDED quand une archive X a déjà été importée', async () => {
      mockHasCompletedArchiveImport.mockResolvedValue(true)
      const res = await appeler(requeteAvec(fichier()))
      expect(res.status).toBe(403)
      expect(res.data.code).toBe('ERR_UPLOAD_ALREADY_ONBOARDED')
      expect(mockHasActiveJob).not.toHaveBeenCalled()
    })

    it('has_onboarded ne bloque plus : onboardé par un sync, l’archive X est acceptée', async () => {
      const res = await appeler(requeteAvec(fichier()), { user: { id: 'user-1', has_onboarded: true } })
      expect(res.data.jobId).toBe('job-1')
    })

    it('400 ERR_UPLOAD_JOB_IN_PROGRESS quand un import tourne déjà', async () => {
      mockHasActiveJob.mockResolvedValue(true)
      const res = await appeler(requeteAvec(fichier()))
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_JOB_IN_PROGRESS')
    })

    it('ne cherche qu’un import d’archive X en cours : une archive LinkedIn peut tourner en même temps', async () => {
      await appeler(requeteAvec(fichier()))
      expect(mockHasActiveJob).toHaveBeenCalledWith('user-1', 'large_file_import')
    })

    it('400 ERR_UPLOAD_NO_FILE quand le formulaire est vide', async () => {
      const res = await appeler(requeteAvec())
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_NO_FILE')
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT quand le multipart est illisible', async () => {
      const res = await appeler({ formData: async () => { throw new TypeError('Failed to parse body as FormData') } })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT quand l’entrée n’est pas un fichier', async () => {
      const fd = new FormData()
      fd.append('files', 'juste une chaîne')
      const res = await appeler({ formData: async () => fd })
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
    })

    it('400 ERR_UPLOAD_TOO_LARGE au-dessus du plafond, avant toute lecture du contenu', async () => {
      const res = await appeler(requeteAvec(fichier('following.js', 'x'.repeat(2048))))
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_TOO_LARGE')
      expect(mockWriteFile).not.toHaveBeenCalled()
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT pour un autre nom que follower.js / following.js', async () => {
      const res = await appeler(requeteAvec(fichier('archive.zip', 'PK', 'application/zip')))
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT pour un type MIME inattendu', async () => {
      const res = await appeler(requeteAvec(fichier('following.js', 'window.YTD.following.part0 = []', 'text/html')))
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT au-delà de deux fichiers, ou deux fois le même', async () => {
      const trois = await appeler(requeteAvec(fichier(), fichier('follower.js', 'window.YTD.follower.part0 = []'), fichier()))
      expect(trois.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
      const doublon = await appeler(requeteAvec(fichier(), fichier()))
      expect(doublon.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
      expect(mockWriteFile).not.toHaveBeenCalled()
    })

    it('400 ERR_UPLOAD_INVALID_FORMAT quand le 2e élément porte un accountId avec un guillemet, rien n’est écrit', async () => {
      const contenu = archive('following', ['12', '12345"\n"00000000-0000-0000-0000-000000000000","12345'])
      const res = await appeler(requeteAvec(fichier('following.js', contenu)))
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
      expect(mockWriteFile).not.toHaveBeenCalled()
      expect(mockCreateJob).not.toHaveBeenCalled()
    })

    it('n’écrit rien si le second fichier est invalide, même quand le premier est bon', async () => {
      const res = await appeler(requeteAvec(
        fichier('follower.js', archive('follower', ['1', '2'])),
        fichier('following.js', archive('following', ['3', '4\n5'])),
      ))
      expect(res.data.code).toBe('ERR_UPLOAD_INVALID_FORMAT')
      expect(mockWriteFile).not.toHaveBeenCalled()
    })
  })

  describe('panne de notre côté', () => {
    it('503 ERR_SRV_UNAVAILABLE quand la base est injoignable au moment de vérifier les jobs', async () => {
      mockHasActiveJob.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
      const res = await appeler(requeteAvec(fichier()))
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500 ERR_SRV_INTERNAL quand l’écriture disque échoue, sans créer de job', async () => {
      mockWriteFile.mockRejectedValue(new Error('ENOSPC: no space left on device'))
      const res = await appeler(requeteAvec(fichier()))
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(mockCreateJob).not.toHaveBeenCalled()
      expect(JSON.stringify(res.data)).not.toContain('ENOSPC')
    })

    it('500 ERR_SRV_INTERNAL quand la création du job échoue', async () => {
      mockCreateJob.mockRejectedValue(new Error('duplicate key'))
      const res = await appeler(requeteAvec(fichier()))
      expect(res.status).toBe(500)
      expect(res.data.code).toBe('ERR_SRV_INTERNAL')
      expect(mockEnqueueJob).not.toHaveBeenCalled()
    })
  })

  describe('envois en même temps (une archive se lit en mémoire en entier)', () => {
    beforeEach(() => {
      mockWriteFile.mockResolvedValue(undefined)
      mockMkdir.mockResolvedValue(undefined)
    })

    /** Un envoi dont la lecture du corps attend qu'on la libère : il reste « en cours ». */
    function envoiSuspendu() {
      let liberer!: () => void
      const pret = new Promise<void>((resolve) => { liberer = resolve })
      const fd = new FormData()
      fd.append('files', fichier())
      return { requete: { formData: async () => { await pret; return fd } }, liberer }
    }

    it('la même personne : le second envoi est refusé tant que le premier n’est pas fini, sans être lu', async () => {
      const premier = envoiSuspendu()
      const enCours = appeler(premier.requete)
      await Promise.resolve()

      const second = { formData: vi.fn(async () => new FormData()) }
      const res = await appeler(second)
      expect(res.status).toBe(400)
      expect(res.data.code).toBe('ERR_UPLOAD_JOB_IN_PROGRESS')
      expect(second.formData).not.toHaveBeenCalled()

      premier.liberer()
      expect((await enCours).data.jobId).toBe('job-1')

      // Fini : la personne peut renvoyer.
      expect((await appeler(requeteAvec(fichier()))).data.jobId).toBe('job-1')
    })

    it('tout le monde confondu : au-delà de MAX_CONCURRENT_UPLOADS, 503 à réessayer', async () => {
      const { MAX_CONCURRENT_UPLOADS } = await import('@/app/api/upload/large-files/route')
      const envois = Array.from({ length: MAX_CONCURRENT_UPLOADS }, () => envoiSuspendu())
      const enCours = envois.map((e, i) => appeler(e.requete, { user: { id: `user-${i + 10}` } }))
      await Promise.resolve()

      const res = await appeler(requeteAvec(fichier()), { user: { id: 'user-99' } })
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')

      for (const e of envois) e.liberer()
      await Promise.all(enCours)
      expect((await appeler(requeteAvec(fichier()), { user: { id: 'user-99' } })).data.jobId).toBe('job-1')
    })
  })
})
