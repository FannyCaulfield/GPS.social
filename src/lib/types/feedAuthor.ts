/**
 * Carte de profil d'un auteur du feed, et son dernier post (F8) — types partagés entre
 * POST /api/contents/author, GET /api/contents/author-post et les écrans Feeds et Relations.
 */
import type { FeedPost } from './feed'
import type { FeedPlatform } from './feedActions'
import type { MyNetworkItem, MyNetworkRelation } from './myNetwork'
import type { SearchLevel } from './search'

/**
 * Ce que la carte de profil affiche : une ligne de GET /api/my_network, ou le profil d'un auteur
 * du feed — même forme, sauf `relation`, qui peut être absente (un auteur que je ne suis pas et
 * qui ne me suit pas). Un `MyNetworkItem` est un `ProfileItem`.
 */
export type ProfileItem = Omit<MyNetworkItem, 'relation'> & {
  relation: MyNetworkRelation | null
  /**
   * Le niveau de la personne quand la carte vient de la recherche (`SearchProfile`, la ligne qui l'a
   * ouverte) : `legal` = une personne morale, l'étiquette « Organisation » à côté du nom (08/12).
   * Absent ailleurs (Relations, auteur d'un post d'un membre).
   */
  level?: SearchLevel | null
  /**
   * La carte d'un auteur du feed (POST /api/contents/author) : la preuve qui ouvre la liste des
   * relations en commun (GET /api/my_network/common, `proof`) d'une personne qui n'est ni montrable
   * ni une de mes relations (la règle de V3-10). Absente ailleurs : la base décide seule.
   */
  commonProof?: string
}

/** Corps de POST /api/contents/author : de quoi DÉSIGNER l'auteur, tel que le post le porte. */
export interface FeedAuthorRequest {
  platform: FeedPlatform
  /** `uri` du post (Bluesky : il contient le DID de l'auteur). */
  uri: string
  /** `handle` du post (Mastodon : `nom@instance`). */
  handle: string
  /** `authorProof` du post : sans elle (ou d'une autre personne, d'un autre compte, expirée), `profile: null`. */
  proof?: string
}

export type FeedAuthorProfile = ProfileItem & {
  /** C'est moi : la carte n'a pas de bouton. */
  self: boolean
}

/**
 * POST /api/contents/author. `profile: null` : auteur introuvable dans le dictionnaire, ou dont les
 * posts ne sont plus partagés — la carte reste sur ce que le post dit, sans bouton.
 * `follow.targets` : ses comptes Bluesky / Mastodon et leur statut pour moi, résolus en base.
 */
export interface FeedAuthorProfileResponse {
  profile: FeedAuthorProfile | null
}

/**
 * GET /api/contents/author-post?id=<i:identité | x:id X>. `post: null` : pas un membre qui partage ses
 * posts, aucun post, ou service feed pas encore capable de répondre. `actions` toujours à faux
 * (le post de la carte n'a pas de boutons).
 */
export interface FeedAuthorPostResponse {
  post: FeedPost | null
}
