import logger from '../log_utils'
import { pgUserRepository } from '../repositories/auth/pg-user-repository'
import {
  pgNetworkSyncJobsRepository,
  type NetworkSyncJobRow,
  type NetworkSyncJobStatus,
  type NetworkSyncProvider,
} from '../repositories/jobs/pg-network-sync-jobs-repository'

/** Le worker ne reviendra plus sur un job dans l'un de ces états. `retrying` n'en fait pas partie. */
const TERMINAL_STATUSES: ReadonlySet<NetworkSyncJobStatus> = new Set([
  'success',
  'partial',
  'failed',
  'needs_reauth',
  'cancelled',
])

/**
 * Décision produit du 2026-09-18 : un sync `partial` vaut onboarding, et un sync réussi d'un
 * compte sans abonné ni abonnement aussi. Le nombre de relations n'entre donc pas en compte.
 */
const ONBOARDING_STATUSES: ReadonlySet<NetworkSyncJobStatus> = new Set(['success', 'partial'])

export type NetworkSyncJobView = {
  id: string
  provider: NetworkSyncProvider
  scope: string
  status: NetworkSyncJobStatus
  done: boolean
  phase: string | null
  processedItems: number | null
  followersFetched: number | null
  followingsFetched: number | null
  /**
   * Relations que le sync lira vraiment (payload `expected_total`, worker branche
   * enhancement/network-sync-progress). Écrit à la fin du job : sert au compteur de l'app après
   * un rechargement, quand le SSE n'a rien à rejouer.
   */
  expectedTotal: number | null
  attemptCount: number
  nextRetryAt: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  code?: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED'
}

export type NetworkSyncStatusView = {
  jobs: NetworkSyncJobView[]
  allDone: boolean
  hasOnboarded: boolean
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * `last_error` est le journal du worker (`CODE: message`, parfois une trace). Il reste dans
 * les journaux serveur ; l'écran ne reçoit qu'un code.
 */
function failureFields(job: NetworkSyncJobRow): Pick<NetworkSyncJobView, 'error' | 'code'> {
  if (job.status === 'needs_reauth') {
    return { error: 'Provider token expired', code: 'ERR_AUTH_REAUTH_REQUIRED' }
  }
  if (job.status === 'failed') {
    logger.logWarning('Service', 'networkSyncStatusService.getStatus', 'Network sync job failed', job.user_id, {
      jobId: job.id,
      provider: job.provider,
      lastError: job.last_error,
    })
    return { error: 'Network sync job failed', code: 'ERR_JOB_FAILED' }
  }
  return { error: null }
}

function toView(job: NetworkSyncJobRow): NetworkSyncJobView {
  const payload = job.payload ?? {}
  return {
    id: job.id,
    provider: job.provider,
    scope: job.scope,
    status: job.status,
    done: TERMINAL_STATUSES.has(job.status),
    phase: typeof payload.phase === 'string' ? payload.phase : null,
    processedItems: numberOrNull(payload.fetched_total),
    followersFetched: numberOrNull(payload.followers_fetched),
    followingsFetched: numberOrNull(payload.followings_fetched),
    expectedTotal: numberOrNull(payload.expected_total),
    attemptCount: job.attempt_count,
    nextRetryAt: job.next_retry_at,
    createdAt: job.created_at,
    startedAt: job.started_at,
    finishedAt: job.finished_at,
    ...failureFields(job),
  }
}

export const networkSyncStatusService = {
  /**
   * L'état courant des syncs API de cette personne : le filet de l'écran d'attente quand le
   * SSE n'a rien à rejouer (page rechargée, sync finie avant l'ouverture de `/api/sse`).
   *
   * C'est aussi ici que `has_onboarded` est posé pour un parcours sans archive : le worker ne
   * le fait qu'en fin d'import. Le poser côté serveur, à la lecture, marche même si l'écran a
   * été fermé avant la fin du sync puis rouvert.
   */
  async getStatus(
    userId: string,
    options: { provider?: NetworkSyncProvider; hasOnboarded: boolean }
  ): Promise<NetworkSyncStatusView> {
    const rows = await pgNetworkSyncJobsRepository.getLatestJobsForUser(userId, options.provider)
    const jobs = rows.map(toView)

    let hasOnboarded = options.hasOnboarded
    if (!hasOnboarded && rows.some(job => ONBOARDING_STATUSES.has(job.status))) {
      try {
        const flipped = await pgUserRepository.markOnboarded(userId)
        hasOnboarded = true
        if (flipped) {
          logger.logInfo('Service', 'networkSyncStatusService.getStatus', 'User onboarded by network sync', userId, {
            providers: rows.filter(job => ONBOARDING_STATUSES.has(job.status)).map(job => job.provider),
          })
        }
      } catch {
        // Le repository a déjà journalisé. L'état des jobs reste juste : on le sert, et le
        // prochain appel retentera la bascule.
      }
    }

    return {
      jobs,
      // Liste vide = « pas encore de job », pas « tout est fini » : la mise en file au signIn
      // n'est pas attendue, le premier appel peut la devancer.
      allDone: jobs.length > 0 && jobs.every(job => job.done),
      hasOnboarded,
    }
  },
}
