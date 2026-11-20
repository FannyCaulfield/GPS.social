/**
 * Contrat de POST /api/follow-jobs, GET /api/follow-jobs/status et de l'événement SSE `followJob`
 * — le job de follow de l'écran Relations v3 et sa sheet « C'est fait ! ».
 * Partagé entre les routes, le hook SSE et le front. Décisions des 23, 24 et 29/09/2026.
 */

export const FOLLOW_NETWORKS = ['bluesky', 'mastodon'] as const
export type FollowNetwork = (typeof FOLLOW_NETWORKS)[number]

/**
 * Les sept états de la sheet :
 * - `running` : en cours (n / total ; la sheet peut se fermer, le job continue) ;
 * - `done` : tout est suivi ;
 * - `partial` : des suivis et des échecs ;
 * - `failed` : rien n'est passé ;
 * - `paused` : quota ou rate limit, reprise à `resumeAt` ;
 * - `needs_reauth` : reconnexion requise sur `reauthProvider` ;
 * - `cancelled` : arrêté — la reconnexion automatique a été désactivée (054, 30/09) ; les
 *   abonnements faits restent, le reste n'est pas suivi.
 */
export type FollowJobState = 'running' | 'done' | 'partial' | 'failed' | 'paused' | 'needs_reauth' | 'cancelled'

/**
 * Qui a lancé le job (jobs.follow_jobs.triggered_by, 043 ; `feed` : la carte de profil d'un post,
 * 059 ; `search` : un résultat de la recherche, 064).
 */
export const FOLLOW_JOB_TRIGGERS = ['relations', 'automatic_reconnect', 'prospective', 'feed', 'search', 'map'] as const
export type FollowJobTrigger = (typeof FOLLOW_JOB_TRIGGERS)[number]
/** Les jobs de la reconnexion automatique : arrêtés quand on la désactive (054). */
export const AUTOMATIC_RECONNECT_TRIGGERS: readonly FollowJobTrigger[] = ['automatic_reconnect', 'prospective']

/** Statut d'une cible, celui que GET /api/my_network relit dans `follow.targets[].status`. */
export type FollowItemState = 'pending' | 'followed' | 'failed_retry' | 'unavailable' | 'unreachable' | 'instance_down' | 'skipped'

export type FollowJobCounts = Partial<Record<FollowNetwork, Partial<Record<FollowItemState, number>>>>

export type FollowJobView = {
  jobId: string
  state: FollowJobState
  /** Nombre de follows demandés (une cible sur deux réseaux compte pour deux). */
  total: number
  /** Ceux qui ne sont plus en attente. */
  done: number
  /** « Tout suivre » pas encore préparé par le worker : `total` est provisoire. */
  resolving: boolean
  counts: FollowJobCounts
  /** ISO 8601, renseigné en `paused`. */
  resumeAt: string | null
  /** Renseigné en `needs_reauth`. */
  reauthProvider: FollowNetwork | null
  /** `ERR_JOB_FAILED` en `failed`, `ERR_AUTH_REAUTH_REQUIRED` en `needs_reauth`, sinon null. */
  errorCode: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED' | null
  /** Qui a lancé le job ; null quand la source ne le dit pas (événement SSE du worker). */
  triggeredBy: FollowJobTrigger | null
  /** ISO 8601 : fin du job (ou son arrêt) ; null tant qu'il tourne, ou quand la source ne le dit pas. */
  finishedAt: string | null
}

/** `job: null` : rien à suivre (POST) ou aucun job pour cette personne (GET sans jobId). */
export type FollowJobResponse = {
  job: FollowJobView | null
}

/** Corps de POST /api/follow-jobs : des identités d'À suivre (`follow.identityId`), ou tout À suivre. */
export type FollowJobRequest =
  | { identityIds: string[]; networks?: FollowNetwork[] }
  | { all: true; networks?: FollowNetwork[] }

/** Événement SSE `followJob` publié par le worker (même forme que FollowJobView, statut brut). */
export type FollowJobEventData = {
  jobId: string
  status: string
  total: number
  done: number
  counts: FollowJobCounts
  resumeAt: string | null
  reauthProvider: FollowNetwork | null
  resolving: boolean
  /** Renseigné par la route (jobs.get_follow_job_status) ; absent des événements du worker. */
  triggeredBy?: string | null
  /** Idem. */
  finishedAt?: string | null
}

const STATE_BY_STATUS: Record<string, FollowJobState> = {
  pending: 'running',
  running: 'running',
  retrying: 'running',
  paused: 'paused',
  success: 'done',
  partial: 'partial',
  failed: 'failed',
  cancelled: 'cancelled',
  needs_reauth: 'needs_reauth',
}

/** Statut du job en base (ou dans l'événement SSE) → état de la sheet. Inconnu → `running`. */
export function followJobState(status: string): FollowJobState {
  return STATE_BY_STATUS[status] ?? 'running'
}

function errorCodeFor(state: FollowJobState): FollowJobView['errorCode'] {
  if (state === 'failed') return 'ERR_JOB_FAILED'
  if (state === 'needs_reauth') return 'ERR_AUTH_REAUTH_REQUIRED'
  return null
}

/** Une seule mise en forme pour la route et pour l'événement SSE. */
export function toFollowJobView(data: FollowJobEventData): FollowJobView {
  const state = followJobState(data.status)
  return {
    jobId: data.jobId,
    state,
    total: data.total,
    done: data.done,
    resolving: data.resolving,
    counts: data.counts ?? {},
    resumeAt: state === 'paused' ? data.resumeAt : null,
    reauthProvider: state === 'needs_reauth' ? data.reauthProvider : null,
    errorCode: errorCodeFor(state),
    triggeredBy: (FOLLOW_JOB_TRIGGERS as readonly string[]).includes(data.triggeredBy ?? '') ? (data.triggeredBy as FollowJobTrigger) : null,
    finishedAt: data.finishedAt ?? null,
  }
}
