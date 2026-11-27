import { z } from 'zod'
import { FEED_READ_PLATFORMS, type FeedMedia, type FeedPost } from '@/lib/types/feed'
import { FEED_PLATFORMS } from '@/lib/types/feedActions'
import type { BookmarkNetworkStatus, FeedBookmarkPreview } from '@/lib/types/feedBookmarks'
import { mastodonHtmlToText } from './feed'
import { isFeedReportUri } from './feedReport'
import { youtubeVideoId } from './feedVideo'

/**
 * Les signets (26/11/2026) — règles pures : corps des routes, curseur de la liste, ce qu'on tire
 * d'une erreur du réseau, ce qu'on relit d'un post pour la liste. Aucun appel réseau ni base ici.
 * État : docs/etat/ETAT_signets.md.
 */

/**
 * Corps de POST /api/contents/bookmark. Un post Bluesky ou Mastodon (le motif des actions) ou une
 * vidéo YouTube (le motif du signalement). `uri` est exclu des filtres du middleware (un hôte en
 * punycode contient `--`, une adresse YouTube un `=`) : c'est ce motif qui le valide.
 */
export const FeedBookmarkBodySchema = z
  .object({
    platform: z.enum(FEED_READ_PLATFORMS),
    uri: z.string().min(1).max(600),
    undo: z.boolean().optional(),
  })
  .strict()
  .refine((body) => isFeedReportUri(body.platform, body.uri), { message: 'Invalid post uri', path: ['uri'] })

/** Corps de POST /api/contents/bookmarks : rejouer l'envoi des signets en attente d'un réseau. */
export const FeedBookmarksSendBodySchema = z.object({ platform: z.enum(FEED_PLATFORMS) }).strict()

/** Une page de la liste des Réglages. */
export const BOOKMARKS_PAGE_SIZE = 20
/** Un « Envoyer » rejoue au plus ce nombre de signets (le reste au prochain). */
export const BOOKMARKS_SEND_BATCH = 25

// ---------------------------------------------------------------------------------------------
// Curseur : (date, uri) du dernier signet rendu, en base64url sans padding (ni `=` ni `--` dans
// l'URL : filtres de sécurité, règle v3-erreurs-support).
// ---------------------------------------------------------------------------------------------

const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,1200}$/
const CursorSchema = z.object({ at: z.string().datetime({ offset: true }), uri: z.string().min(1).max(600) }).strict()

export function encodeBookmarkCursor(at: Date | string, uri: string): string {
  const iso = typeof at === 'string' ? at : at.toISOString()
  return Buffer.from(JSON.stringify({ at: iso, uri }), 'utf8').toString('base64url')
}

export function decodeBookmarkCursor(raw: string | null | undefined): { at: string; uri: string } | null | 'invalid' {
  if (raw == null || raw === '') return null
  if (!CURSOR_PATTERN.test(raw)) return 'invalid'
  try {
    const parsed = CursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : 'invalid'
  } catch {
    return 'invalid'
  }
}

// ---------------------------------------------------------------------------------------------
// Ce que le réseau a dit → l'état gardé avec le signet
// ---------------------------------------------------------------------------------------------

/** Le code rendu à l'écran pour un état sans erreur propre. */
export function bookmarkStatusCode(status: BookmarkNetworkStatus, error: string | null): string | null {
  switch (status) {
    case 'sent':
    case 'local_only':
      return null
    case 'scope_missing':
      return 'ERR_FEED_SCOPE_MISSING'
    case 'reauth_required':
      return 'ERR_AUTH_REAUTH_REQUIRED'
    case 'not_linked':
      return 'ERR_AUTH_PROVIDER_MISSING'
    case 'failed':
      return error ?? 'ERR_FEED_NETWORK_UNAVAILABLE'
  }
}

/** Une ApiError levée en parlant au réseau, lue comme un état du signet (il reste gardé chez nous). */
export function bookmarkStatusFromError(code: string): BookmarkNetworkStatus {
  if (code === 'ERR_FEED_SCOPE_MISSING') return 'scope_missing'
  if (code === 'ERR_AUTH_REAUTH_REQUIRED') return 'reauth_required'
  if (code === 'ERR_AUTH_PROVIDER_MISSING') return 'not_linked'
  return 'failed'
}

/**
 * Retirer un signet posé sur le réseau : quand le réseau ne peut plus rien (compte délié, session
 * perdue, droit absent, post supprimé), on retire quand même chez nous ; quand il est seulement
 * muet (panne, quota), on garde le signet pour un nouvel essai — sinon il resterait sur le réseau
 * sans qu'on puisse le voir d'ici.
 */
export function undoKeepsBookmark(code: string): boolean {
  return code === 'ERR_FEED_NETWORK_UNAVAILABLE' || code === 'ERR_FEED_NETWORK_RATE_LIMITED' || code === 'ERR_FEED_INSTANCE_DOWN'
}

// ---------------------------------------------------------------------------------------------
// Les adresses
// ---------------------------------------------------------------------------------------------

/**
 * Un statut Mastodon par son adresse publique (`https://hote/@nom/123`, `/users/nom/statuses/123`) :
 * l'hôte et l'identifiant local de l'instance de l'auteur ; null sinon.
 */
export function mastodonStatusLocation(uri: string): { host: string; id: string; account: string | null } | null {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const parts = url.pathname.split('/').filter(Boolean)
  const id = parts[parts.length - 1]
  if (!id || !/^[A-Za-z0-9]{1,64}$/.test(id)) return null
  let account: string | null = null
  if (parts[0]?.startsWith('@') && parts.length === 2) account = parts[0].slice(1)
  else if (parts[0] === 'users' && parts[2] === 'statuses' && parts.length === 4) account = parts[1]
  return { host: url.hostname.toLowerCase(), id, account: account ? decodeURIComponent(account) : null }
}

