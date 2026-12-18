import { ApiError } from '../api-errors'
import logger from '../log_utils'
import { redis } from '../redis'
import { pgFollowJobsRepository, type FollowJobRow, type FollowJobTrigger } from '../repositories/jobs/pg-follow-jobs-repository'
import { pgConsentRepository } from '../repositories/consent/pg-consent-repository'
import {
  AUTOMATIC_RECONNECT_TRIGGERS,
  automaticCatchupDue,
  automaticFollowConfirmDue,
  toFollowJobView,
  type AutomaticFollowMoment,
  type FollowJobView,
  type FollowNetwork,
} from '../types/followJob'

/** Code SQLSTATE levé par les fonctions 043 sur une entrée invalide. */
const PG_INVALID_PARAMETER_VALUE = '22023'

/** File Redis que la mère du worker dépile (openportability-worker, config followQueueName). */
const FOLLOW_QUEUE = process.env.WORKER_RUNTIME_FOLLOW_QUEUE || 'follow:pending'
/** Même clé que le worker : il ne repousse pas dans la minute un job que l'on vient de pousser. */
const QUEUED_KEY_PREFIX = 'worker_runtime:follow_job:queued'
const QUEUED_TTL_SECONDS = 60

/**
 * La file des follows n'est lue que par un worker qui la connaît. Tant qu'il n'est pas déployé,
 * un job créé attendrait — et tous partiraient d'un coup le jour du déploiement. La variable est
 * lue à chaque appel : elle se bascule sans rebuild.
 */
export function followJobsEnabled(): boolean {
  return process.env.FOLLOW_JOBS_ENABLED === 'true'
}

function view(row: FollowJobRow): FollowJobView {
  return toFollowJobView({
    jobId: row.id,
    status: row.status,
    total: row.total,
    done: row.done,
    counts: row.counts,
    resumeAt: row.resume_at,
    reauthProvider: row.reauth_provider,
    resolving: row.resolving,
    triggeredBy: row.triggered_by,
    finishedAt: row.finished_at,
  })
}

