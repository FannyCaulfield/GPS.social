/**
 * Les signets (26/11/2026) — types partagés entre POST /api/contents/bookmark,
 * GET et POST /api/contents/bookmarks, GET /api/contents/feed et l'écran.
 * État : docs/etat/ETAT_signets.md.
 *
 * Règle (26/11) : le signet est TOUJOURS gardé chez gps.social ; il part aussi sur le réseau
 * quand la session en a le droit. YouTube : chez gps.social seulement.
 */
import type { FeedMedia, FeedReadPlatform } from './feed'
import type { FeedPlatform } from './feedActions'

export type BookmarkPlatform = FeedReadPlatform

/**
 * Le signet sur le réseau (colonne `network_status` de network.feed_bookmarks, 167) :
 * - `sent` : posé sur Bluesky / Mastodon ;
 * - `scope_missing` : la session n'a pas le droit (connexion d'avant les signets) ;
 * - `reauth_required` : la session est à reconnecter ;
 * - `not_linked` : le réseau du post n'est pas lié ;
 * - `failed` : le réseau n'a pas répondu, ou a refusé (`code`) ;
 * - `local_only` : YouTube, chez gps.social seulement.
 */
export const BOOKMARK_NETWORK_STATUSES = ['sent', 'scope_missing', 'reauth_required', 'not_linked', 'failed', 'local_only'] as const
export type BookmarkNetworkStatus = (typeof BOOKMARK_NETWORK_STATUSES)[number]

/** Statuts qui attendent un envoi au réseau (POST /api/contents/bookmarks les rejoue). */
export const BOOKMARK_PENDING_STATUSES: readonly BookmarkNetworkStatus[] = ['scope_missing', 'reauth_required', 'failed']

/** Corps de POST /api/contents/bookmark. `uri` = celui du post dans GET /feed, ou celui de son `twin`. */
export interface FeedBookmarkRequest {
  platform: BookmarkPlatform
  uri: string
  /** true : retirer le signet (chez gps.social, et sur le réseau s'il y avait été posé). */
  undo?: boolean
}

/**
 * Réponse de POST /api/contents/bookmark : 200 dès que le signet est gardé (ou retiré) chez nous,
 * même si le réseau ne l'a pas eu — `network` le dit.
 */
export interface FeedBookmarkResponse {
  platform: BookmarkPlatform
  uri: string
  bookmarked: boolean
  /** Après un retrait : null. */
  network: BookmarkNetworkStatus | null
  /** Pourquoi le réseau ne l'a pas (code ERR_*) ; null quand il est posé, ou YouTube. */
  code: string | null
  /** `scope_missing` / `reauth_required` : se reconnecter donnerait le droit. */
  canReconnect: boolean
}

/** Ce que la liste relit du post au réseau (jamais gardé chez nous). */
export interface FeedBookmarkPreview {
  displayName: string | null
  handle: string | null
  avatarUrl: string | null
  /** Texte brut (HTML Mastodon nettoyé) ; titre pour une vidéo. */
  text: string
  createdAt: string | null
  /** La première image, s'il y en a une. */
  media: FeedMedia | null
}

export interface FeedBookmarkEntry {
  platform: BookmarkPlatform
  uri: string
  url: string | null
  author: string | null
  /** ISO 8601 : quand le signet a été posé. */
  bookmarkedAt: string
  network: BookmarkNetworkStatus
  code: string | null
  /**
   * null : le post n'a pas pu être relu (`unavailable` dit pourquoi). Une vidéo YouTube que YouTube
   * ne décrit pas (oEmbed muet ou refusé) garde sa vignette, tirée de son identifiant, sans titre.
   */
  post: FeedBookmarkPreview | null
  /**
   * Pourquoi `post` est null (27/11) : `removed` — le réseau dit que le post n'existe plus (supprimé
   * par son auteur ou la modération, compte disparu ; vidéo supprimée ou rendue privée) ; `unknown` —
   * le réseau n'a pas répondu, ou ne le montre pas sans connexion. null quand `post` est là.
   */
  unavailable: BookmarkUnavailable | null
}

export type BookmarkUnavailable = 'removed' | 'unknown'

/** Par réseau d'action : la session d'aujourd'hui a-t-elle le droit des signets ? */
export type BookmarkRights = Record<FeedPlatform, 'ok' | 'scope_missing' | 'reauth_required' | 'not_linked' | 'unknown'>

/** GET /api/contents/bookmarks?cursor= */
export interface FeedBookmarksResponse {
  bookmarks: FeedBookmarkEntry[]
  nextCursor: string | null
  /** Signets en attente d'envoi, par réseau (tous, pas seulement cette page). */
  pending: Record<FeedPlatform, number>
  rights: BookmarkRights
}

/** POST /api/contents/bookmarks { platform } : rejoue l'envoi des signets en attente de ce réseau. */
export interface FeedBookmarksSendResponse {
  platform: FeedPlatform
  sent: number
  /** Ceux qui attendent encore (droit toujours manquant, réseau muet, au-delà du lot). */
  remaining: number
  code: string | null
}
