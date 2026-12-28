/**
 * Contrat de GET /api/search — la recherche v3 (`/app/search`), chantier S3 du 12/10/2026.
 * Partagé entre la route et le front.
 */
import type { FeedAuthorPositions, FeedPost } from './feed'
import type { ProfileItem } from './feedAuthor'
import type { MemberBadge } from '../v3/memberBadge'
import type { MyNetworkNetwork, MyNetworkRelation } from './myNetwork'

/** Les quatre chips, dans l'ordre de l'écran. */
export const SEARCH_LISTS = ['all', 'relevant', 'popular', 'linked'] as const
export type SearchList = (typeof SEARCH_LISTS)[number]

/**
 * Au plus 20 comptes par réponse. Avec une saisie : pas de suite, « Affinez votre recherche ».
 * « Tous » à champ vide : des pages de 20 (`nextCursor`), jusqu'à SEARCH_ALL_DAILY_CAP.
 */
export const SEARCH_MAX_LIMIT = 20
/**
 * « Tous » à champ vide (S6) : 100 comptes au plus par jour et par personne. Le serveur choisit
 * la graine, une par personne et par jour (minuit UTC), et ne rend rien au-delà de ce rang
 * (constante `c_cap` de network.search_accounts_page, migration 068).
 */
export const SEARCH_ALL_DAILY_CAP = 100
/**
 * Recherches avec une saisie (S6) : 100 par jour et par personne (minuit UTC), toutes chips
 * confondues ; au-delà, 429 ERR_SEARCH_DAILY_QUOTA. Un appel à champ vide ne compte pas.
 */
export const SEARCH_DAILY_QUOTA = 100
/** Saisie : vide, ou 3 à 64 caractères une fois les espaces des bords et le `@` initial retirés. */
export const SEARCH_QUERY_MIN = 3
export const SEARCH_QUERY_MAX = 64
/**
 * 197 (Fanny, 17/12) : chaque mot de la saisie est cherché, dans n'importe quel ordre — ce nombre de mots au
 * plus, les suivants ignorés. La même constante en base (`c_words` de 197).
 */
export const SEARCH_WORDS_MAX = 6

/**
 * Pourquoi la personne est montrable à un inconnu : visible sur le graphe, personne morale, ou
 * consentement feed seul. null : une de mes relations qui n'est pas montrable (« Lié » seulement).
 * La communauté n'est rendue qu'aux niveaux `graph` et `legal`.
 */
export type SearchLevel = 'graph' | 'legal' | 'feed'

/** Réseau du pseudo affiché. `twitter` : seulement une personne morale sans identité qui n'a que X. */
export type SearchHandleNetwork = 'bluesky' | 'mastodon' | 'twitter'

/**
 * Une ligne de résultat (S8, 13/10/2026) : ce que la ligne AFFICHE, rien de plus. Les comptes de
 * la personne (Bluesky, Mastodon, X), ses cibles de suivi et le chiffre « Communs » ne sont plus
 * ici — c'est leur rapprochement qui est sensible : ils se lisent à l'ouverture de la carte, une
 * personne à la fois (GET /api/search/profile, `SearchProfile`). Le même contrat pour les quatre
 * listes, « Lié » compris.
 */
export type SearchAccount = {
  /** La clé de la personne, à passer à GET /api/search/profile : `i:<identité>` ou `x:<id X>`. */
  id: string
  /**
   * La clé de POST /api/follow-jobs (`searchAccount`). null : personne morale sans identité
   * (ligne de `consent.public_accounts`, `id` = `x:<id X>`) — elle ne se suit que depuis sa carte, par
   * `SearchProfile.follow.identityId` (sa clé de suivi, 209), jamais depuis une ligne ni en groupe.
   */
  identityId: string | null
  /**
   * Le pseudo à afficher, sans `@` : celui qui a matché la saisie, sinon le premier (Bluesky avant
   * Mastodon ; `pseudo@instance` pour Mastodon). null : personne morale sans aucun pseudo connu.
   */
  handle: string | null
  handleNetwork: SearchHandleNetwork
  /**
   * Le nom, seulement pour une personne morale sans identité (une liste publique). null pour
   * toute personne à identité : son nom affiché vient d'un de ses comptes, pas forcément celui
   * du pseudo. La carte le rend.
   */
  name: string | null
  /**
   * L'avatar du compte dont `handle` est le pseudo, et d'aucun autre : l'adresse d'un avatar
   * désigne son compte (DID Bluesky, instance Mastodon). null : pas de photo pour ce compte.
   */
  avatarUrl: string | null
  /** Le badge « Certifié » / « Vérifié » d’un membre (07/12) ou d’une personne morale (08/12) ; absent sinon. */
  badge?: MemberBadge | null
  /** `community` du graphe en service (`graph.graph_current`), seulement aux niveaux `graph` et `legal`. */
  community: number | null
  relation: MyNetworkRelation | null
  level: SearchLevel | null
  /** Les réseaux où un compte existe, pour les icônes — sans dire lequel. */
  networks: MyNetworkNetwork[]
  /**
   * C'est moi (145) : dans « Tous » avec une saisie, en tête, si je suis montrable. Absent
   * ailleurs. Ma carte n'a pas de bouton.
   */
  self?: true
}

