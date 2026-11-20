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
 * Une personne morale trouvée par la recherche publique (`GET /api/discover/search?q=`), avec une
 * place dans la version en cours du graphe.
 */
export type DiscoverSearchAccount = {
  key: string
  name: string
  handle: string | null
  handleNetwork: DiscoverHandleNetwork | null
  avatarUrl: string | null
  community: number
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
}

export type DiscoverProfileResponse = { profile: DiscoverProfile }

/** Saisie de la recherche publique : 3 à 64 caractères (comme la recherche des membres). */
export const DISCOVER_SEARCH_MIN = 3
export const DISCOVER_SEARCH_MAX = 64
/** Plafond de résultats d'une recherche publique. */
export const DISCOVER_SEARCH_LIMIT = 10
