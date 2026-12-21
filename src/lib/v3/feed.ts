/**
 * Lecture des feeds (F6) — règles pures : du contrat de `GET /feed` du service
 * (NOTE_feeds_F4_2026-10-06.md) à la réponse de GET /api/contents/feed.
 */
import { FEED_PLATFORMS, type FeedActionState, type FeedPlatform } from '@/lib/types/feedActions'
import { FEED_QUOTE_UNAVAILABLE_REASONS, type FeedQuoteUnavailableReason } from '@/lib/types/feed'
import type {
  FeedCommunityState,
  FeedFallbackReason,
  FeedMedia,
  FeedMeta,
  FeedPost,
  FeedQuote,
  FeedReplyPreview,
  FeedTwin,
  FeedVideoPost,
} from '@/lib/types/feed'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'
import { mediaPlayUrl } from '@/lib/v3/feedVideo'
import type { PublicAccountBadges } from '@/lib/v3/memberBadge'
import { FEED_FILTER_NETWORKS, networksParam, normalizeNetworks, type FeedFilterNetwork, type NetworkSelection } from '@/lib/v3/networkFilter'

/** Fin de liste : pas de pagination, le service plafonne à 200. */
export const FEED_LIMIT = 200

/** Les en-têtes de `GET /feed`, tels que le client les lit (null : absent). */
export interface FeedApiHeaders {
  viewer: string | null
  fallback: string | null
  community: string | null
  computedAt: string | null
  windowPosts: string | null
  source: string | null
  /** `X-Feed-Verified` : `1` quand le service a appliqué le filtre « vérifiés ». */
  verified?: string | null
  /** `X-Feed-Networks` (17/12) : les plateformes que le service a gardées (`bluesky,mastodon`). */
  networks?: string | null
}

/**
 * Le service a-t-il appliqué le filtre de plateformes demandé ? Il doit le redire dans `X-Feed-Networks`,
 * mêmes plateformes ; un service qui ne connaît pas `networks=` l'ignore (ce serait le feed entier sous le
 * filtre).
 */
export function networksApplied(asked: NetworkSelection<FeedFilterNetwork>, header: string | null | undefined): boolean {
  if (asked === null) return true
  if (!header) return false
  return networksParam(normalizeNetworks(header.split(','), FEED_FILTER_NETWORKS)) === networksParam(asked)
}

const NO_ACTION: FeedActionState = { liked: false, reposted: false }

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** Une seule passe : `&amp;lt;` donne `&lt;`, pas `<`. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (match, body: string) => {
    if (body[0] !== '#') return NAMED_ENTITIES[body.toLowerCase()] ?? match
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
  })
}

/**
 * Le `text` d'un post Mastodon est du HTML (`<p>`, `<br>`, `<a>`, `<span>`) : rendu en texte brut.
 * `<br>` et la jonction de deux paragraphes deviennent des retours à la ligne ; un lien garde son
 * adresse entière (Mastodon la coupe à l'affichage avec des `<span>` masqués, que le retrait des
 * balises recolle). Les balises partent AVANT le décodage des entités : un `&lt;b&gt;` écrit par
 * l'auteur reste le texte « <b> ».
 */
