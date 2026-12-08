/**
 * Contrat de GET /api/my_network — les listes de l'écran Relations v3.
 * Partagé entre la route et le front. Décisions des 23 et 24/09/2026 (CLAUDE.md racine,
 * « Front v3 — Relations »). Blocs des réseaux non liés (`unlinked`) : décision du 29/09/2026.
 */

import type { MemberBadge } from '../v3/memberBadge'

export const MY_NETWORK_TABS = ['to_follow', 'followers', 'following', 'mutual'] as const
export type MyNetworkTab = (typeof MY_NETWORK_TABS)[number]

export const MY_NETWORK_DEFAULT_LIMIT = 50
export const MY_NETWORK_MAX_LIMIT = 100
/** Lignes d'aperçu d'un bloc « Connectez-vous sur … pour ajouter N contacts » (maquette : 3). */
export const MY_NETWORK_UNLINKED_PREVIEW = 3
/** Lignes du bloc « Suivis ces 7 derniers jours » renvoyées avec la première page de Suivi (052). */
export const MY_NETWORK_RECENT_PREVIEW = 20
/** Section d'un onglet paginée à part : le bloc « Suivis ces 7 derniers jours » (052). */
export const MY_NETWORK_SECTIONS = ['recent'] as const
export type MyNetworkSection = (typeof MY_NETWORK_SECTIONS)[number]

/** Réseau d'un compte connu du contact. YouTube et LinkedIn sont réservés (hors périmètre le 24/09). */
export type MyNetworkNetwork = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin'

/** Ce que l'onglet dit de la ligne. `mutual` l'emporte sur les deux autres. */
export type MyNetworkRelation = 'follows_you' | 'following' | 'mutual'

/**
 * Statut d'une cible à suivre :
 * - `available` : jamais essayé ;
 * - `followed` : suivi via GPS.social (`has_follow_*`) ;
 * - `failed_retry` : échec passager (`followed_at_*` sans `has_follow_*`), le front propose « Réessayer » ;
 * - `unavailable` : échec définitif, l'instance de la cible dit le compte mort (`network.nodes.*_unavailable`
 *   pour l'archive X), ligne grisée « Compte introuvable » ;
 * - `unreachable` (migration 050, Mastodon) : le compte existe mais l'instance de la personne ne le joint
 *   pas ; pour elle seule, tant qu'elle garde cette instance, 30 jours au plus. Ligne grisée
 *   « Injoignable depuis <instance> », sans action ;
 * - `instance_down` (migration 051, Mastodon) : l'instance de la cible ne répond plus (domaine disparu,
 *   certificat d'un autre site) ; pour la personne, jusqu'à ce qu'un job de follow la voie répondre.
 *   Ligne grisée « L'instance ne répond pas », sans action.
 */
export type FollowTargetStatus = 'available' | 'followed' | 'failed_retry' | 'unavailable' | 'unreachable' | 'instance_down'

export type MyNetworkAccount = {
  network: MyNetworkNetwork
  /** Id X, DID Bluesky, id du compte Mastodon sur son instance ; null si inconnu. */
  accountId: string | null
  /** `@pseudo` (X), `handle.bsky.social`, `user@instance` (Mastodon). */
  handle: string | null
  /** Mastodon seulement : hôte, sans `https://`. */
  instance: string | null
  /** Badge « via GPS.social » (onglet Suivi) : `sources_targets.has_follow_*`. */
  followedViaGps: boolean
  /**
   * YouTube d'une personne morale seulement (113, 04/11) : la description de la chaîne (texte
   * « À propos »), texte brut ; absente si la chaîne n'en a pas ou si elle n'est pas lue.
   */
  description?: string
}

export type MyNetworkFollowTarget = {
  network: 'bluesky' | 'mastodon'
  accountId: string | null
  handle: string
  instance: string | null
  status: FollowTargetStatus
}

/** À suivre seulement : ce que le job de follow attend (POST /api/follow-jobs, migration 048). */
export type MyNetworkFollow = {
  /** Identité du contact : la clé de POST /api/follow-jobs (`identityIds`). Toujours renseignée. */
  identityId: string
  /** Id X, contact de l'archive X seulement ; null pour un contact venu d'un sync (048). */
  nodeId: string | null
  targets: MyNetworkFollowTarget[]
}