async function wakeWorker(jobId: string, userId: string): Promise<void> {
  try {
    await redis.lpush(FOLLOW_QUEUE, JSON.stringify({ id: jobId, job_id: jobId }))
    await redis.set(`${QUEUED_KEY_PREFIX}:${jobId}`, '1', QUEUED_TTL_SECONDS)
  } catch (error) {
    // Pas grave : la mère du worker relève d'elle-même les jobs en attente.
    logger.logWarning('Service', 'followJobService.wakeWorker', 'Redis push failed, the worker will pick the job up by itself', userId, {
      jobId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/** Une personne ajoutée au job par une entrée dédiée (auteur du feed, résultat de la recherche). */
async function startOne(userId: string, enqueue: () => Promise<string | null>): Promise<FollowJobView | null> {
  if (!followJobsEnabled()) {
    throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Follow jobs are not enabled')
  }

  let jobId: string | null
  try {
    jobId = await enqueue()
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === PG_INVALID_PARAMETER_VALUE) {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid follow request')
    }
    throw error
  }
  if (!jobId) return null

  await wakeWorker(jobId, userId)

  const row = await pgFollowJobsRepository.getStatus(userId, jobId)
  return row ? view(row) : null
}

export const followJobService = {
  /**
   * Lance un job de follow, ou ajoute au job en cours de la personne. `identityIds` null = tout
   * À suivre. Rend l'état du job, ou null s'il n'y a rien à suivre (aucune cible suivable sur un
   * réseau lié). 503 tant que la file n'est pas ouverte (FOLLOW_JOBS_ENABLED).
   */
  async start(
    userId: string,
    identityIds: string[] | null,
    networks: FollowNetwork[] | null,
    triggeredBy: FollowJobTrigger,
  ): Promise<FollowJobView | null> {
    if (!followJobsEnabled()) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Follow jobs are not enabled')
    }

    let jobId: string | null
    try {
      jobId = await pgFollowJobsRepository.enqueue(userId, identityIds, networks, triggeredBy)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_INVALID_PARAMETER_VALUE) {
        throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Invalid follow request')
      }
      throw error
    }
    if (!jobId) return null

    await wakeWorker(jobId, userId)

    const row = await pgFollowJobsRepository.getStatus(userId, jobId)
    return row ? view(row) : null
  },

  /**
   * « Tout suivre » relancé par l'app pour un membre en reconnexion automatique, sans clic (Fanny, 17/12) :
   * fin de l'onboarding, fin d'une récupération, rattrapage à l'ouverture de Relations
   * (`AutomaticFollowMoment`). Décidé ici, jamais sur la foi du navigateur :
   * - file fermée (FOLLOW_JOBS_ENABLED) ou réglage à false en base : `{ job: null }`, sans erreur ;
   * - la question « on continue ? » pas encore répondue (`automaticFollowConfirmDue`, Fanny, 18/12) :
   *   `{ job: null, confirm: true }`, pour les trois moments ;
   * - `catchup` : seulement si `automaticCatchupDue` (aucun suivi en cours, pas de suivi automatique fini
   *   depuis moins de 24 h).
   * Sinon le job de « tout suivre » (`automatic_reconnect`), ou ajouté au job en cours (un seul par personne).
   */
  async startAutomatic(userId: string, moment: AutomaticFollowMoment): Promise<{ job: FollowJobView | null; confirm: boolean }> {
    if (!followJobsEnabled()) return { job: null, confirm: false }
    const state = await pgConsentRepository.getAutomaticReconnectState(userId)
    if (!state?.enabled) return { job: null, confirm: false }
    if (automaticFollowConfirmDue(state)) return { job: null, confirm: true }
    if (moment === 'catchup') {
      const last = await pgFollowJobsRepository.getStatus(userId, null)
      if (!automaticCatchupDue(last ? view(last) : null, Date.now())) return { job: null, confirm: false }
    }
    return { job: await this.start(userId, null, null, 'automatic_reconnect'), confirm: false }
  },

  /** La question « on continue ? » est-elle due pour cette personne ? (la page de Relations, au rendu serveur) */
  async automaticConfirmDue(userId: string): Promise<boolean> {
    return automaticFollowConfirmDue(await pgConsentRepository.getAutomaticReconnectState(userId))
  },

  /**
   * Suivre un auteur du feed (F8) : même job, une entrée de plus. `identityId` vient de la carte
   * de profil ; la base n'accepte qu'un auteur dont les posts sont partagés. null : rien à suivre.
   */
  async startFeedAuthor(userId: string, identityId: string, networks: FollowNetwork[] | null): Promise<FollowJobView | null> {
    return startOne(userId, () => pgFollowJobsRepository.enqueueFeedAuthor(userId, identityId, networks))
  },

  /**
   * Suivre un résultat de la recherche (064) : même job, déclencheur `search`. `identityId` vient
   * de GET /api/search ; la base n'accepte qu'une personne montrable. null : rien à suivre.
   */
  async startSearchAccount(userId: string, identityId: string, networks: FollowNetwork[] | null): Promise<FollowJobView | null> {
    return startOne(userId, () => pgFollowJobsRepository.enqueueSearchAccount(userId, identityId, networks))
  },

  /**
   * Suivre la sélection du « @ » de la carte (075) : même job, déclencheur `map`. `identityIds`
   * viennent de GET /api/graph/v3/map/screen (100 au plus) ; la base ne garde que les montrables
   * `graph` / `legal` suivables. null : rien à suivre.
   */
  async startMapAccounts(userId: string, identityIds: string[], networks: FollowNetwork[] | null): Promise<FollowJobView | null> {
    return startOne(userId, () => pgFollowJobsRepository.enqueueMapAccounts(userId, identityIds, networks))
  },

  /**
   * L'état d'un job de la personne. Avec `jobId` : 404 ERR_JOB_NOT_FOUND s'il est inconnu ou à
   * quelqu'un d'autre (même réponse, volontairement). Sans : son dernier job, ou null.
   */
  async getStatus(userId: string, jobId: string | null): Promise<FollowJobView | null> {
    const row = await pgFollowJobsRepository.getStatus(userId, jobId)
    if (!row) {
      if (jobId) throw new ApiError(404, 'ERR_JOB_NOT_FOUND', 'Job not found')
      return null
    }
    return view(row)
  },

  /**
   * Désactivation de la reconnexion automatique (054, décidé le 30/09) : arrête son job en cours
   * (« tout suivre » ou suivi prospectif) ; un job lancé depuis Relations continue. Rend l'état du
   * job arrêté, ou null s'il n'y avait rien à arrêter. Fonctionne file ouverte ou fermée.
   */
  async cancelAutomaticReconnect(userId: string): Promise<FollowJobView | null> {
    const jobId = await pgFollowJobsRepository.cancel(userId, AUTOMATIC_RECONNECT_TRIGGERS)
    if (!jobId) return null
    const row = await pgFollowJobsRepository.getStatus(userId, jobId)
    return row ? view(row) : null
  },
}
