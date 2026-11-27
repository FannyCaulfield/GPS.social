import { z } from 'zod'
import type { FeedMedia, FeedNetworkPost } from '@/lib/types/feed'
import { mastodonHtmlToText } from './feed'
import { mastodonStatusLocation } from './feedBookmarks'
import { V3_APP_POST_PATH } from './routes'

/**
 * La fiche d'un post, `/app/post/<id>` (27/11/2026, demandée par Fanny : « une simple fiche de post
 * comme on a une fiche de profil ») — règles pures, sans React ni réseau. État :
 * `docs/etat/ETAT_feeds_app.md`.
 *
 * - `<id>` : l'adresse du post (at-uri Bluesky, adresse `https` d'un statut Mastodon, ou l'adresse web
 *   `bsky.app/profile/…/post/…`) en base64url sans padding — ni `=` ni `--` dans l'URL (filtres de
 *   sécurité, règle `v3-erreurs-support`).
 * - Le post se relit au réseau, sans jeton (AppView publique de Bluesky, instance de l'auteur), comme
 *   la liste des signets : n'importe quel post public, pas seulement ceux du feed. Ce que le feed ne
 *   montre pas ne se montre pas ici non plus (`restricted`) : un auteur Bluesky
 *   `!no-unauthenticated`, des labels qui retirent un post, un statut Mastodon sensible, avec
 *   avertissement, ni public ni non listé.
 */

export const POST_REF_MAX_LENGTH = 600

/** L'identifiant d'URL d'un post (navigateur et serveur : `btoa` / `TextEncoder`). */
export function encodePostId(ref: string): string {
  const bytes = new TextEncoder().encode(ref)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Le chemin de la fiche d'un post (Bluesky ou Mastodon) ; null pour une autre adresse (YouTube…). */
export function postPagePath(ref: string | null | undefined): string | null {
  if (!ref || ref.length > POST_REF_MAX_LENGTH || !postRefNetwork(ref)) return null
  return `${V3_APP_POST_PATH}/${encodePostId(ref)}`
}

export const PostIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,820}$/)

/** L'adresse rangée dans l'identifiant ; null si illisible. */
export function decodePostId(id: string): string | null {
  if (!PostIdSchema.safeParse(id).success) return null
  try {
    const base64 = id.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    const ref = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
    if (!ref || ref.length > POST_REF_MAX_LENGTH || /[\s\u0000-\u001f]/.test(ref)) return null
    return ref
  } catch {
    return null
  }
}

const BLUESKY_AT_URI = /^at:\/\/([A-Za-z0-9._:%-]{3,253})\/app\.bsky\.feed\.post\/([A-Za-z0-9._~:-]{1,512})$/

/** Bluesky : l'auteur (DID ou pseudo) et la clé du post, depuis une at-uri ou une adresse bsky.app. */
export function blueskyPostRef(ref: string): { actor: string; rkey: string } | null {
  const at = BLUESKY_AT_URI.exec(ref)
  if (at) return { actor: decodeURIComponent(at[1]), rkey: at[2] }
  try {
    const url = new URL(ref)
    if (url.protocol !== 'https:' || url.hostname !== 'bsky.app') return null
    const [profile, actor, post, rkey, ...rest] = url.pathname.split('/').filter(Boolean)
    if (profile !== 'profile' || post !== 'post' || !actor || !rkey || rest.length > 0) return null
    if (!/^[A-Za-z0-9._~:-]{1,512}$/.test(rkey)) return null
    return { actor: decodeURIComponent(actor), rkey }
  } catch {
    return null
  }
}

/** Le réseau d'une adresse de post : Bluesky (at-uri, bsky.app), sinon Mastodon (un statut https). */
export function postRefNetwork(ref: string): 'bluesky' | 'mastodon' | null {
  if (blueskyPostRef(ref)) return 'bluesky'
  const location = mastodonStatusLocation(ref)
  return location && !NOT_MASTODON_HOSTS.test(location.host) ? 'mastodon' : null
}

/** Des adresses qui ne sont jamais un statut Mastodon (une vidéo YouTube, un post X…). */
const NOT_MASTODON_HOSTS = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|x\.com|twitter\.com|linkedin\.com|bsky\.app)$/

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
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)

/** Labels qui retirent un post du feed (les mêmes que le service : contenu adulte, violence, modération). */
const RESTRICTED_LABELS = new Set(['porn', 'sexual', 'nudity', 'graphic-media', 'gore', '!hide', '!warn'])

function blueskyBskyUrl(uri: string, handle: string | null): string {
  const match = BLUESKY_AT_URI.exec(uri)
  const profile = handle ?? match?.[1] ?? ''
  return match ? `https://bsky.app/profile/${encodeURIComponent(profile)}/post/${encodeURIComponent(match[2])}` : ''
}

