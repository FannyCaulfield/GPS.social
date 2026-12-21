/**
 * Lecture des feeds (F6) — types partagés entre GET /api/contents/feed,
 * GET /api/contents/community, GET /api/contents/communities et l'écran (F7).
 * Contrat du service : NOTE_feeds_F4_2026-10-06.md.
 */
import { FEED_PLATFORMS, type FeedActionState, type FeedPlatform } from './feedActions'
import type { MemberBadge } from '../v3/memberBadge'

export const FEED_MODES = ['personal', 'global', 'community'] as const
export type FeedMode = (typeof FEED_MODES)[number]

/** Pourquoi le Global est servi à la place de ce qui était demandé. */
export type FeedFallbackReason =
  /** Personnel : des suivis qui partagent leurs posts, rien de montrable sur 48 h. */
  | 'no_posts'
  /** Personnel : des suivis, aucun ne partage ses posts. */
  | 'no_consent'
  /** Personnel : aucun suivi, ou personne inconnue du service. */
  | 'empty'
  /** Communauté sans id demandé : la personne n'a pas de communauté dans le graphe. */
  | 'no_community'

/**
 * `ranked` : classement dédié ; `members` : Global filtré aux membres (souvent vide) ;
 * `empty` : communauté sans membre, ou inconnue du service.
 */
export type FeedCommunityState = 'ranked' | 'members' | 'empty'

export interface FeedMedia {
  url: string
  alt: string | null
  type: string | null
  /**
   * Une vidéo Bluesky ou Mastodon (`type` en `video/…`) : l'adresse que le lecteur du feed charge
   * au tap (flux HLS Bluesky, fichier de l'instance Mastodon), en https ; absente sinon (le tap
   * ouvre alors le post). `url` reste son image fixe.
   */
  play?: string
}

/** L'autre version du même article, publiée par la même personne sur son autre réseau (F4-b). */
export interface FeedTwin {
  platform: FeedPlatform
  uri: string
  url: string
  actions: FeedActionState
  /** Le jumeau est en signet depuis l'app (network.feed_bookmarks, 167). Absent = non. */
  bookmarked?: boolean
}

/**
 * Ce que le feed LIT : les réseaux d'action, plus `youtube` (Y3) — les vidéos des personnes
 * morales. `youtube` n'est jamais une cible d'action : ni ♡ ↻, ni signalement, ni carte d'auteur
 * (ces chemins prennent `FeedPlatform`).
 */
export const FEED_READ_PLATFORMS = [...FEED_PLATFORMS, 'youtube'] as const
export type FeedReadPlatform = (typeof FEED_READ_PLATFORMS)[number]

interface FeedPostFields {
  /** Clé stable du post, et ce que POST /api/contents/like|repost attendent. */
  uri: string
  url: string
  handle: string
  displayName: string | null
  avatarUrl: string | null
  /** Le badge « Certifié » / « Vérifié » de l'auteur membre (07/12) ; absent pour un non-membre. */
  badge?: MemberBadge | null
  /** Toujours du texte brut : le HTML d'un post Mastodon est nettoyé par la route. */
  text: string
  createdAt: string
  likes: number
  reposts: number
  replies: number
  media: FeedMedia[]
  /** Ce que la personne a fait DEPUIS L'APP (network.feed_actions). */
  actions: FeedActionState
  /**
   * En signet depuis l'app (network.feed_bookmarks, 167, 26/11/2026) — vidéos comprises. Absent =
   * non (ou l'état n'a pas pu être lu).
   */
  bookmarked?: boolean
  /**
   * Preuve que l'auteur a été servi à cette personne (`feedAuthorProof.ts`, 24 h) : ce que
   * POST /api/contents/author exige pour rendre sa carte. Posée par GET /api/contents/feed sur un
   * post Bluesky ou Mastodon et sur la vidéo d'un membre ; absente ailleurs (carte sans profil).
   */
  authorProof?: string
}

