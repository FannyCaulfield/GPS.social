import { queryJobs } from '../../database'
import logger from '../../log_utils'

export type NetworkSyncProvider = 'bluesky' | 'mastodon' | 'youtube'

export type NetworkSyncJobStatus =
  | 'pending'
  | 'running'
  | 'retrying'
  | 'success'
  | 'partial'
  | 'failed'
  | 'needs_reauth'
  | 'cancelled'

export type NetworkSyncJobRow = {
  id: string
  user_id: string
  provider: NetworkSyncProvider
  scope: 'followers' | 'followings' | 'full_sync'
  status: NetworkSyncJobStatus
  attempt_count: number
  next_retry_at: string | null
  last_error: string | null
  payload: Record<string, unknown> | null
  created_at: string
  started_at: string | null
  finished_at: string | null
}

function normalizePayload(payload: unknown): Record<string, unknown> | null {
  if (!payload) return null
  if (typeof payload === 'string') {
    try { return JSON.parse(payload) } catch { return null }
  }
  return typeof payload === 'object' ? (payload as Record<string, unknown>) : null
}

export const pgNetworkSyncJobsRepository = {
  /**
   * Le dernier job de chaque provider pour cette personne, ou du seul provider demandé.
   *
   * Ne lit que `jobs.network_sync_jobs` : `network_sync_runs` est une file du worker, sur
   * laquelle le rôle de l'application n'a aucun droit (migration 037). Les compteurs finaux
   * sont dans `payload`, que le worker remplit quand il termine.
   */
  async getLatestJobsForUser(userId: string, provider?: NetworkSyncProvider): Promise<NetworkSyncJobRow[]> {
    try {
      const res = await queryJobs<NetworkSyncJobRow>(
        `SELECT DISTINCT ON (provider)
                id, user_id, provider, scope, status, attempt_count, next_retry_at,
                last_error, payload, created_at, started_at, finished_at
         FROM jobs.network_sync_jobs
         WHERE user_id = $1::uuid
           AND ($2::text IS NULL OR provider = $2::text)
         ORDER BY provider, created_at DESC, id DESC`,
        [userId, provider ?? null]
      )
      return res.rows.map(row => ({
        ...row,
        id: String(row.id),
        attempt_count: Number(row.attempt_count),
        payload: normalizePayload(row.payload),
      }))
    } catch (error) {
      logger.logError('Repository', 'pgNetworkSyncJobsRepository.getLatestJobsForUser', 'Error fetching latest network sync jobs', userId, { provider, error })
      throw error
    }
  },
}
