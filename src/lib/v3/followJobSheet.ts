import { AUTOMATIC_RECONNECT_TRIGGERS, FOLLOW_NETWORKS, type FollowJobView, type FollowNetwork } from '@/lib/types/followJob'

/**
 * Ce que la sheet du job de follow affiche, tiré de `counts` (FollowJobView). Règles pures,
 * testées dans unit/v3/follow-job-sheet.test.ts.
 *
 * `counts` compte des FOLLOWS, pas des personnes : un contact suivi sur Bluesky et sur Mastodon
 * compte pour deux (texte « abonnements », décidé le 29/09).
 */
export type FollowJobSummary = {
  /** Follows créés (ou déjà en place), tous réseaux. */
  followed: number
  /** Échecs passagers : « Réessayer » a un sens. */
  failedRetry: number
  /** Échecs définitifs (compte introuvable) : rien à réessayer. */
  unavailable: number
  /** Injoignables depuis l'instance de la personne (050) : comptés à part, rien à réessayer. */
  unreachable: number
  /** Sur une instance qui ne répond plus (051) : comptés à part, rien à réessayer. */
  instanceDown: number
  /** Encore en attente (en pause, reconnexion requise). */
  pending: number
  /** Follows créés par réseau, dans l'ordre Bluesky puis Mastodon, réseaux à 0 omis. */
  followedByNetwork: { network: FollowNetwork; count: number }[]
}

export function followJobSummary(view: Pick<FollowJobView, 'counts'>): FollowJobSummary {
  const summary: FollowJobSummary = { followed: 0, failedRetry: 0, unavailable: 0, unreachable: 0, instanceDown: 0, pending: 0, followedByNetwork: [] }
  for (const network of FOLLOW_NETWORKS) {
    const counts = view.counts[network]
    if (!counts) continue
    const followed = counts.followed ?? 0
    summary.followed += followed
    summary.failedRetry += counts.failed_retry ?? 0
    summary.unavailable += counts.unavailable ?? 0
    summary.unreachable += counts.unreachable ?? 0
    summary.instanceDown += counts.instance_down ?? 0
    summary.pending += counts.pending ?? 0
    if (followed > 0) summary.followedByNetwork.push({ network, count: followed })
  }
  return summary
}

/**
 * Rien n'a pu être suivi, et PAS à cause de GPS.social : aucun échec passager, seulement des comptes
 * introuvables, injoignables depuis l'instance de la personne ou sur une instance qui ne répond pas.
 * La sheet d'échec l'explique alors sans code, sans « Réessayer » ni support (30/09).
 */
export function failedOutsideOnly(summary: FollowJobSummary): boolean {
  return summary.failedRetry === 0 && summary.unavailable + summary.unreachable + summary.instanceDown > 0
}

/**
 * Rythme d'un follow Mastodon côté worker : 2 appels (recherche, follow) sous la limite de
 * l'instance, 300 appels / 5 min par jeton → ≈ 2 s (mesuré 1,86 s sur un job de 419 lignes, 30/09).
 * Bluesky (lots de 25, en parallèle de Mastodon depuis le 30/09) ne compte pas dans l'estimation.
 */
export const MASTODON_SECONDS_PER_FOLLOW = 2
/** Limite de Mastodon : 400 follows par 24 h et par compte ; au-delà, le job se met en pause. */
export const MASTODON_DAILY_FOLLOW_LIMIT = 400

/**
 * Minutes restantes, arrondies au-dessus, d'un job en cours : les follows Mastodon en attente ×
 * 2 s. null quand ça ne vaut pas la peine de l'afficher (moins d'une minute, liste en
 * préparation, job pas en cours).
 */
export function followJobRemainingMinutes(view: Pick<FollowJobView, 'state' | 'resolving' | 'counts'>): number | null {
  if (view.state !== 'running' || view.resolving) return null
  const seconds = (view.counts.mastodon?.pending ?? 0) * MASTODON_SECONDS_PER_FOLLOW
  return seconds < 60 ? null : Math.ceil(seconds / 60)
}

/** Le job demande plus de follows Mastodon que Mastodon n'en permet en un jour : la suite partira le lendemain. */
export function exceedsMastodonDailyLimit(view: Pick<FollowJobView, 'counts'>): boolean {
  const mastodon = view.counts.mastodon
  if (!mastodon || (mastodon.pending ?? 0) === 0) return false
  return (mastodon.followed ?? 0) + (mastodon.pending ?? 0) > MASTODON_DAILY_FOLLOW_LIMIT
}

/** Avancement 0..100 de la barre ; undefined (indéterminé) tant que le worker prépare « tout suivre » ou sans total. */
export function followJobPercent(view: Pick<FollowJobView, 'done' | 'total' | 'resolving'>): number | undefined {
  if (view.resolving || view.total <= 0) return undefined
  return Math.min(100, Math.max(0, (view.done / view.total) * 100))
}

/**
 * Désactiver la reconnexion automatique arrête son job en cours (054). Faut-il le confirmer, et
 * avec quel nombre ? null = rien à arrêter (pas de job, job fini, ou lancé depuis Relations : il
 * continue). `remaining` null = « tout suivre » pas encore préparé (pas de nombre à annoncer).
 */
export function automaticJobToStop(
  view: Pick<FollowJobView, 'state' | 'triggeredBy' | 'resolving' | 'total' | 'done'> | null,
): { remaining: number | null } | null {
  if (!view || (view.state !== 'running' && view.state !== 'paused')) return null
  if (!view.triggeredBy || !AUTOMATIC_RECONNECT_TRIGGERS.includes(view.triggeredBy)) return null
  return { remaining: view.resolving ? null : Math.max(0, view.total - view.done) }
}