/**
 * La carte d'une personne trouvée par la recherche ou parmi les comptes influents d'une
 * communauté : la forme d'une ligne de GET /api/my_network (`relation` peut être null), que la
 * carte de profil sait afficher.
 * - `accounts` : ses comptes ; `follow` : les cibles Bluesky / Mastodon et leur statut pour moi
 *   (null : rien à suivre). Personne morale sans identité : `identityId` null et `follow.identityId` = sa clé
 *   de suivi (209), si elle a un Bluesky ou un Mastodon ; `becameFollowableAt` toujours null.
 * - `commonRelations` : null = inconnu (case « Communs » masquée).
 */
export type SearchProfile = ProfileItem & {
  identityId: string | null
  handle: string | null
  handleNetwork: SearchHandleNetwork
  level: SearchLevel | null
  /** Ma propre carte (145) : `follow` et `commonRelations` null, pas de bouton. Absent ailleurs. */
  self?: true
}

/**
 * GET /api/search/profile?id=<clé>. `profile: null` : la personne n'a pas (ou plus) de carte —
 * plus montrable et pas une de mes relations, sans compte Bluesky ni Mastodon, ou clé inconnue.
 * La même réponse dans tous ces cas.
 * `lastPost` : son dernier post, si elle partage ses posts (forme de GET /api/contents/feed,
 * `actions` à faux) ; null sinon, sans carte, ou si le service feed ne répond pas. Un post
 * désigne un compte : il n'est rendu qu'ici, sous le quota des cartes.
 */
export type SearchProfileResponse = {
  profile: SearchProfile | null
  lastPost: FeedPost | null
}

/**
 * GET /api/search/sub-community?id=<clé> — la sous-communauté (`C.k`) d'une personne de la carte de
 * profil (086) ; null : aucune, ou une personne que l'app ne montre pas avec sa communauté.
 */
export type SearchSubCommunityResponse = {
  sub: string | null
  /** Le badge « Soutien » (133) : la personne est dans la liste des membres qui ont donné et l'ont demandé. */
  supporter: boolean
}

/**
 * Cartes ouvertes (S8) : 500 par jour et par personne (minuit UTC), comptées par appel à
 * GET /api/search/profile ; au-delà, 429 ERR_SEARCH_PROFILE_QUOTA.
 */
export const SEARCH_PROFILE_DAILY_QUOTA = 500

/**
 * `id` d'une ligne : `i:<uuid>` ou `x:<id X>` (les comptes X de test ont un id négatif). Un id X
 * récent a 19 chiffres : tout ce qui tient dans un bigint est accepté, comme la base (114).
 */
export const SEARCH_PERSON_KEY_PATTERN = /^(?:i:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|x:-?(?:[0-9]{1,18}|[1-8][0-9]{18}))$/

/**
 * Une communauté ou une sous-communauté dont un nom matche la saisie (17/11 : les
 * sous-communautés aussi, comme `/discover`). `id` = `community` du graphe en service
 * (`graph.graph_current`) — pour une sous-communauté, celle qui la contient ; `sub` = sa clé `C.k`.
 * Les noms sont ceux du catalogue lu par le serveur pour cette réponse (`graph.communities`,
 * `graph.sub_communities`) : un nom renommé dans `/admin` s'y lit tout de suite.
 */
export type SearchCommunity = {
  kind: 'community' | 'sub_community'
  id: number
  /** La clé `C.k` d'une sous-communauté ; null pour une communauté. */
  sub: string | null
  /** La communauté d'une sous-communauté ; null pour une communauté. */
  parentId: number | null
  /** Nœuds du graphe dans la communauté (ou la sous-communauté). null : comptage indisponible. */
  size: number | null
  /** Le nom affiché (le court s'il existe), fr et en. */
  name: { fr: string; en: string }
  /** Le nom de la communauté (pour une sous-communauté : celle qui la contient). */
  communityName: { fr: string; en: string }
}

export type SearchResponse = {
  list: SearchList
  /** La saisie retenue (bords et `@` initial retirés) ; chaîne vide = champ vide. */
  query: string
  accounts: SearchAccount[]
  /** `[]` à champ vide. Les mêmes quelle que soit la chip. */
  communities: SearchCommunity[]
  /**
   * La version du graphe du catalogue qui a servi aux communautés (null : catalogue illisible, ou champ
   * vide). L'écran la compare à celle de son onglet : une autre version, ou un nom qui a changé, et l'app
   * relit son catalogue (`router.refresh`).
   */
  catalogVersion?: number | null
  /**
   * false : on ne connaît aucun suivi de la personne (ni archive, ni sync, ni suivi via
   * GPS.social). « Pertinent pour vous » est alors vide faute de suivis, pas faute de résultats.
   * Présent quelle que soit la chip.
   */
  followingKnown: boolean
  /**
   * La suite de « Tous » à champ vide : à repasser tel quel dans `cursor`. null : pas de suite
   * (fin de la liste, plafond du jour atteint, autre chip, ou saisie).
   */
  nextCursor: string | null  /**
   * Desktop DK7 (`positions=1`, la Recherche dans le panneau) : la place sur la carte des comptes de
   * CETTE page, par `id` (`i:` / `x:`) — seulement pour une personne visible sur le graphe, une
   * personne morale placée, un de mes abonnements ou de mes abonnés, ou moi (121, 126) ; tout autre
   * compte est absent. null : positions demandées mais illisibles (la liste reste servie) ; absent :
   * pas demandées.
   */
  positions?: FeedAuthorPositions | null
}
