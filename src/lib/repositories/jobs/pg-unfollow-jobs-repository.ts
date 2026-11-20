import { queryJobs } from '../../database'
import logger from '../../log_utils'
import type { FollowNetwork } from '../../types/followJob'
import type { UnfollowJobCounts } from '../../types/unfollowJob'

/** Ce que renvoie jobs.get_unfollow_job_status (migration 089). */
export type UnfollowJobRow = {
  id: string
  identity_id: string
  status: string
  total: number
  done: number
  counts: UnfollowJobCounts
  resume_at: string | null
  reauth_provider: FollowNetwork | null
  finished_at: string | null
}

function toIso(value: unknown): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toRow(row: any): UnfollowJobRow {
  return {
    id: row.unfollow_job_id,
    identity_id: row.identity_id,
    status: row.status,
    total: Number(row.total ?? 0),
    done: Number(row.done ?? 0),
    counts: row.counts ?? {},
    resume_at: toIso(row.resume_at),
    reauth_provider: row.reauth_provider ?? null,
    finished_at: toIso(row.finished_at),
  }
}

export const pgUnfollowJobsRepository = {
  /**
   * La demande de retrait d'une identité, sur tous les réseaux liés : jobs.enqueue_unfollow (089).
   * La base vérifie que ce n'est pas moi et que je la suis d'après mes données, pose la marque
   * network.identity_unfollows, crée le job (ou rend le job actif pour cette identité) avec une
   * ligne par réseau lié où elle a un compte. Rend l'id du job et s'il vient d'être créé, ou null
   * si les gardes refusent. L'application n'a aucun droit sur les tables : tout passe par les deux
   * fonctions SECURITY DEFINER de 089.
   */
  async enqueue(userId: string, identityId: string): Promise<{ jobId: string; created: boolean } | null> {
    try {
      const res = await queryJobs<{ unfollow_job_id: string; created: boolean }>(
        `SELECT unfollow_job_id, created
         FROM jobs.enqueue_unfollow($1::uuid, $2::uuid)`,
        [userId, identityId]
      )
      const row = res.rows[0]
      return row?.unfollow_job_id ? { jobId: row.unfollow_job_id, created: Boolean(row.created) } : null
    } catch (error) {
      logger.logError('Repository', 'pgUnfollowJobsRepository.enqueue',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /** L'état d'un job de retrait de la personne ; `jobId` null = son dernier. null : aucun, ou pas à elle. */
  async getStatus(userId: string, jobId: string | null): Promise<UnfollowJobRow | null> {
    try {
      const res = await queryJobs(
        `SELECT unfollow_job_id, identity_id, status, total, done, counts, resume_at, reauth_provider, finished_at
         FROM jobs.get_unfollow_job_status($1::uuid, $2::uuid)`,
        [userId, jobId]
      )
      return res.rows[0] ? toRow(res.rows[0]) : null
    } catch (error) {
      logger.logError('Repository', 'pgUnfollowJobsRepository.getStatus',
        error instanceof Error ? error.message : String(error), userId, { jobId })
      throw error
    }
  },
}
