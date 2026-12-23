import type { FeedAuthorPositions, FeedNetworkPost } from '@/lib/types/feed'
import type { MemberBadge } from '@/lib/v3/memberBadge'
/**
 * Contrats des routes publiques de « Explorer incognito » (`/discover`, la carte v3 sans compte ;
 * `docs/etat/ETAT_discover.md`). Sans session : rien qui dépende d'un membre — ni part de mon
 * réseau, ni post, ni suivi, ni relation. Les personnes ne sortent que par les clés déjà rendues aux
 * membres (`i:<identité>` / `x:<id X>`), jamais un id X nu ni le label d'un nœud anonyme.
 *
 * Les noms (`GET /api/discover/names`) et la position d'une personne morale
 * (`GET /api/discover/account`) reprennent les contrats de la carte connectée
 * (`GraphMapNamesResponse`, `GraphMapAccountResponse`, `@/lib/types/graphMap`).
 */

/** Le réseau du pseudo affiché : Bluesky avant Mastodon ; X pour une personne morale sans autre compte. */
export type DiscoverHandleNetwork = 'bluesky' | 'mastodon' | 'twitter'

/**
 * Un compte influent de la fiche publique (migration 142, `network.public_top_accounts`) : une
 * personne que la carte nomme déjà (niveaux `graph` et `legal`, personnes morales sans identité
 * comprises), parmi les plus suivies par les membres. Rien ne s'ouvre au tap : ni carte de profil,
 * ni suivi.
 */
export type DiscoverInfluencer = {
  /** `i:<identité>` ou `x:<id X>` (personne morale sans identité). */
  key: string
  name: string | null
  handle: string | null
  handleNetwork: DiscoverHandleNetwork | null
  avatarUrl: string | null
  /** Membres de GPS.social qui la suivent. */
  followers: number
  /** Le badge « Certifié » / « Vérifié » d’une personne morale (08/12) ; absent sinon. */
  badge?: MemberBadge | null
}

/** GET /api/discover/card?community=<C>[&sub=<C.k>] — la fiche publique. */
export type DiscoverCardResponse = {
  community: number
  /** La fiche d'une sous-communauté : sa clé. */
  sub?: string
  /** Comptes du graphe. null : comptage indisponible. */
  size: number | null
  /** 8 au plus (le mobile en montre 3). `[]` : aucun, lecture en échec, ou 142 pas appliquée. */
  influencers: DiscoverInfluencer[]
}

/** GET /api/discover/cards — la vue Liste publique : une carte par communauté, triée par taille. */
export type DiscoverCardsResponse = {
  version: { id: number }
  cards: DiscoverCardResponse[]
}

/**
 * Un compte trouvé par la recherche publique (`GET /api/discover/search?q=`) : une personne morale, ou
 * (166, 26/11) un membre visible sur le graphe — avec une place dans la version en cours du graphe
 * (sa position et sa carte de profil publiques répondent : 118, 144). Un membre : clé `i:`, photo et nom
 * de son identité (`withMemberNames`).
 */
export type DiscoverSearchAccount = {
  key: string
  name: string
  handle: string | null
  handleNetwork: DiscoverHandleNetwork | null
  avatarUrl: string | null
  community: number
  /** Le badge d’une personne morale (08/12) ; absent sinon. */
  badge?: MemberBadge | null
}

export type DiscoverSearchResponse = {
  accounts: DiscoverSearchAccount[]
}

/**
 * GET /api/discover/profile?key= — la carte de profil sans compte (16/11 ; migration 144) : le
 * nom, la photo, la communauté et la sous-communauté, **les réseaux sans pseudo ni identifiant** ; rien
 * d'autre (ni relations en commun, ni suivi, ni dernier post). Les personnes de la carte seulement.
 */
export type DiscoverProfileNetwork = 'twitter' | 'bluesky' | 'mastodon'

export type DiscoverProfile = {
  key: string
  name: string
  avatarUrl: string | null
  community: number
  /** Sa sous-communauté (`C.k`) ; null : bruit, ou version sans sous-communautés. */
  sub: string | null
  networks: DiscoverProfileNetwork[]
  /** Le badge d’une personne morale (08/12) ; absent sinon. */
  badge?: MemberBadge | null
}

export type DiscoverProfileResponse = { profile: DiscoverProfile }

/**
 * GET /api/discover/feed — le feed sans compte (22/12) : les posts des organisations du Global, dans son
 * ordre. Jamais de citation, d'avant-goût des réponses, de jumeau, de preuve ni de clé de carte ; `actions`
 * toujours à faux. `positions` : la place sur la carte des organisations de ces posts (celle que donne déjà
 * `/api/discover/account`), par compte auteur (`feedPositionKey`) ; null : illisible, la carte ne suit rien.
 */
export type DiscoverFeedResponse = { posts: FeedNetworkPost[]; positions: FeedAuthorPositions | null }

/** Saisie de la recherche publique : 3 à 64 caractères (comme la recherche des membres). */
export const DISCOVER_SEARCH_MIN = 3
export const DISCOVER_SEARCH_MAX = 64
/**
 * Plafond de résultats d'une recherche publique, par liste (Fanny, 26/11) : 4 communautés et
 * sous-communautés, 4 personnes morales — le nom affiché le plus court d'abord (`rankDiscoverCatalog`,
 * `rankDiscoverAccounts`).
 */
export const DISCOVER_SEARCH_LIMIT = 4
/**
 * Les personnes morales demandées à la base (142, `public_accounts_search` : 20 au plus) avant le tri
 * par le nom affiché : un membre y prend le nom de son identité (`withMemberNames`), qui peut être plus
 * court ou plus long que celui de la base.
 */
export const DISCOVER_SEARCH_CANDIDATES = 20