export type MyNetworkItem = {
  /** Stable : `i:<identity_id>` si l'identité est connue, sinon `x:<id X>` | `b:<DID>` | `m:<id>`. */
  id: string
  /**
   * display_name Bluesky ou Mastodon, libellé du graphe (comptes X), sinon un handle. Les
   * lignes sans aucun nom sont masquées par le SQL (décidé le 24/09) ; null ne reste possible
   * que pour une identité dont aucun compte n'a de pseudo — le front affiche l'initiale.
   */
  name: string | null
  /** null → initiale côté front. */
  avatarUrl: string | null
  /** Le badge « Certifié » / « Vérifié » d'un membre (07/12) ; absent pour un contact non membre. */
  badge?: MemberBadge | null
  /** `community` du graphe en service (`graph.graph_current`), comptes X du graphe seulement. Identifiant : le front traduit. */
  community: number | null
  relation: MyNetworkRelation
  /** Une entrée par réseau où le compte est connu (icônes). Au moins une. */
  accounts: MyNetworkAccount[]
  /** `to_follow` seulement, null ailleurs. */
  follow: MyNetworkFollow | null
  /**
   * `to_follow` seulement (ISO), null ailleurs : clé de tri et de curseur — depuis 052, la date à
   * laquelle le contact est APPARU dans l'À suivre de la personne (avant : quand il est devenu
   * suivable). Le front en tire le point « nouveaux contacts » sur l'onglet. Champ additif du 29/09.
   */
  becameFollowableAt: string | null
  /**
   * « N relations en commun » (case « Communs » de la carte de profil) : taille de l'intersection
   * entre mes suivis et les siens, par identité, toutes sources (migration 062). null = inconnu
   * — la personne n'est pas membre, ses suivis ou les miens ne sont pas connus, 062 absente, ou
   * le calcul a échoué : le front masque la case. Champ additif du 12/10.
   */
  commonRelations: number | null
}

/**
 * À suivre : les contacts qu'on ne peut suivre qu'en liant un réseau de plus — bloc « Connectez-vous
 * sur Mastodon pour ajouter 26 contacts », 3 lignes grisées, « et 23 autres contacts ».
 *
 * Une cible est suivable quand son statut est `available` ou `failed_retry`. Un contact est dans le
 * bloc d'un réseau non lié quand il y a une cible suivable et n'en a aucune sur un réseau lié. Ces
 * contacts ne sont PAS dans `items`. Un contact présent sur deux réseaux non liés est dans les
 * deux blocs : la somme des `count` peut dépasser le nombre de personnes.
 */
export type MyNetworkUnlinkedBlock = {
  network: 'bluesky' | 'mastodon'
  /** Tous les contacts du bloc, aperçu compris. Au moins 1. */
  count: number
  /** Les plus récents, `MY_NETWORK_UNLINKED_PREVIEW` au plus. Même forme qu'une ligne d'À suivre. */
  preview: MyNetworkItem[]
}

export type MyNetworkResponse = {
  tab: MyNetworkTab
  items: MyNetworkItem[]
  /** Opaque ; null quand il n'y a plus de page. */
  nextCursor: string | null
  /** Réseaux liés de la personne (session) : le front en déduit « Connecter Mastodon » sur une cible. */
  linked: { bluesky: boolean; mastodon: boolean }
  /**
   * `to_follow`, PREMIÈRE page seulement (sans curseur) ; absent ailleurs. Un bloc par réseau non
   * lié qui a au moins un contact, Bluesky avant Mastodon ; `[]` s'il n'y en a aucun.
   * « À suivre vide » (l'onglet disparaît) = première page avec `items` ET `unlinked` vides.
   */
  unlinked?: MyNetworkUnlinkedBlock[]
  /**
   * `to_follow`, PREMIÈRE page seulement (052) : nombre de contacts apparus dans la liste depuis
   * la visite précédente — ce sont les `newCount` premières lignes (tri par première apparition).
   * 0 à la toute première visite. Intertitres « Nouveaux depuis votre dernière visite (N) » /
   * « Déjà dans votre liste ».
   */
  newCount?: number
  /**
   * `following`, PREMIÈRE page seulement (052) : le bloc « Suivis ces 7 derniers jours » —
   * via GPS.social ou vus par les syncs, une ligne par personne, plus récents en haut. Absent
   * ailleurs ; `count: 0` sans suivi récent. La liste principale (`items`) reste complète.
   */
  recent?: MyNetworkRecentBlock
}

export type MyNetworkRecentBlock = {
  /** Personnes suivies ces 7 derniers jours, aperçu compris. */
  count: number
  /** Les `MY_NETWORK_RECENT_PREVIEW` plus récentes. */
  items: MyNetworkItem[]
  /** La suite : GET /api/my_network?tab=following&section=recent&cursor=… ; null s'il n'y en a pas. */
  nextCursor: string | null
}
