import { ApiError } from '../api-errors'
import logger from '../log_utils'
import { redis } from '../redis'
import { pgUnfollowJobsRepository, type UnfollowJobRow } from '../repositories/jobs/pg-unfollow-jobs-repository'
import { toUnfollowJobView, type UnfollowJobView } from '../types/unfollowJob'

/** Code SQLSTATE levé par jobs.enqueue_unfollow sur une entrée invalide. */
const PG_INVALID_PARAMETER_VALUE = '22023'

/** File Redis que la mère du worker dépile (openportability-worker, config unfollowQueueName). */
const UNFOLLOW_QUEUE = process.env.WORKER_RUNTIME_UNFOLLOW_QUEUE || 'unfollow:pending'
/** Même clé que le worker (mother/unfollowSync.ts) : il ne repousse pas dans la minute un job que l'on vient de pousser. */
const QUEUED_KEY_PREFIX = 'worker_runtime:unfollow_job:queued'
const QUEUED_TTL_SECONDS = 60

/**
 * La file des retraits n'est lue que par un worker qui la connaît (`afe60dc` et après). Son propre
 * drapeau, pas FOLLOW_JOBS_ENABLED : sur la beta, l'app et le worker ne se déploient pas au même
 * moment. Lue à chaque appel : elle se bascule sans rebuild.
 */
export function unfollowEnabled(): boolean {
  return process.env.UNFOLLOW_ENABLED === 'true'
}

function view(row: UnfollowJobRow): UnfollowJobView {
  return toUnfollowJobView({
    jobId: row.id,
    identityId: row.identity_id,
    status: row.status,
    total: row.total,
    done: row.done,
    counts: row.counts,
    resumeAt: row.resume_at,
    reauthProvider: row.reauth_provider,
    finishedAt: row.finished_at,
  })
}

async function wakeWorker(jobId: string, userId: string): Promise<void> {
  try {
    await redis.lpush(UNFOLLOW_QUEUE, JSON.stringify({ id: jobId, job_id: jobId }))
    await redis.set(`${QUEUED_KEY_PREFIX}:${jobId}`, '1', QUEUED_TTL_SECONDS)
  } catch (error) {
    // Pas grave : la mère du worker relève d'elle-même les jobs en attente.
    logger.logWarning('Service', 'unfollowJobService.wakeWorker', 'Redis push failed, the worker will pick the job up by itself', userId, {
      jobId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export const unfollowJobService = {
  /**
   * Ne plus suivre une personne, sur tous mes réseaux liés. La base pose la marque tout de suite
   * (elle sort d'À suivre, de Suivi au titre de X, de la reconnexion automatique) ; le worker fait
   * le retrait sur les réseaux. Rend l'état du job — le job déjà actif pour cette identité si
   * c'est un deuxième tap —, ou null si les gardes refusent (soi-même, pas suivie d'après mes
   * données). 503 tant que la file n'est pas ouverte (UNFOLLOW_ENABLED).
   */
  async start(userId: string, identityId: string): Promise<UnfollowJobView | null> {
    if (!unfollowEnabled()) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Unfollow is not enabled')
    }

    let enqueued: { jobId: string; created: boolean } | null
    try {
      enqueued = await pgUnfollowJobsRepository.enqueue(userId, identityId)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_INVALID_PARAMETER_VALUE) {
        throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid unfollow request')
      }
      throw error
    }
    if (!enqueued) return null

    // Un deuxième tap rend le job déjà en file : le worker l'a, inutile de le repousser.
    if (enqueued.created) await wakeWorker(enqueued.jobId, userId)

    const row = await pgUnfollowJobsRepository.getStatus(userId, enqueued.jobId)
    return row ? view(row) : null
  },

  /**
   * L'état d'un job de retrait de la personne. Avec `jobId` : 404 ERR_JOB_NOT_FOUND s'il est
   * inconnu ou à quelqu'un d'autre (même réponse, volontairement). Sans : son dernier, ou null.
   */
  async getStatus(userId: string, jobId: string | null): Promise<UnfollowJobView | null> {
    const row = await pgUnfollowJobsRepository.getStatus(userId, jobId)
    if (!row) {
      if (jobId) throw new ApiError(404, 'ERR_JOB_NOT_FOUND', 'Job not found')
      return null
    }
    return view(row)
  },
}