export function mastodonHtmlToText(html: string): string {
  const withoutTags = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
  return decodeEntities(withoutTags)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function isPlatform(value: unknown): value is FeedPlatform {
  return typeof value === 'string' && (FEED_PLATFORMS as readonly string[]).includes(value)
}

function httpUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

export function toMedia(value: unknown): FeedMedia[] {
  if (!Array.isArray(value)) return []
  const media: FeedMedia[] = []
  for (const item of value) {
    const url = httpUrl((item as { url?: unknown } | null)?.url)
    if (!url) continue
    const entry: FeedMedia = {
      url,
      alt: nonEmpty((item as { alt?: unknown }).alt),
      type: nonEmpty((item as { type?: unknown }).type),
    }
    // L'adresse à lire d'une vidéo (service, 17/11) : https seulement, jamais pour une image.
    const play = mediaPlayUrl({ type: entry.type, play: (item as { play?: unknown }).play })
    if (play) entry.play = play
    media.push(entry)
  }
  return media
}

function toTwin(value: unknown): Omit<FeedTwin, 'actions'> | null {
  const twin = value as { platform?: unknown; uri?: unknown; url?: unknown } | null
  if (!twin || !isPlatform(twin.platform)) return null
  const uri = nonEmpty(twin.uri)
  const url = httpUrl(twin.url)
  return uri && url ? { platform: twin.platform, uri, url } : null
}

/**
 * Le post cité (service, migration 026), ou null : écarté s'il est mal formé, le post reste.
 * Disponible → texte nettoyé comme celui du post (Mastodon), nom et pseudo ; non disponible →
 * l'adresse seule, sans rien de l'auteur d'origine même si le service en envoyait.
 */
export function toFeedQuote(value: unknown, platform: FeedPlatform): FeedQuote | null {
  const quote = value as Record<string, unknown> | null
  if (!quote || typeof quote !== 'object') return null
  const quotePlatform = isPlatform(quote.platform) ? quote.platform : platform
  const uri = nonEmpty(quote.uri)
  if (!uri) return null
  const url = httpUrl(quote.url)
  if (quote.status === 'unavailable') {
    const reason = (FEED_QUOTE_UNAVAILABLE_REASONS as readonly unknown[]).includes(quote.reason)
      ? (quote.reason as FeedQuoteUnavailableReason)
      : null
    return { status: 'unavailable', platform: quotePlatform, uri, url, ...(reason ? { reason } : {}) }
  }
  if (quote.status !== 'available') return null
  const createdAt = nonEmpty(quote.created_at)
  const handle = nonEmpty(quote.handle)
  if (!url || !handle || !createdAt || Number.isNaN(Date.parse(createdAt))) return null
  const text = typeof quote.text === 'string' ? quote.text : ''
  return {
    status: 'available',
    platform: quotePlatform,
    uri,
    url,
    handle,
    displayName: nonEmpty(quote.display_name),
    text: quotePlatform === 'mastodon' ? mastodonHtmlToText(text) : text,
    createdAt,
    media: toMedia(quote.media),
  }
}

/** Les adresses d'une vidéo que l'app accepte d'ouvrir : YouTube seulement (le service les construit). */
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'])

function youtubeUrl(value: unknown): string | null {
  const url = httpUrl(value)
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase()) ? parsed.href : null
  } catch {
    return null
  }
}

/**
 * Une vidéo YouTube d'une personne morale (Y3) : le titre tel quel (pas de HTML), jamais de
 * jumeau ni d'avatar, compteurs à 0 (le service n'en a pas). Écartée sans adresse YouTube en
 * https : le tap n'aurait rien à ouvrir.
 */
function toFeedVideo(post: Record<string, unknown>, createdAt: string): FeedVideoPost | null {
  const url = youtubeUrl(post.url) ?? youtubeUrl(post.uri)
  const uri = nonEmpty(post.uri)
  if (!url || !uri) return null
  const author = videoMemberAuthor(post.author_platform, post.author_id)
  return {
    platform: 'youtube',
    uri,
    url,
    handle: typeof post.handle === 'string' ? post.handle : '',
    displayName: nonEmpty(post.display_name),
    avatarUrl: author ? httpUrl(post.avatar_url) : null,
    author,
    text: typeof post.text === 'string' ? post.text : '',
    createdAt,
    likes: 0,
    reposts: 0,
    replies: 0,
    media: toMedia(post.media),
    actions: { ...NO_ACTION },
    twin: null,
    authorKey: null,
    views: typeof post.views === 'number' && Number.isFinite(post.views) && post.views >= 0 ? Math.floor(post.views) : null,
    channelHandle: channelHandle(post.channel_handle),
  }
}

const VIDEO_AUTHOR_DID = /^did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.%-]{1,253})$/
const VIDEO_AUTHOR_MASTODON = /^[A-Za-z0-9._-]{1,253}@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/

/**
 * Le compte auteur d'une vidéo de MEMBRE (service, 022) : `author_platform` + `author_id` (le DID
 * Bluesky, `nom@instance` Mastodon). Hors forme ou absent : null, la vidéo se lit comme celle
 * d'une personne morale — sans carte d'auteur.
 */
function videoMemberAuthor(platform: unknown, id: unknown): FeedVideoPost['author'] {
  if (!isPlatform(platform) || typeof id !== 'string') return null
  const value = id.trim()
  const ok = platform === 'bluesky' ? VIDEO_AUTHOR_DID.test(value) : VIDEO_AUTHOR_MASTODON.test(value)
  return ok ? { platform, id: value } : null
}

/** Un pseudo de chaîne YouTube tel que le service le relève : 3 à 30 caractères, sans espace ni `/ @ ? # & %`. */
function channelHandle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const handle = value.trim().replace(/^@/, '')
  return [...handle].length >= 3 && [...handle].length <= 30 && !/[\s/@?#&%]/.test(handle) ? handle : null
}

