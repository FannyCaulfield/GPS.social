import { queryJobs } from '../../database'
import logger from '../../log_utils'

export type ImportJobRow = {
  id: string
  user_id: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  total_items: number | null
  error_log: string | null
  job_type: 'large_file_import' | 'direct_import' | 'linkedin_archive_import'
  file_paths: string[] | null
  stats: any | null
  created_at: string
  updated_at: string
  started_at: string | null
  completed_at: string | null
}

export type CreateImportJobInput = {
  userId: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  totalItems?: number
  jobType: 'large_file_import' | 'direct_import' | 'linkedin_archive_import'
  filePaths?: string[]
  stats?: any
}

function normalizeStats(stats: any): any {
  if (!stats) return null
  if (typeof stats === 'string') {
    try { return JSON.parse(stats) } catch { return null }
  }
  return stats
}

export const pgImportJobsRepository = {
  /**
   * Vrai si un import de CE type est déjà en attente ou en cours pour la personne. Par type depuis
   * le 21/09/2026 : une archive X et une archive LinkedIn peuvent s'importer en même temps (tables
   * distinctes, fichiers distincts ; le worker prend les jobs un par un, nettoie ses seuls fichiers,
   * et ses écritures communes — network.sources, has_onboarded — sont idempotentes). Deux archives
   * du même type restent exclues l'une de l'autre.
   */
  async hasActiveJob(userId: string, jobType: ImportJobRow['job_type']): Promise<boolean> {
    try {
      const res = await queryJobs<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM jobs.import_jobs
           WHERE user_id = $1 AND job_type = $2 AND status IN ('pending','processing')
         ) as exists`,
        [userId, jobType]
      )
      return !!res.rows[0]?.exists
    } catch (error) {
      logger.logError('Repository', 'pgImportJobsRepository.hasActiveJob', 'Error checking active job', userId, { jobType, error })
      throw error
    }
  },

  /**
   * Vrai si un import d'archive X (`large_file_import`) de cette personne est allé au bout.
   * C'est la garde de /api/upload/large-files depuis le 21/09/2026 : `has_onboarded` ne bloque
   * plus l'import (un sync Mastodon ou Bluesky le pose aussi, et la page d'upload doit rester
   * utilisable pour lier d'autres comptes). Un import échoué n'empêche pas d'en refaire un.
   */
  async hasCompletedArchiveImport(userId: string): Promise<boolean> {
    try {
      const res = await queryJobs<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM jobs.import_jobs
           WHERE user_id = $1 AND job_type = 'large_file_import' AND status = 'completed'
         ) as exists`,
        [userId]
      )
      return !!res.rows[0]?.exists
    } catch (error) {
      logger.logError('Repository', 'pgImportJobsRepository.hasCompletedArchiveImport', 'Error checking completed archive import', userId, { error })
      throw error
    }
  },

  async getJobForUser(jobId: string, userId: string): Promise<ImportJobRow | null> {
    try {
      const res = await queryJobs<ImportJobRow>(
        `SELECT id, user_id, status, total_items, error_log, job_type,
                file_paths, stats, created_at, updated_at, started_at, completed_at
         FROM jobs.import_jobs
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [jobId, userId]
      )
      const row = res.rows[0]
      if (!row) return null
      return { ...row, stats: normalizeStats(row.stats) }
    } catch (error) {
      logger.logError('Repository', 'pgImportJobsRepository.getJobForUser', 'Error fetching job', userId, { jobId, error })
      throw error
    }
  },

  /**
   * Le dernier import de cette personne, en cours ou non. `since` écarte les jobs créés avant.
   * Sert à retrouver un import quand le front a perdu le jobId (onglet fermé).
   */
  /**
   * Le dernier job de la personne, depuis `since` si donné, et d'un type donné si `jobType` l'est
   * (la page d'import v3 suit la dernière archive X ET la dernière archive LinkedIn).
   */
  async getLatestJobForUser(userId: string, since?: string, jobType?: ImportJobRow['job_type']): Promise<ImportJobRow | null> {
    try {
      const res = await queryJobs<ImportJobRow>(
        `SELECT id, user_id, status, total_items, error_log, job_type,
                file_paths, stats, created_at, updated_at, started_at, completed_at
         FROM jobs.import_jobs
         WHERE user_id = $1
           AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
           AND ($3::text IS NULL OR job_type = $3::text)
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId, since ?? null, jobType ?? null]
      )
      const row = res.rows[0]
      if (!row) return null
      return { ...row, stats: normalizeStats(row.stats) }
    } catch (error) {
      logger.logError('Repository', 'pgImportJobsRepository.getLatestJobForUser', 'Error fetching latest job', userId, { since, jobType, error })
      throw error
    }
  },

  async createJob(input: CreateImportJobInput): Promise<ImportJobRow> {
    const filePaths = input.filePaths ?? []
    const statsJson = input.stats ? JSON.stringify(input.stats) : null

    try {
      const res = await queryJobs<ImportJobRow>(
        `INSERT INTO jobs.import_jobs (user_id, status, total_items, job_type, file_paths, stats)
         VALUES ($1, $2, $3, $4, $5::text[], $6::jsonb)
         RETURNING id, user_id, status, total_items, error_log, job_type,
                   file_paths, stats, created_at, updated_at, started_at, completed_at`,
        [
          input.userId,
          input.status,
          input.totalItems ?? 0,
          input.jobType,
          filePaths,
          statsJson,
        ]
      )
      const row = res.rows[0]
      return { ...row, stats: normalizeStats(row.stats) }
    } catch (error) {
      logger.logError('Repository', 'pgImportJobsRepository.createJob', 'Error creating job', input.userId, { input: { ...input, stats: undefined }, error })
      throw error
    }
  },
}
