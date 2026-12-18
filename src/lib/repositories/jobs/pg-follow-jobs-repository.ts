import { queryJobs } from '../../database'
import logger from '../../log_utils'
import type { FollowJobCounts, FollowJobTrigger, FollowNetwork } from '../../types/followJob'

/** Ce que renvoient jobs.enqueue_follow_job et jobs.get_follow_job_status (migration 043). */
export type FollowJobRow = {
  id: string
  status: string
  total: number
  done: number
  counts: FollowJobCounts
  resume_at: string | null
  reauth_provider: FollowNetwork | null
  resolving: boolean
  triggered_by: string | null
  finished_at: string | null
}

export type { FollowJobTrigger }

function toIso(value: unknown): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toRow(row: any): FollowJobRow {
  return {
    id: row.follow_job_id,
    status: row.status,
    total: Number(row.total ?? 0),
    done: Number(row.done ?? 0),
    counts: row.counts ?? {},
    resume_at: toIso(row.resume_at),
    reauth_provider: row.reauth_provider ?? null,
    resolving: Boolean(row.resolving),
    triggered_by: row.triggered_by ?? null,
    finished_at: toIso(row.finished_at),
  }
}

export const pgFollowJobsRepository = {
  /**
   * Crée le job de follow de la personne, ou ajoute des cibles à son job en cours (un seul job
   * actif par personne). Les cibles sont résolues EN BASE depuis des identités (048 ; archive X
   * et syncs) : la route ne transmet jamais un handle reçu du navigateur. `identityIds` null =
   * tout À suivre, résolu par le worker.
   * Rend l'id du job, ou null s'il n'y a rien à suivre. L'application n'a aucun droit sur les
   * tables de la file : tout passe par les deux fonctions SECURITY DEFINER de 043.
   */
  async enqueue(
    userId: string,
    identityIds: string[] | null,
    networks: FollowNetwork[] | null,
    triggeredBy: FollowJobTrigger,
  ): Promise<string | null> {
    try {
      const res = await queryJobs<{ follow_job_id: string }>(
        `SELECT follow_job_id
         FROM jobs.enqueue_follow_job($1::uuid, $2::uuid[], $3::text[], $4::text)`,
        [userId, identityIds, networks, triggeredBy]
      )
      return res.rows[0]?.follow_job_id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.enqueue',
        error instanceof Error ? error.message : String(error), userId, { triggeredBy, targets: identityIds?.length ?? 'all' })
      throw error
    }
  },

  /**
   * Suivre un auteur du feed (F8, migration 059) : ajoute ses comptes au job de follow de la
   * personne, ou le crée (triggered_by = feed). `identityId` = `follow.identityId` de
   * POST /api/contents/author ; la base vérifie que c'est un auteur dont les posts sont partagés,
   * résout les cibles et écarte ce qui est déjà suivi, introuvable ou sur un réseau non lié.
   * Rend l'id du job, ou null s'il n'y a rien à suivre.
   */
  async enqueueFeedAuthor(userId: string, identityId: string, networks: FollowNetwork[] | null): Promise<string | null> {
    try {
      const res = await queryJobs<{ follow_job_id: string }>(
        `SELECT follow_job_id
         FROM jobs.enqueue_feed_author_follow($1::uuid, $2::uuid, $3::text[])`,
        [userId, identityId, networks]
      )
      return res.rows[0]?.follow_job_id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.enqueueFeedAuthor',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Suivre un résultat de la recherche : jobs.enqueue_identity_follow (064), déclencheur `search`.
   * La base n'accepte qu'une identité montrable à un inconnu et résout elle-même les cibles.
   * Rend l'id du job, ou null s'il n'y a rien à suivre.
   */
  async enqueueSearchAccount(userId: string, identityId: string, networks: FollowNetwork[] | null): Promise<string | null> {
    try {
      const res = await queryJobs<{ follow_job_id: string }>(
        `SELECT follow_job_id
         FROM jobs.enqueue_identity_follow($1::uuid, $2::uuid, $3::text[], 'search')`,
        [userId, identityId, networks]
      )
      return res.rows[0]?.follow_job_id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.enqueueSearchAccount',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Suivre une sélection du « @ » de la carte : jobs.enqueue_map_follow (075), déclencheur `map`.
   * La base ne garde que les identités montrables aux niveaux graph et legal, suivables, et résout
   * elle-même les cibles ; plus de 100 identités → 22023. Rend l'id du job, ou null.
   */
  async enqueueMapAccounts(userId: string, identityIds: string[], networks: FollowNetwork[] | null): Promise<string | null> {
    try {
      const res = await queryJobs<{ follow_job_id: string }>(
        `SELECT follow_job_id
         FROM jobs.enqueue_map_follow($1::uuid, $2::uuid[], $3::text[])`,
        [userId, identityIds, networks]
      )
      return res.rows[0]?.follow_job_id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.enqueueMapAccounts',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /** L'état d'un job de la personne ; `jobId` null = son dernier job. null : aucun, ou pas à elle. */
  async getStatus(userId: string, jobId: string | null): Promise<FollowJobRow | null> {
    try {
      const res = await queryJobs(
        `SELECT follow_job_id, status, triggered_by, total, done, counts, resume_at, reauth_provider, resolving, finished_at
         FROM jobs.get_follow_job_status($1::uuid, $2::uuid)`,
        [userId, jobId]
      )
      return res.rows[0] ? toRow(res.rows[0]) : null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.getStatus',
        error instanceof Error ? error.message : String(error), userId, { jobId })
      throw error
    }
  },

  /**
   * Arrête le job actif de la personne s'il a été lancé par un de `triggeredBy` (054) : statut
   * `cancelled`, lignes en attente → `skipped`. Rend l'id du job arrêté, ou null s'il n'y avait rien.
   */
  async cancel(userId: string, triggeredBy: readonly FollowJobTrigger[]): Promise<string | null> {
    try {
      const res = await queryJobs<{ follow_job_id: string }>(
        `SELECT follow_job_id FROM jobs.cancel_follow_job($1::uuid, $2::text[])`,
        [userId, [...triggeredBy]]
      )
      return res.rows[0]?.follow_job_id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.cancel',
        error instanceof Error ? error.message : String(error), userId, { triggeredBy })
      throw error
    }
  },

  /**
   * Déliaison d'un réseau (198) : retire du job actif de la personne ses lignes en attente sur ce
   * réseau, s'il n'y a plus de compte lié ; un job en pause reprend tout de suite. Rend le nombre de
   * lignes retirées.
   */
  async dropUnlinkedNetwork(userId: string, network: FollowNetwork): Promise<number> {
    try {
      const res = await queryJobs<{ removed: number }>(
        `SELECT jobs.drop_unlinked_network_from_follow_job($1::uuid, $2::text) AS removed`,
        [userId, network]
      )
      return Number(res.rows[0]?.removed ?? 0)
    } catch (error) {
      logger.logError('Repository', 'pgFollowJobsRepository.dropUnlinkedNetwork',
        error instanceof Error ? error.message : String(error), userId, { network })
      throw error
    }
  },
}
