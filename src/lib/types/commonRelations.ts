/**
 * Contrat de GET /api/my_network/common — la liste des relations en commun (16/11/2026) :
 * la case « Communs » de la carte de profil devient un bouton qui ouvre cette liste. Partagé entre
 * la route et le front.
 *
 * Toujours entre la personne de la session et la personne de la carte (`identity`) : la liste ne
 * contient que des comptes que je suis moi-même ; elle m'apprend lesquels l'autre suit aussi.
 */
import type { SearchProfile } from './search'

/** Lignes par page. */
export const COMMON_RELATIONS_PAGE_SIZE = 50

/** `identity` : l'identité de la personne de la carte. */
export const COMMON_RELATIONS_IDENTITY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * `proof` : la preuve posée par POST /api/contents/author sur la carte d'un auteur du feed
 * (`ProfileItem.commonProof`) — `<expiration>.<signature hex>`, sans `=` ni `--`.
 */
export const COMMON_RELATIONS_PROOF_PATTERN = /^(\d{1,12})\.([0-9a-f]{64})$/

/**
 * Une page de la liste. `items` : des cartes complètes (la forme de GET /api/search/profile) — un
 * tap sur une ligne ouvre sa carte sans autre lecture. Ce sont mes suivis : `relation` vaut
 * `following` ou `mutual`.
 */
export type CommonRelationsResponse = {
  items: SearchProfile[]
  /** À repasser tel quel dans `cursor` ; null : plus de page. */
  nextCursor: string | null
  /** Les personnes de la liste, toutes pages. */
  shownTotal: number
  /**
   * Les relations en commun qui ne sont pas dans la liste (« et N autres ») : pas montrables, ou
   * sans compte Bluesky ni Mastodon à afficher. `shownTotal + hiddenTotal` = le chiffre de la case
   * (au rafraîchissement de nuit près).
   */
  hiddenTotal: number
}