/** Un post Bluesky ou Mastodon d'un membre (ou d'une personne morale) : on peut agir dessus. */
export interface FeedNetworkPost extends FeedPostFields {
  platform: FeedPlatform
  twin: FeedTwin | null
  /**
   * Le post d’une PERSONNE MORALE (service, migration 029, 13/11) : la clé de sa carte,
   * celle de la recherche (`i:<identité>` ou `x:<id X>`), posée par la route comme pour ses vidéos.
   * Absente ou null pour le post d'un membre : sa carte est celle de l'auteur (POST
   * /api/contents/author).
   */
  authorKey?: string | null
  /**
   * Le post d'une PERSONNE MORALE (le service le rend avec son `public_account_id`, 029) : l'étiquette
   * « Organisation » de l'en-tête (08/12). Posé par `toFeedPost`, retrouvée ou non ; absent pour un membre.
   */
  organisation?: boolean
  /** Le post cité, quand ce post en cite un et que le service l'a lu ; absent sinon. */
  quote?: FeedQuote | null
  /**
   * L'avant-goût des réponses sous le post replié (26/11) : une réponse gardée et lisible — celle d'un
   * membre suivi s'il y en a (Personnel), sinon la plus récente. Absent sans réponse lisible.
   */
  replyPreview?: FeedReplyPreview | null
}

/** Une réponse en avant-goût sous un post (service, `reply_preview` de GET /feed). */
export interface FeedReplyPreview {
  platform: FeedPlatform
  handle: string
  displayName: string | null
  avatarUrl: string | null
  /** Le début du texte, brut (HTML Mastodon nettoyé). */
  text: string
  member: boolean
  followed: boolean
}

/**
 * Une vidéo YouTube (service, Y1) : `uri` = `url` = l'adresse de la vidéo, `text` = son titre,
 * `media` = la vignette, compteurs à 0, jamais de jumeau, `actions` toujours vide.
 *
 * - d'une **personne morale** : `handle` = son pseudo X (peut être vide, jamais affiché),
 *   `displayName` = son nom, pas d'avatar, `author` null ;
 * - d'un **membre** (service, migration 022, 28/10) : `author` = son compte Bluesky ou Mastodon
 *   auteur ; `handle`, `displayName`, `avatarUrl` sont ceux de ce compte ; `authorKey` null.
 */
export interface FeedVideoPost extends FeedPostFields {
  platform: 'youtube'
  twin: null
  /**
   * Le compte auteur d'une vidéo de membre : `id` = le DID Bluesky, ou `nom@instance` Mastodon (ce
   * par quoi la carte de l'auteur retrouve la personne). null pour une personne morale.
   */
  author: { platform: FeedPlatform; id: string } | null
  /**
   * La carte de la personne morale (GET /api/search/profile) : `i:<identité>` si son compte X est
   * au dictionnaire, sinon `x:<id X>`. Posée par la route d'après le pseudo X ; null si elle n'est
   * pas retrouvée (l'en-tête n'ouvre alors rien).
   */
  authorKey: string | null
  /** Le nombre de vues à la dernière lecture du flux par le service ; null s'il n'est pas connu. */
  views: number | null
  /** Le pseudo YouTube de la chaîne, sans « @ » (service, migration 021) ; null tant qu'il n'est pas relevé. */
  channelHandle: string | null
}

export type FeedPost = FeedNetworkPost | FeedVideoPost

/**
 * Le post cité par une citation (service, migration 026 ; règle du 05/11), relayé par
 * `GET /api/contents/feed` :
 *
 * - `available` : le post cité est public, que son auteur soit membre ou non — son texte (brut :
 *   la route nettoie le HTML d'un post Mastodon, comme `text`) ;
 * - `unavailable` : son auteur est un membre qui ne partage pas ses posts, le post a été supprimé,
 *   ou la citation est détachée / pas acceptée — l'adresse publique seule (`url` null quand le
 *   service ne la connaît pas), rien de l'auteur d'origine.
 *
 * Le post cité s'affiche en entier (05/11) : tout son texte et ses images (`media`, comme
 * un post ; service, migration 027). Ni compteurs.
 */