/** Le pseudo X d'une vidéo, comme le lit `pgVideoAuthorRepository` : minuscules, bords et `@` retirés. */
export function videoAuthorUsername(handle: string): string | null {
  const username = handle.trim().replace(/^@/, '').toLowerCase()
  return /^[a-z0-9_]{1,50}$/.test(username) ? username : null
}

/** La clé de la carte d'une personne morale : son identité si elle en a une, sinon son id X. */
export function videoAuthorKey(row: { twitter_id: string; identity_id: string | null }): string | null {
  const key = row.identity_id ? `i:${row.identity_id}` : `x:${row.twitter_id}`
  return SEARCH_PERSON_KEY_PATTERN.test(key) ? key : null
}

/**
 * Pose `authorKey` sur les vidéos dont la personne morale est retrouvée ; les posts ne changent
 * pas, ni les vidéos d'un membre (leur carte passe par le compte auteur, `author`).
 */
export function withVideoAuthorKeys(posts: FeedPost[], keys: ReadonlyMap<string, string>): FeedPost[] {
  return posts.map(post => {
    if (post.platform !== 'youtube' || post.author) return post
    const username = videoAuthorUsername(post.handle)
    return { ...post, authorKey: (username && keys.get(username)) ?? null }
  })
}

const PUBLIC_ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * L'id de la personne morale d'un post du service (migration 029, `public_account_id` : celui de
 * `consent.public_accounts`), ou null : post d'un membre, vidéo, valeur hors forme. Jamais envoyé
 * à l'écran : la route en tire la clé de la carte (`withPublicAccountAuthorKeys`).
 */
export function publicAccountIdOf(raw: unknown): string | null {
  const post = raw as Record<string, unknown> | null
  if (!post || typeof post !== 'object' || post.platform === 'youtube') return null
  const id = typeof post.public_account_id === 'string' ? post.public_account_id.trim().toLowerCase() : ''
  return PUBLIC_ACCOUNT_ID.test(id) ? id : null
}

/**
 * Pose `authorKey` sur les posts Bluesky et Mastodon d'une personne morale retrouvée (13/11) ; les
 * posts des membres et les vidéos ne changent pas. `idsByUri` : uri du post → id de la personne
 * morale ; `keys` : id → clé de la carte.
 */
export function withPublicAccountAuthorKeys(
  posts: FeedPost[],
  idsByUri: ReadonlyMap<string, string>,
  keys: ReadonlyMap<string, string>,
): FeedPost[] {
  if (idsByUri.size === 0) return posts
  return posts.map(post => {
    if (post.platform === 'youtube') return post
    const id = idsByUri.get(post.uri)
    const key = id ? keys.get(id) : undefined
    return key ? { ...post, authorKey: key } : post
  })
}

/** Les pseudos X des personnes morales derrière les vidéos (celles d'un membre ont un `author`). */
export function videoAuthorUsernames(posts: readonly FeedPost[]): string[] {
  return [
    ...new Set(
      posts
        .flatMap(post => (post.platform === 'youtube' && !post.author ? [videoAuthorUsername(post.handle)] : []))
        .filter((u): u is string => u !== null),
    ),
  ]
}

/**
 * Le badge « Certifié » / « Vérifié » d'une personne morale (08/12) sur ses posts Bluesky et Mastodon
 * (par son id, `idsByUri`) et sur ses vidéos (par son pseudo X). Le badge d'un auteur membre se pose
 * ensuite (`withPostIdentities`), réuni à celui-ci.
 */
/**
 * Le feed « Vérifiés » vu par une lectrice qui a changé le défaut des certificateurs (21/12) : sans les
 * posts dont l'auteur n'a plus de badge chez elle (le service classe pour tout le monde ; l'app lit 200
 * posts d'un coup, la liste peut sortir plus courte). Avec le défaut, rien n'est retiré : le classement
 * des « reconnus » est déjà le sien.
 */
export function withoutUnbadgedAuthors<T extends FeedPost>(posts: readonly T[], filtered: boolean): T[] {
  return filtered ? posts.filter(post => Boolean(post.badge)) : [...posts]
}

export function withPublicAccountBadges<T extends FeedPost>(
  posts: readonly T[],
  idsByUri: ReadonlyMap<string, string>,
  badges: PublicAccountBadges,
): T[] {
  if (badges.byId.size === 0 && badges.byUsername.size === 0) return [...posts]
  return posts.map(post => {
    let badge = null
    if (post.platform === 'youtube') {
      const username = post.author ? null : videoAuthorUsername(post.handle)
      badge = username ? badges.byUsername.get(username) ?? null : null
    } else {
      const id = idsByUri.get(post.uri)
      badge = id ? badges.byId.get(id) ?? null : null
    }
    return badge ? { ...post, badge } : post
  })
}

