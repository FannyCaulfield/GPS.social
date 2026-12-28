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
   *
   * Une synchro d'activité (`user_activity`) est silencieuse : en cours, annulée ou en échec, elle est
   * ignorée et le job d'avant est rendu. Un `needs_reauth` reste : Relations propose la reconnexion.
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
           AND (triggered_by <> 'user_activity' OR status IN ('success', 'partial', 'needs_reauth'))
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

  /**
   * Crée une synchro d'activité par réseau (Bluesky, Mastodon) où elle est due, et rend ces réseaux.
   * Due, tout à la fois : le compte est lié (même contrôle qu'à la connexion, auth.config.ts) ; le
   * réseau a déjà été importé (jamais pendant un premier import) ; aucune synchro n'attend ni ne tourne,
   * quel que soit son déclencheur ; la dernière créée, réussie ou non, a plus de `hours` heures et ne
   * demande pas une reconnexion. Un seul essai (`max_attempts`) : une instance en panne sera relue au
   * prochain passage dû. La clé de dédoublonnage est à elle : une connexion lance toujours la sienne.
   */
  async enqueueDueActivitySyncs(userId: string, hours: number): Promise<NetworkSyncProvider[]> {
    const res = await queryJobs<{ provider: NetworkSyncProvider }>(
      `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by, max_attempts)
       SELECT $1::uuid, p.provider, 'full_sync', 'user_activity:' || $1::text || ':' || p.provider || ':full_sync',
              'pending', 'user_activity', 1
       FROM (VALUES ('bluesky'), ('mastodon')) AS p(provider)
       CROSS JOIN LATERAL (
         SELECT j.status, j.created_at
         FROM jobs.network_sync_jobs j
         WHERE j.user_id = $1::uuid AND j.provider = p.provider
         ORDER BY j.created_at DESC, j.id DESC
         LIMIT 1
       ) AS latest
       WHERE latest.created_at <= now() - $2::float8 * interval '1 hour'
         AND latest.status <> 'needs_reauth'
         AND EXISTS (
           SELECT 1 FROM jobs.network_sync_jobs j
           WHERE j.user_id = $1::uuid AND j.provider = p.provider AND j.status IN ('success', 'partial')
         )
         AND NOT EXISTS (
           SELECT 1 FROM jobs.network_sync_jobs j
           WHERE j.user_id = $1::uuid AND j.provider = p.provider AND j.status IN ('pending', 'running', 'retrying')
         )
         AND EXISTS (
           SELECT 1 FROM "next-auth".accounts a
           WHERE a.user_id = $1::uuid AND a.provider = p.provider
           UNION ALL
           SELECT 1 FROM "next-auth".social_accounts s
           WHERE s.user_id = $1::uuid AND s.provider = p.provider
         )
       ON CONFLICT (dedupe_key)
       WHERE status IN ('pending', 'running', 'retrying')
       DO NOTHING
       RETURNING provider`,
      [userId, hours]
    )
    return res.rows.map(row => row.provider)
  },
}
