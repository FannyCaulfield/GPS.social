import type { FeedPost } from '@/lib/types/feed'
import type { FeedPlatform } from '@/lib/types/feedActions'
import type { BookmarkNetworkStatus, BookmarkPlatform, FeedBookmarkEntry } from '@/lib/types/feedBookmarks'
import type { LinkedFeedNetworks } from './feedScreen'

/**
 * Les signets à l'écran (26/11/2026) — règles pures : le bouton plein, sur quoi un clic porte, ce
 * qu'on dit après. Le bouton est plein ou vide, sans nombre (Mastodon n'en donne aucun). État :
 * docs/etat/ETAT_signets.md.
 */

/** Plein : le post OU son jumeau est en signet depuis l'app. */
export function isBookmarked(post: FeedPost): boolean {
  if (post.bookmarked === true) return true
  return post.platform !== 'youtube' && post.twin?.bookmarked === true
}

export type BookmarkTarget = { platform: BookmarkPlatform; uri: string; source: 'post' | 'twin' }

export type BookmarkPlan = { undo: boolean; targets: BookmarkTarget[] }

/**
 * Ce que fait un clic sur le signet. Comme ♡ : le post et son jumeau sont le même article.
 * - plein → retirer partout où il est (le post, le jumeau), lié ou non : la route retire chez nous
 *   et, si elle l'y avait posé, sur le réseau ;
 * - vide → sur le post et son jumeau, pour chaque réseau lié ; aucun réseau lié → le post seul,
 *   gardé chez gps.social (jamais « Connecter … » : le signet ne dépend d'aucun réseau) ;
 * - une vidéo YouTube : la vidéo, chez gps.social seulement.
 */
export function planBookmark(post: FeedPost, linked: LinkedFeedNetworks): BookmarkPlan {
  const own: BookmarkTarget = { platform: post.platform, uri: post.uri, source: 'post' }
  if (post.platform === 'youtube') return { undo: post.bookmarked === true, targets: [own] }

  const twin: BookmarkTarget | null =
    post.twin && post.twin.platform !== post.platform ? { platform: post.twin.platform, uri: post.twin.uri, source: 'twin' } : null

  if (isBookmarked(post)) {
    const targets = [post.bookmarked ? own : null, twin && post.twin?.bookmarked ? twin : null].filter((t): t is BookmarkTarget => t !== null)
    return { undo: true, targets }
  }
  const usable = [own, ...(twin ? [twin] : [])].filter((target) => linked[target.platform as FeedPlatform])
  return { undo: false, targets: usable.length > 0 ? usable : [own] }
}

/** L'état d'un signet posé sur le post ou son jumeau. */
export function applyBookmark(post: FeedPost, source: 'post' | 'twin', value: boolean): FeedPost {
  if (source === 'post') return { ...post, bookmarked: value } as FeedPost
  if (post.platform === 'youtube' || !post.twin) return post
  return { ...post, twin: { ...post.twin, bookmarked: value } }
}

/**
 * Après un signet posé (il est gardé chez nous), ce qu'on dit, pour le premier réseau qui ne l'a pas :
 * - `reconnect` : la session n'a pas le droit, ou est à reconnecter — « Reconnecter … » ;
 * - `failed` : le réseau n'a pas répondu — il est dans Réglages › Mes signets ;
 * - rien : posé, YouTube, réseau pas lié, ou droit qu'aucune reconnexion ne donne (Fediverse).
 */
export type BookmarkNotice = { kind: 'reconnect' | 'failed'; network: FeedPlatform; code: string | null }

export function bookmarkNotice(results: ReadonlyArray<{ platform: BookmarkPlatform; network: BookmarkNetworkStatus | null; code: string | null; canReconnect: boolean }>): BookmarkNotice | null {
  for (const result of results) {
    if (result.platform === 'youtube') continue
    if ((result.network === 'scope_missing' || result.network === 'reauth_required') && result.canReconnect) {
      return { kind: 'reconnect', network: result.platform, code: result.code }
    }
  }
  for (const result of results) {
    if (result.platform !== 'youtube' && result.network === 'failed') return { kind: 'failed', network: result.platform, code: result.code }
  }
  return null
}

/** Ce que la liste dit d'un signet (une clé de `v3Settings.bookmarksPage.status`). */
export type BookmarkStatusKey = 'sent' | 'localOnly' | 'notSent' | 'notLinked'

export function bookmarkStatusKey(entry: Pick<FeedBookmarkEntry, 'platform' | 'network'>): BookmarkStatusKey {
  if (entry.platform === 'youtube' || entry.network === 'local_only') return 'localOnly'
  if (entry.network === 'sent') return 'sent'
  if (entry.network === 'not_linked') return 'notLinked'
  return 'notSent'
}

/** Une page de plus, sans doublon (un signet retiré puis reposé entre deux pages). */
export function appendBookmarks(current: readonly FeedBookmarkEntry[], next: readonly FeedBookmarkEntry[]): FeedBookmarkEntry[] {
  const seen = new Set(current.map((entry) => entry.uri))
  return [...current, ...next.filter((entry) => !seen.has(entry.uri))]
}