export type FeedQuote =
  | {
      status: 'available'
      platform: FeedPlatform
      uri: string
      url: string
      handle: string
      displayName: string | null
      text: string
      createdAt: string
      media: FeedMedia[]
    }
  | {
      status: 'unavailable'
      platform: FeedPlatform
      uri: string
      url: string | null
      /**
       * Pourquoi, quand le service le sait (26/11) : l'auteur ne se montre qu'aux personnes connectées
       * (`login_required`), post masqué (`restricted`), supprimé (`deleted`). Absent : on ne dit rien.
       */
      reason?: FeedQuoteUnavailableReason
    }

export const FEED_QUOTE_UNAVAILABLE_REASONS = ['login_required', 'restricted', 'deleted'] as const
export type FeedQuoteUnavailableReason = (typeof FEED_QUOTE_UNAVAILABLE_REASONS)[number]

export function isNetworkPost(post: FeedPost): post is FeedNetworkPost {
  return post.platform !== 'youtube'
}

export interface FeedMeta {
  /** Ce qui est réellement servi. Différent de `mode` : un repli, voir `fallbackReason`. */
  served: FeedMode
  fallbackReason: FeedFallbackReason | null
  /** La communauté servie ; null hors mode Communauté et quand le Global la remplace. */
  community: { id: number; state: FeedCommunityState } | null
  /** Heure du classement servi (ISO 8601) ; Personnel : l'heure de la requête. Null si inconnue. */
  computedAt: string | null
  /** Posts montrables sur 48 h, tous feeds confondus. Null si inconnu. */
  windowPosts: number | null
  /** true : réponse de secours du service (son Redis ne répond pas). */
  snapshot: boolean
  /**
   * Le feed « vérifiés » (08/12) : true quand la liste ne garde que les auteurs Certifiés ou Vérifiés
   * (`verified=1`, filtré par le service) ; `windowPosts` compte alors ces seuls auteurs. Absent : pas de filtre.
   */
  verified?: boolean
  /**
   * Filtrer par plateforme (17/12) : les plateformes gardées (`networks=`, filtré par le service), dans
   * l'ordre bluesky, mastodon, youtube ; `windowPosts` compte alors ces seules plateformes. Absent : toutes.
   */
  networks?: Array<'bluesky' | 'mastodon' | 'youtube'>
}

export interface FeedResponse {
  /** Ce qui a été demandé. */
  mode: FeedMode
  posts: FeedPost[]
  meta: FeedMeta
  /**
   * Desktop (DK4) : la place sur la carte des auteurs de ces posts, seulement avec `positions=1`
   * (le panneau de l'accueil desktop). null : lecture impossible (121 absente, base lente) — le feed
   * est servi sans points. Absent : pas demandé (mobile).
   */
  positions?: FeedAuthorPositions | null
}

/**
 * La place d'un auteur (coordonnées du graphe, comme les routes de la carte), par clé de compte
 * auteur (`feedPositionKey`) : seulement pour une personne visible sur le graphe, une personne
 * morale, un de mes abonnements ou moi (121) ; tout autre auteur est absent, quelle qu'en soit la
 * raison.
 */
export interface FeedAuthorPlace {
  x: number
  y: number
  community: number
  /** La sous-communauté (`C.k`) ; null pour le bruit ou une version sans sous-communautés. */
  sub: string | null
}

export interface FeedAuthorPositions {
  /** La version du graphe de ces positions : une carte sur une autre version les ignore. */
  version: number
  authors: Record<string, FeedAuthorPlace>
}

/** GET /api/contents/community. Null : aucun pont vers le graphe, pas de pastille punaisée. */
export interface ViewerCommunityResponse {
  community: number | null
}

/** GET /api/contents/communities : ma communauté d'abord, puis les autres par id. */
export interface FeedCommunitiesResponse {
  mine: number | null
  communities: Array<{ id: number; mine: boolean }>
}