/** Un post de `app.bsky.feed.getPosts` (AppView publique) → la carte du feed ; `restricted` ; null. */
export function blueskyViewToFeedPost(view: unknown): FeedNetworkPost | 'restricted' | null {
  const p = view as {
    uri?: unknown
    author?: { handle?: unknown; displayName?: unknown; avatar?: unknown; labels?: Array<{ val?: unknown }> }
    record?: { text?: unknown; createdAt?: unknown }
    indexedAt?: unknown
    likeCount?: unknown
    repostCount?: unknown
    replyCount?: unknown
    labels?: Array<{ val?: unknown }>
    embed?: {
      images?: Array<{ fullsize?: unknown; thumb?: unknown; alt?: unknown }>
      media?: { images?: Array<{ fullsize?: unknown; thumb?: unknown; alt?: unknown }> }
      thumbnail?: unknown
      playlist?: unknown
      alt?: unknown
    }
  } | null
  const uri = str(p?.uri)
  if (!p || !uri || !BLUESKY_AT_URI.test(uri)) return null
  if ((p.author?.labels ?? []).some((label) => label?.val === '!no-unauthenticated')) return 'restricted'
  if ([...(p.labels ?? []), ...(p.author?.labels ?? [])].some((label) => typeof label?.val === 'string' && RESTRICTED_LABELS.has(label.val))) return 'restricted'
  const handle = str(p.author?.handle)
  const images = p.embed?.images ?? p.embed?.media?.images ?? []
  const media: FeedMedia[] = images.flatMap((image) => {
    const url = https(image?.fullsize) ?? https(image?.thumb)
    return url ? [{ url, alt: str(image?.alt), type: null }] : []
  })
  const thumbnail = https(p.embed?.thumbnail)
  if (media.length === 0 && thumbnail) media.push({ url: thumbnail, alt: str(p.embed?.alt), type: 'video/*' })
  return {
    platform: 'bluesky',
    uri,
    url: blueskyBskyUrl(uri, handle),
    handle: handle ?? '',
    displayName: str(p.author?.displayName),
    avatarUrl: https(p.author?.avatar),
    text: typeof p.record?.text === 'string' ? p.record.text : '',
    createdAt: str(p.record?.createdAt) ?? str(p.indexedAt) ?? new Date(0).toISOString(),
    likes: count(p.likeCount),
    reposts: count(p.repostCount),
    replies: count(p.replyCount),
    media,
    actions: { liked: false, reposted: false },
    twin: null,
  }
}

/** Un statut de `GET /api/v1/statuses/:id` (instance de l'auteur, sans jeton) → la carte du feed. */
export function mastodonStatusToFeedPost(status: unknown, host: string): FeedNetworkPost | 'restricted' | null {
  const s = status as {
    uri?: unknown
    url?: unknown
    content?: unknown
    created_at?: unknown
    visibility?: unknown
    sensitive?: unknown
    spoiler_text?: unknown
    favourites_count?: unknown
    reblogs_count?: unknown
    replies_count?: unknown
    reblog?: unknown
    account?: { acct?: unknown; display_name?: unknown; avatar?: unknown }
    media_attachments?: Array<{ type?: unknown; url?: unknown; preview_url?: unknown; description?: unknown }>
  } | null
  // La clé du service feed pour un statut : son adresse web (`url`), sinon son `uri` ActivityPub
  // (`mastodon_status_key`) — celle que lisent ses réponses, ♡ ↻ et le signet (27/11 : avec `uri`, la
  // fiche ne trouvait pas les réponses gardées).
  const uri = https(s?.url) ?? https(s?.uri)
  if (!s || !uri) return null
  if (s.reblog) return null
  if (s.visibility !== 'public' && s.visibility !== 'unlisted') return 'restricted'
  if (s.sensitive === true || str(s.spoiler_text)) return 'restricted'
  const acct = str(s.account?.acct)
  const media: FeedMedia[] = (s.media_attachments ?? []).flatMap((m) => {
    const type = str(m?.type)
    const url = type === 'image' ? (https(m?.url) ?? https(m?.preview_url)) : https(m?.preview_url)
    return url ? [{ url, alt: str(m?.description), type: type === 'image' ? null : type ? `${type === 'gifv' ? 'video' : type}/*` : null }] : []
  })
  return {
    platform: 'mastodon',
    uri,
    url: uri,
    handle: acct ? (acct.includes('@') ? acct : `${acct}@${host}`) : '',
    displayName: str(s.account?.display_name),
    avatarUrl: https(s.account?.avatar),
    text: typeof s.content === 'string' ? mastodonHtmlToText(s.content) : '',
    createdAt: str(s.created_at) ?? new Date(0).toISOString(),
    likes: count(s.favourites_count),
    reposts: count(s.reblogs_count),
    replies: count(s.replies_count),
    media,
    actions: { liked: false, reposted: false },
    twin: null,
  }
}

/** Réponse de GET /api/contents/post-view. `unavailable` : `restricted` ou `removed` (`post` null). */
export interface PostViewResponse {
  post: FeedNetworkPost | null
  unavailable: 'restricted' | 'removed' | null
  /** L'adresse web connue, pour « Voir sur … » quand le post ne se montre pas ici. */
  url: string | null
  network: 'bluesky' | 'mastodon'
}
