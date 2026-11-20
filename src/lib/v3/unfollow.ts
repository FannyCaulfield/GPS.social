import { FOLLOW_NETWORKS, type FollowNetwork } from '@/lib/types/followJob'
import type { ProfileItem } from '@/lib/types/feedAuthor'
import type { UnfollowJobView } from '@/lib/types/unfollowJob'

/**
 * « Ne plus suivre » depuis la carte de profil (U3) — règles pures. Tranché : retrait
 * réel, de tous les réseaux où la personne est suivie, en un tap, après une confirmation (16 et
 * 21/10) ; sur la carte de profil seulement ; aussi pour une personne suivie par l'archive X
 * seule (elle sort de Suivi et du feed, X ne bouge pas : API fermée).
 */

/** Ce que la confirmation nomme, et ce que POST /api/unfollow reçoit. */
export type UnfollowTarget = {
  identityId: string
  /**
   * Les réseaux que le retrait vise : ceux que j'ai liés et où la personne a un compte (le worker
   * vérifie sur chacun ; « déjà plus suivi » est un succès). Vide : suivie par l'archive X seule,
   * ou sur un réseau que je n'ai pas lié — la marque suffit, rien ne part vers un réseau.
   */
  networks: FollowNetwork[]
}

/** `i:<uuid>` d'une ligne de Relations ou de la recherche → l'identité ; null sinon (`x:`, `b:`, `m:`). */
export function identityIdFromKey(key: string): string | null {
  return key.startsWith('i:') ? key.slice(2) : null
}

/**
 * La carte montre « Ne plus suivre » quand je suis la personne d'après ce que la carte sait :
 * un compte suivi via GPS.social ou une cible `followed` (suivie sur un réseau : `has_follow_*`,
 * arête de synchro active, suivi via GPS.social) ; ou l'étiquette « Suivi » / « Lien mutuel »
 * (archive X comprise, 041 relue par 089) — mais celle-ci seulement quand la carte ne propose pas
 * déjà « Suivre » (`offersFollow`) : une ligne d'À suivre est « suivie » au titre de l'archive X,
 * « Suivre » et « Ne plus suivre » côte à côte n'auraient pas de sens (choix de la session, 21/10).
 * Sans identité, rien : la base ne retire qu'une identité (089). null : pas de bouton.
 */
export function profileUnfollowTarget(
  item: Pick<ProfileItem, 'relation' | 'accounts' | 'follow'>,
  identityId: string | null,
  linked: Record<FollowNetwork, boolean>,
  options: { offersFollow?: boolean } = {},
): UnfollowTarget | null {
  if (!identityId) return null
  const followedOnNetwork =
    item.accounts.some((account) => account.followedViaGps) ||
    (item.follow?.targets ?? []).some((target) => target.status === 'followed')
  const followedByRelation = item.relation === 'following' || item.relation === 'mutual'
  if (!followedOnNetwork && !(followedByRelation && !options.offersFollow)) return null
  const networks = FOLLOW_NETWORKS.filter((network) => linked[network] && item.accounts.some((account) => account.network === network))
  return { identityId, networks }
}

/** Clé ICU `select` des textes : `both`, `bluesky`, `mastodon`, ou `none`. */
export function unfollowNetworksKey(networks: readonly FollowNetwork[]): FollowNetwork | 'both' | 'none' {
  if (networks.length === 0) return 'none'
  return networks.length > 1 ? 'both' : networks[0]
}

export type UnfollowJobSummary = {
  /** Réseaux où le suivi est retiré (ou n'existait déjà plus). */
  removed: FollowNetwork[]
  /** Réseaux en échec passager : « Réessayer » relance une demande. */
  failed: FollowNetwork[]
  /** Lignes encore en attente (reconnexion requise : celles qui restent à faire). */
  pending: number
}

/** Ce que la sheet de fin dit, réseau par réseau. */
export function unfollowJobSummary(job: Pick<UnfollowJobView, 'counts'>): UnfollowJobSummary {
  const removed: FollowNetwork[] = []
  const failed: FollowNetwork[] = []
  let pending = 0
  for (const network of FOLLOW_NETWORKS) {
    const counts = job.counts[network]
    if (!counts) continue
    if ((counts.unfollowed ?? 0) + (counts.not_following ?? 0) > 0) removed.push(network)
    if ((counts.failed_retry ?? 0) > 0) failed.push(network)
    pending += counts.pending ?? 0
  }
  return { removed, failed, pending }
}
