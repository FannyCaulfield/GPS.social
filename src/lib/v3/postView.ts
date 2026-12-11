import { z } from 'zod'
import type { FeedMedia, FeedNetworkPost, FeedQuote, FeedQuoteUnavailableReason } from '@/lib/types/feed'
import { mastodonHtmlToText } from './feed'
import { mastodonStatusLocation } from './feedBookmarks'
import { mediaPlayUrl } from './feedVideo'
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
 * - Images et post cité : lus comme le service les lit pour le feed (30/11 : la vignette d'une carte
 *   de lien, la vidéo d'une citation, le GIF Mastodon, le post cité manquaient à la fiche).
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

/**
 * La fiche d'un post de l'app (feed, carte de profil, recherche, fiche d'une communauté, post cité ;
 * 30/11 : le tap sur un post ouvre sa fiche, partout). Bluesky : son at-uri (rien à résoudre) ;
 * Mastodon : son adresse web, sinon son `uri` (la clé que le service donne à ses réponses). Null pour
 * une vidéo YouTube : elle garde son lien vers YouTube.
 */
export function feedPostPagePath(post: { platform: string; uri: string; url: string | null }): string | null {
  if (post.platform === 'bluesky') return postPagePath(post.uri) ?? postPagePath(post.url)
  if (post.platform === 'mastodon') return postPagePath(post.url) ?? postPagePath(post.uri)
  return null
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

/** Au plus 4 images par post, comme le service. */
const MAX_MEDIA = 4

type Json = Record<string, unknown>
const obj = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null)
/** `[{val}]` → les valeurs ; tolère tout. */
const labelValues = (labels: unknown): string[] =>
  Array.isArray(labels) ? labels.flatMap((label) => (typeof obj(label)?.val === 'string' ? [obj(label)!.val as string] : [])) : []

/**
 * Les images d'une vue d'embed Bluesky, comme le service (`extract_bluesky_media`, 30/11 : la fiche
 * perdait la vignette d'une carte de lien) : photos, image fixe d'une vidéo (et son flux), vignette
 * d'une carte de lien ; d'une citation avec média, la partie média.
 */
function blueskyEmbedMedia(value: unknown): FeedMedia[] {
  let embed = obj(value)
  if (embed && obj(embed.media)) embed = obj(embed.media)
  if (!embed) return []
  const media: FeedMedia[] = []
  if (Array.isArray(embed.images)) {
    for (const image of embed.images) {
      const url = https(obj(image)?.fullsize) ?? https(obj(image)?.thumb)
      if (url) media.push({ url, alt: str(obj(image)?.alt), type: null })
    }
  } else if (https(embed.thumbnail)) {
    const video: FeedMedia = { url: https(embed.thumbnail)!, alt: str(embed.alt), type: 'video/*' }
    const play = mediaPlayUrl({ type: video.type, play: embed.playlist })
    if (play) video.play = play
    media.push(video)
  } else if (obj(embed.external)) {
    const url = https(obj(embed.external)!.thumb)
    if (url) media.push({ url, alt: str(obj(embed.external)!.title), type: null })
  }
  return media.slice(0, MAX_MEDIA)
}

/**
 * Le post cité d'une vue Bluesky, comme le service (`bluesky_quote_from_view`) : montrable → la carte
 * du post cité ; supprimé → `deleted` ; auteur `!no-unauthenticated` → `login_required` ; labels →
 * `restricted` ; détaché, bloqué, illisible → non disponible sans raison. Null sans citation d'un post
 * (une liste, un feed cités ne sont pas des citations). Un seul niveau.
 */
function blueskyQuote(value: unknown): FeedQuote | null {
  let view = obj(obj(value)?.record)
  // Citation avec média : `record` est la vue `app.bsky.embed.record#view`, le post cité un niveau plus bas.
  if (view && !('uri' in view) && obj(view.record)) view = obj(view.record)
  const uri = str(view?.uri)
  if (!view || !uri || !BLUESKY_AT_URI.test(uri)) return null
  const url = blueskyBskyUrl(uri, null)
  const unavailable = (reason?: FeedQuoteUnavailableReason): FeedQuote => ({ status: 'unavailable', platform: 'bluesky', uri, url, ...(reason ? { reason } : {}) })
  const kind = str(view.$type)
  if (kind === 'app.bsky.embed.record#viewNotFound' || view.notFound === true) return unavailable('deleted')
  if (kind !== 'app.bsky.embed.record#viewRecord') return unavailable()
  const author = obj(view.author)
  const record = obj(view.value)
  if (!author || !record) return unavailable()
  if (labelValues(author.labels).includes('!no-unauthenticated')) return unavailable('login_required')
  if ([...labelValues(view.labels), ...labelValues(obj(record.labels)?.values)].some((label) => RESTRICTED_LABELS.has(label))) return unavailable('restricted')
  const did = str(author.did)
  const createdAt = str(record.createdAt)
  if (!did || !createdAt || Number.isNaN(Date.parse(createdAt))) return unavailable()
  return {
    status: 'available',
    platform: 'bluesky',
    uri,
    url,
    handle: str(author.handle) ?? did,
    displayName: str(author.displayName),
    text: typeof record.text === 'string' ? record.text : '',
    createdAt,
    media: blueskyEmbedMedia(Array.isArray(view.embeds) ? view.embeds[0] : null),
  }
}

/** Un post de `app.bsky.feed.getPosts` (AppView publique) → la carte du feed ; `restricted` ; null. */
export function blueskyViewToFeedPost(view: unknown): FeedNetworkPost | 'restricted' | null {
  const p = view as {
    uri?: unknown
    author?: { handle?: unknown; displayName?: unknown; avatar?: unknown; labels?: Array<{ val?: unknown }> }
    record?: { text?: unknown; createdAt?: unknown; labels?: unknown }
    indexedAt?: unknown
    likeCount?: unknown
    repostCount?: unknown
    replyCount?: unknown
    labels?: Array<{ val?: unknown }>
    embed?: unknown
  } | null
  const uri = str(p?.uri)
  if (!p || !uri || !BLUESKY_AT_URI.test(uri)) return null
  if (labelValues(p.author?.labels).includes('!no-unauthenticated')) return 'restricted'
  // Labels de la vue, de l'auteur, et self-labels du record (`{values: [{val}]}`), comme le service.
  if ([...labelValues(p.labels), ...labelValues(p.author?.labels), ...labelValues(obj(p.record?.labels)?.values)].some((label) => RESTRICTED_LABELS.has(label))) return 'restricted'
  const handle = str(p.author?.handle)
  const quote = blueskyQuote(p.embed)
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
    media: blueskyEmbedMedia(p.embed),
    actions: { liked: false, reposted: false },
    twin: null,
    ...(quote ? { quote } : {}),
  }
}

