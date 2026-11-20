/**
 * Contrat de POST /api/unfollow, GET /api/unfollow/status et de l'événement SSE `unfollowJob` —
 * « Ne plus suivre » depuis la carte de profil (U3 ; migration 089, worker `unfollow_job`).
 * Partagé entre les routes, le hook SSE et le front. Décisions des 16 et 21/10/2026 :
 * retrait réel, de tous les réseaux liés en un tap, après une confirmation.
 */
import type { FollowNetwork } from './followJob'

/**
 * Les six états de la sheet (pas de `cancelled` : un retrait ne s'arrête pas) :
 * - `running` : en cours (la sheet peut se fermer, le job continue) ;
 * - `done` : retiré partout (« déjà plus suivi » compte comme un succès), ou rien à retirer sur un
 *   réseau (suivie par l'archive X seulement : la marque suffit) ;
 * - `partial` : retiré sur un réseau, pas sur l'autre ;
 * - `failed` : rien n'est passé ;
 * - `paused` : rate limit ou quota Bluesky, reprise à `resumeAt` ;
 * - `needs_reauth` : reconnexion requise sur `reauthProvider`.
 */
export type UnfollowJobState = 'running' | 'done' | 'partial' | 'failed' | 'paused' | 'needs_reauth'

/** Statut d'une ligne (un réseau) : jobs.unfollow_job_items.status (089). */
export type UnfollowItemState = 'pending' | 'unfollowed' | 'not_following' | 'failed_retry' | 'skipped'

export type UnfollowJobCounts = Partial<Record<FollowNetwork, Partial<Record<UnfollowItemState, number>>>>

export type UnfollowJobView = {
  jobId: string
  /** La personne retirée : l'écran sait quelle carte est concernée. */
  identityId: string
  state: UnfollowJobState
  /** Nombre de réseaux visés (0 : suivie par l'archive X seulement). */
  total: number
  /** Ceux qui ne sont plus en attente. */
  done: number
  counts: UnfollowJobCounts
  /** ISO 8601, renseigné en `paused`. */
  resumeAt: string | null
  /** Renseigné en `needs_reauth`. */
  reauthProvider: FollowNetwork | null
  /** `ERR_JOB_FAILED` en `failed`, `ERR_AUTH_REAUTH_REQUIRED` en `needs_reauth`, sinon null. */
  errorCode: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED' | null
  /** ISO 8601 : fin du job ; null tant qu'il tourne, ou quand la source ne le dit pas. */
  finishedAt: string | null
}

/** `job: null` : rien à retrier (POST : pas suivie d'après mes données, soi-même) ou aucun job (GET). */
export type UnfollowJobResponse = {
  job: UnfollowJobView | null
}

/** Corps de POST /api/unfollow : l'identité de la carte, rien d'autre (tous les réseaux, 21/10). */
export type UnfollowJobRequest = { identityId: string }

/** Événement SSE `unfollowJob` publié par le worker (`afe60dc`, `publishUnfollowJobEvent`). */
export type UnfollowJobEventData = {
  jobId: string
  identityId: string
  status: string
  total: number
  done: number
  counts: UnfollowJobCounts
  resumeAt: string | null
  reauthProvider: FollowNetwork | null
  /** Renseigné par la route (jobs.get_unfollow_job_status) ; absent des événements du worker. */
  finishedAt?: string | null
}

const STATE_BY_STATUS: Record<string, UnfollowJobState> = {
  pending: 'running',
  running: 'running',
  retrying: 'running',
  paused: 'paused',
  success: 'done',
  partial: 'partial',
  failed: 'failed',
  needs_reauth: 'needs_reauth',
}

/** Statut du job en base (ou dans l'événement SSE) → état de la sheet. Inconnu → `running`. */
export function unfollowJobState(status: string): UnfollowJobState {
  return STATE_BY_STATUS[status] ?? 'running'
}

/** En cours ou en pause : le retrait n'est pas fini, la carte dit « Retrait en cours… ». */
export function isUnfollowJobActive(state: UnfollowJobState): boolean {
  return state === 'running' || state === 'paused'
}

function errorCodeFor(state: UnfollowJobState): UnfollowJobView['errorCode'] {
  if (state === 'failed') return 'ERR_JOB_FAILED'
  if (state === 'needs_reauth') return 'ERR_AUTH_REAUTH_REQUIRED'
  return null
}

/** Une seule mise en forme pour la route et pour l'événement SSE. */
export function toUnfollowJobView(data: UnfollowJobEventData): UnfollowJobView {
  const state = unfollowJobState(data.status)
  return {
    jobId: data.jobId,
    identityId: data.identityId,
    state,
    total: data.total,
    done: data.done,
    counts: data.counts ?? {},
    resumeAt: state === 'paused' ? data.resumeAt : null,
    reauthProvider: state === 'needs_reauth' ? data.reauthProvider : null,
    errorCode: errorCodeFor(state),
    finishedAt: data.finishedAt ?? null,
  }
}