/**
 * Un post du service → un post de la route, sans l'état des actions (posé ensuite). Null si le
 * post n'est pas affichable : réseau inconnu, pas d'`uri`, pas de date. `score` n'est pas repris
 * (c'est l'horodatage du post). `youtube` : une vidéo (`toFeedVideo`).
 */
export function toFeedPost(raw: unknown): FeedPost | null {
  const post = raw as Record<string, unknown> | null
  if (!post || typeof post !== 'object') return null

  const uri = nonEmpty(post.uri)
  const createdAt = nonEmpty(post.created_at)
  if (!uri || !createdAt || Number.isNaN(Date.parse(createdAt))) return null

  if (post.platform === 'youtube') return toFeedVideo(post, createdAt)
  if (!isPlatform(post.platform)) return null

  const text = typeof post.text === 'string' ? post.text : ''
  const twin = toTwin(post.twin)
  const quote = toFeedQuote(post.quote, post.platform)
  const replyPreview = toReplyPreview(post.reply_preview)

  return {
    platform: post.platform,
    uri,
    url: httpUrl(post.url) ?? '',
    handle: typeof post.handle === 'string' ? post.handle : '',
    displayName: nonEmpty(post.display_name),
    avatarUrl: httpUrl(post.avatar_url),
    text: post.platform === 'mastodon' ? mastodonHtmlToText(text) : text,
    createdAt,
    likes: count(post.likes),
    reposts: count(post.reposts),
    replies: count(post.replies),
    media: toMedia(post.media),
    actions: { ...NO_ACTION },
    twin: twin ? { ...twin, actions: { ...NO_ACTION } } : null,
    ...(quote ? { quote } : {}),
    ...(replyPreview ? { replyPreview } : {}),
    // Une personne morale (08/12) : l'étiquette « Organisation ».
    ...(publicAccountIdOf(post) ? { organisation: true } : {}),
  }
}

/**
 * L'auteur du post est une personne morale (08/12, l'étiquette « Organisation ») : une vidéo sans compte
 * auteur membre (`author` null : la chaîne d'une personne morale), ou un post Bluesky / Mastodon que le
 * service rend avec son `public_account_id`.
 */
export function feedPostIsOrganisation(post: FeedPost): boolean {
  return post.platform === 'youtube' ? post.author === null : post.organisation === true
}

/** L'avant-goût des réponses (`reply_preview` du service), ou null s'il est mal formé. */
export function toReplyPreview(value: unknown): FeedReplyPreview | null {
  const raw = value as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || !isPlatform(raw.platform)) return null
  const handle = nonEmpty(raw.handle)
  if (!handle) return null
  const text = typeof raw.text === 'string' ? raw.text : ''
  const clean = (raw.platform === 'mastodon' ? mastodonHtmlToText(text) : text).replace(/\s+/g, ' ').trim()
  if (!clean) return null
  const avatar = httpUrl(raw.avatar_url)
  return {
    platform: raw.platform,
    handle,
    displayName: nonEmpty(raw.display_name),
    avatarUrl: avatar && avatar.startsWith('https://') ? avatar : null,
    text: clean.slice(0, 280),
    member: raw.member === true,
    followed: raw.followed === true,
  }
}

/** Les `uri` dont il faut l'état : ceux des posts ET de leurs jumeaux. Jamais ceux d'une vidéo. */
export function feedActionUris(posts: readonly FeedPost[]): string[] {
  const uris = new Set<string>()
  for (const post of posts) {
    if (post.platform === 'youtube') continue
    uris.add(post.uri)
    if (post.twin) uris.add(post.twin.uri)
  }
  return [...uris]
}

/** Pose l'état des actions (un `uri` absent = rien de fait depuis l'app). Une vidéo reste sans état. */
export function withActionStates(posts: FeedPost[], states: Record<string, FeedActionState>): FeedPost[] {
  const stateOf = (uri: string): FeedActionState => {
    const state = states[uri]
    return state ? { liked: state.liked === true, reposted: state.reposted === true } : { ...NO_ACTION }
  }
  return posts.map(post =>
    post.platform === 'youtube'
      ? { ...post, actions: { ...NO_ACTION } }
      : {
          ...post,
          actions: stateOf(post.uri),
          twin: post.twin ? { ...post.twin, actions: stateOf(post.twin.uri) } : null,
        },
  )
}