/**
 * Les images d'un statut Mastodon, comme le service (`extract_mastodon_media`) : image et GIF → une
 * image (le GIF par son image fixe : son `url` est un mp4) ; vidéo → son image fixe, repère vidéo, et le
 * fichier à lire ; l'audio et le reste ignorés. L'original d'une image plutôt que son aperçu (une fiche).
 */
function mastodonMedia(attachments: unknown): FeedMedia[] {
  const media: FeedMedia[] = []
  for (const attachment of Array.isArray(attachments) ? attachments : []) {
    const m = obj(attachment)
    const type = str(m?.type)
    const alt = str(m?.description)
    if (type === 'image') {
      const url = https(m?.url) ?? https(m?.preview_url)
      if (url) media.push({ url, alt, type: null })
    } else if (type === 'gifv') {
      const url = https(m?.preview_url)
      if (url) media.push({ url, alt, type: null })
    } else if (type === 'video') {
      const url = https(m?.preview_url)
      if (!url) continue
      const video: FeedMedia = { url, alt, type: 'video/*' }
      const play = mediaPlayUrl({ type: video.type, play: m?.url })
      if (play) video.play = play
      media.push(video)
    }
  }
  return media.slice(0, MAX_MEDIA)
}

/**
 * Le statut cité (Mastodon 4.4, `quote`), comme le service (`mastodon_quote`) : citation acceptée d'un
 * statut public et pas sensible → sa carte ; citation supprimée → `deleted` ; statut cité non public ou
 * sensible → `restricted` ; en attente, refusée, sans statut lisible → non disponible sans raison.
 */
function mastodonQuote(value: unknown, own: string, host: string): FeedQuote | null {
  const quote = obj(value)
  if (!quote) return null
  const state = str(quote.state)
  const quoted = obj(quote.quoted_status)
  const key = quoted ? (https(quoted.url) ?? https(quoted.uri)) : null
  if (!quoted || !key) {
    const id = str(quote.quoted_status_id)
    return { status: 'unavailable', platform: 'mastodon', uri: id ? `${own}#quote-${id}` : `${own}#quote`, url: null, ...(state === 'deleted' ? { reason: 'deleted' as const } : {}) }
  }
  const unavailable = (reason?: FeedQuoteUnavailableReason): FeedQuote => ({ status: 'unavailable', platform: 'mastodon', uri: key, url: key, ...(reason ? { reason } : {}) })
  if (state === 'deleted') return unavailable('deleted')
  if (state !== 'accepted') return unavailable()
  if (quoted.visibility !== 'public' || quoted.sensitive === true) return unavailable('restricted')
  const account = obj(quoted.account)
  const acct = str(account?.acct)?.replace(/^@/, '')
  const createdAt = str(quoted.created_at)
  if (!acct || !createdAt || Number.isNaN(Date.parse(createdAt))) return unavailable()
  return {
    status: 'available',
    platform: 'mastodon',
    uri: key,
    url: key,
    handle: acct.includes('@') ? acct : `${acct}@${host}`,
    displayName: str(account?.display_name),
    text: typeof quoted.content === 'string' ? mastodonHtmlToText(quoted.content) : '',
    createdAt,
    media: mastodonMedia(quoted.media_attachments),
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
    quote?: unknown
    account?: { acct?: unknown; display_name?: unknown; avatar?: unknown }
    media_attachments?: unknown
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
  const quote = mastodonQuote(s.quote, uri, host)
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
    media: mastodonMedia(s.media_attachments),
    actions: { liked: false, reposted: false },
    twin: null,
    ...(quote ? { quote } : {}),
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
