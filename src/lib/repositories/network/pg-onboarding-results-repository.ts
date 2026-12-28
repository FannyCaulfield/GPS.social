import { queryJobs, queryNetwork } from '../../database'
import logger from '../../log_utils'

/** Ce que renvoie network.get_onboarding_results (migration 039). `fediverse` n'y existe pas. */
export type OnboardingResultRow = {
  provider: 'twitter' | 'linkedin' | 'mastodon' | 'bluesky' | 'youtube'
  status: 'success' | 'partial' | 'failed' | 'needs_reauth'
  contacts: number
  matched: number
  job_finished_at: string
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

export const pgOnboardingResultsRepository = {
  /**
   * Une ligne par source dont le dernier job est terminal. Tout le calcul est dans
   * network.get_onboarding_results (039) : une requête par source, plans mesurés sur nexus le
   * 22/09 (≈20 ms pour 2 000 contacts, ≈1,6 s à chaud pour 2,5 M).
   */
  async getResults(userId: string): Promise<OnboardingResultRow[]> {
    try {
      const res = await queryNetwork(
        `SELECT provider, status, contacts, matched, job_finished_at
         FROM network.get_onboarding_results($1::uuid)`,
        [userId]
      )
      return res.rows.map((row: any) => ({
        provider: row.provider,
        status: row.status,
        // bigint → string avec pg : on repasse en nombre (un compte ne dépasse pas 2^53).
        contacts: Number(row.contacts),
        matched: Number(row.matched),
        job_finished_at: toIso(row.job_finished_at),
      }))
    } catch (error) {
      logger.logError('Repository', 'pgOnboardingResultsRepository.getResults',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Empreinte des jobs de la personne : change dès qu'un job est créé ou change de statut.
   * Sert de clé de cache — un job qui se termine invalide le résultat sans trigger ni worker.
   * Pas `updated_at` : le worker ne le met pas à jour à chaque écriture.
   *
   * Une synchro d'activité n'y entre que finie et si elle a changé le réseau (`network_changed`, écrit par
   * le worker) : les caches ne tombent pas toutes les N heures pour rien. MÊME règle que
   * network.following_jobs_fingerprint et network.rebuild_user_following_identities (migration 211).
   */
  async getJobsFingerprint(userId: string): Promise<string> {
    try {
      const res = await queryJobs<{ fingerprint: string }>(
        `SELECT md5(COALESCE(string_agg(j.k, ',' ORDER BY j.k), '')) AS fingerprint
         FROM (
           SELECT 'n' || nsj.id || ':' || nsj.status FROM jobs.network_sync_jobs nsj
           WHERE nsj.user_id = $1::uuid
             AND (nsj.triggered_by <> 'user_activity'
                  OR (nsj.status IN ('success', 'partial') AND nsj.payload ->> 'network_changed' IS DISTINCT FROM 'false'))
           UNION ALL
           SELECT 'i' || ij.id || ':' || COALESCE(ij.status, '') FROM jobs.import_jobs ij
           WHERE ij.user_id = $1::uuid
         ) AS j(k)`,
        [userId]
      )
      return res.rows[0]?.fingerprint ?? ''
    } catch (error) {
      logger.logError('Repository', 'pgOnboardingResultsRepository.getJobsFingerprint',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },
}