const VIEWER_REASONS: readonly FeedFallbackReason[] = ['no_posts', 'no_consent', 'empty']
const COMMUNITY_STATES: readonly FeedCommunityState[] = ['ranked', 'members', 'empty']

function isoOrNull(value: string | null): string | null {
  return value && !Number.isNaN(Date.parse(value)) ? value : null
}

function intOrNull(value: string | null): number | null {
  return value && /^[0-9]{1,9}$/.test(value) ? Number(value) : null
}

/** Ce que la route a demandé au service, pour lire ses en-têtes. */
export type FeedRequestKind =
  | { mode: 'personal' }
  | { mode: 'global' }
  | { mode: 'community'; community: number }
  /** Mode Communauté sans id, et la personne n'a pas de communauté : le Global est demandé. */
  | { mode: 'community'; community: null }

export function buildFeedMeta(request: FeedRequestKind, headers: FeedApiHeaders, postCount: number): FeedMeta {
  const common = {
    computedAt: isoOrNull(headers.computedAt),
    windowPosts: intOrNull(headers.windowPosts),
    snapshot: headers.source === 'snapshot',
    // Le feed « vérifiés » (08/12) : seulement quand le service dit l'avoir filtré.
    ...(headers.verified === '1' || headers.verified === 'all' ? { verified: true } : {}),
    // Filtrer par plateforme (17/12) : les plateformes que le service dit avoir gardées.
    ...networksMeta(headers.networks),
  }

  if (request.mode === 'personal') {
    if (headers.fallback === 'global') {
      const reason = VIEWER_REASONS.find(value => value === headers.viewer) ?? 'empty'
      return { served: 'global', fallbackReason: reason, community: null, ...common }
    }
    return { served: 'personal', fallbackReason: null, community: null, ...common }
  }

  if (request.mode === 'global') {
    return { served: 'global', fallbackReason: null, community: null, ...common }
  }

  if (request.community === null) {
    return { served: 'global', fallbackReason: 'no_community', community: null, ...common }
  }

  // En-tête absent ou inconnu : on ne prétend pas à un classement dédié sur une liste vide.
  const state =
    COMMUNITY_STATES.find(value => value === headers.community) ?? (postCount > 0 ? 'ranked' : 'empty')
  return { served: 'community', fallbackReason: null, community: { id: request.community, state }, ...common }
}

function networksMeta(header: string | null | undefined): { networks?: FeedFilterNetwork[] } {
  const networks = header ? normalizeNetworks(header.split(','), FEED_FILTER_NETWORKS) : null
  return networks ? { networks: [...networks] } : {}
}

/**
 * Ce que la route envoie au service pour un mode donné. `viewer` ne vient QUE de la session.
 *
 * `verified` (le feed « vérifiés », 08/12) : le service ne garde que les auteurs Certifiés ou
 * Vérifiés. « Mes abonnements » filtré ne retombe JAMAIS sur le Global : sans post d'un compte
 * vérifié parmi mes abonnements, la liste est vide et l'écran le dit (pas de `fallback`).
 */
export function feedApiParams(
  request: FeedRequestKind,
  userId: string,
  verified = false,
  networks: NetworkSelection<FeedFilterNetwork> = null,
  verifiedTier: 'trusted' | 'all' = 'trusted',
): { limit: number; viewer?: string; community?: number; fallback?: boolean; verified?: boolean; verifiedTier?: 'all'; networks?: FeedFilterNetwork[] } {
  // Les plateformes (17/12) : filtrées par le service, comme « Vérifiés » ; « Mes abonnements » filtré ne
  // retombe pas non plus sur le Global (des posts d'autres plateformes ne le remplaceraient pas).
  const filtered = verified || networks !== null
  // Les certificateurs (21/12) : « tous » pour une lectrice qui a coché un émetteur non reconnu.
  const filter = {
    ...(verified ? { verified: true } : {}),
    ...(verified && verifiedTier === 'all' ? { verifiedTier: 'all' as const } : {}),
    ...(networks ? { networks: [...networks] } : {}),
  }
  if (request.mode === 'personal') return { limit: FEED_LIMIT, viewer: userId, ...(filtered ? filter : { fallback: true }) }
  if (request.mode === 'community' && request.community !== null) {
    return { limit: FEED_LIMIT, community: request.community, ...filter }
  }
  return { limit: FEED_LIMIT, ...filter }
}