/** L'auteur d'un statut tiré de son adresse : `nom@hote` (le compte d'un statut `/@nom@autre/…` aussi). */
export function mastodonAuthorFromUri(uri: string): string | null {
  const location = mastodonStatusLocation(uri)
  if (!location?.account) return null
  return location.account.includes('@') ? location.account : `${location.account}@${location.host}`
}

// ---------------------------------------------------------------------------------------------
// Ce que la liste relit (jamais gardé chez nous)
// ---------------------------------------------------------------------------------------------

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const https = (value: unknown): string | null => {
  const s = str(value)
  if (!s) return null
  try {
    return new URL(s).protocol === 'https:' ? s : null
  } catch {
    return null
  }
}

/** Un post de `app.bsky.feed.getPosts` (AppView publique). */
export function blueskyPreview(post: unknown): FeedBookmarkPreview | null {
  const p = post as {
    author?: { handle?: unknown; displayName?: unknown; avatar?: unknown }
    record?: { text?: unknown; createdAt?: unknown }
    indexedAt?: unknown
    embed?: { images?: Array<{ thumb?: unknown; alt?: unknown }>; media?: { images?: Array<{ thumb?: unknown; alt?: unknown }> }; thumbnail?: unknown; external?: { thumb?: unknown } }
  } | null
  if (!p || typeof p !== 'object') return null
  const image = p.embed?.images?.[0] ?? p.embed?.media?.images?.[0]
  const thumb = https(image?.thumb) ?? https(p.embed?.thumbnail) ?? https(p.embed?.external?.thumb)
  const media: FeedMedia | null = thumb ? { url: thumb, alt: str(image?.alt), type: null } : null
  return {
    displayName: str(p.author?.displayName),
    handle: str(p.author?.handle),
    avatarUrl: https(p.author?.avatar),
    text: typeof p.record?.text === 'string' ? p.record.text : '',
    createdAt: str(p.record?.createdAt) ?? str(p.indexedAt),
    media,
  }
}

/** Un statut de `GET /api/v1/statuses/:id` (instance de l'auteur, sans jeton). */
export function mastodonPreview(status: unknown, host: string): FeedBookmarkPreview | null {
  const s = status as {
    content?: unknown
    created_at?: unknown
    account?: { acct?: unknown; display_name?: unknown; avatar?: unknown }
    media_attachments?: Array<{ type?: unknown; preview_url?: unknown; description?: unknown }>
  } | null
  if (!s || typeof s !== 'object') return null
  const acct = str(s.account?.acct)
  const attachment = (s.media_attachments ?? []).find((m) => https(m?.preview_url))
  return {
    displayName: str(s.account?.display_name),
    handle: acct ? (acct.includes('@') ? acct : `${acct}@${host}`) : null,
    avatarUrl: https(s.account?.avatar),
    text: typeof s.content === 'string' ? mastodonHtmlToText(s.content) : '',
    createdAt: str(s.created_at),
    media: attachment ? { url: https(attachment.preview_url)!, alt: str(attachment.description), type: str(attachment.type) } : null,
  }
}

/**
 * La vignette d'une vidéo YouTube, tirée de son identifiant (la même que le feed) : elle ne
 * dépend pas d'une réponse de YouTube à notre serveur. null si l'adresse n'est pas une vidéo.
 */
export function youtubeThumbnail(uri: string): string | null {
  const id = youtubeVideoId(uri)
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null
}

/**
 * La carte d'une vidéo YouTube : titre et chaîne de l'oEmbed quand YouTube répond, sinon la
 * chaîne gardée au signet (`author`) et pas de titre ; la vignette toujours (27/11 : la beta
 * montrait « Post plus disponible » pour une vidéo bien là, YouTube ne répondant pas au serveur).
 */
export function youtubePreview(oembed: unknown, uri: string, author: string | null = null): FeedBookmarkPreview | null {
  const o = oembed as { title?: unknown; author_name?: unknown; thumbnail_url?: unknown } | null
  const described = o && typeof o === 'object' ? o : null
  const thumb = https(described?.thumbnail_url) ?? youtubeThumbnail(uri)
  if (!thumb && !str(described?.title)) return null
  return {
    displayName: str(described?.author_name) ?? author,
    handle: null,
    avatarUrl: null,
    text: str(described?.title) ?? '',
    createdAt: null,
    media: thumb ? { url: thumb, alt: null, type: 'video/youtube' } : null,
  }
}

// ---------------------------------------------------------------------------------------------
// Le feed : l'état des signets de la personne
// ---------------------------------------------------------------------------------------------

/** Les `uri` dont le feed veut l'état : chaque post, son jumeau, chaque vidéo. */
export function feedBookmarkUris(posts: readonly FeedPost[]): string[] {
  const uris = new Set<string>()
  for (const post of posts) {
    uris.add(post.uri)
    if (post.platform !== 'youtube' && post.twin) uris.add(post.twin.uri)
  }
  return [...uris]
}

/** Pose `bookmarked` sur les posts, leurs jumeaux et les vidéos. */
export function withBookmarkStates(posts: FeedPost[], bookmarked: ReadonlySet<string>): FeedPost[] {
  return posts.map((post) =>
    post.platform === 'youtube'
      ? { ...post, bookmarked: bookmarked.has(post.uri) }
      : {
          ...post,
          bookmarked: bookmarked.has(post.uri),
          twin: post.twin ? { ...post.twin, bookmarked: bookmarked.has(post.twin.uri) } : null,
        },
  )
}
