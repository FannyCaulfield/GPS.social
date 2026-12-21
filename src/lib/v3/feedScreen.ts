/**
 * Écran Feeds (/app/feed, F7) — règles pures, sans rendu : pastilles, état à afficher depuis
 * `meta` et l'erreur, bandeaux, âge d'un post, pastille « Maintenant », nouveaux posts, liens du
 * texte, choix du post ou de son jumeau pour agir, compteur optimiste, sheet d'une action qui
 * n'aboutit pas. Contrats : NOTE_feeds_F6_2026-10-06.md (lecture), NOTE_feeds_F10_2026-10-06.md
 * (actions) ; décisions : CLAUDE.md racine, « Front v3 — Feeds ».
 */
import { getErrorRecovery, isApiErrorCode, type ErrorCode } from '@/lib/client-errors'
import type { FeedCommunitiesResponse, FeedFallbackReason, FeedNetworkPost, FeedPost, FeedResponse, FeedVideoPost } from '@/lib/types/feed'
import type { FeedAction, FeedPlatform } from '@/lib/types/feedActions'
import type { SearchAccount } from '@/lib/types/search'
import { networksParam, type FeedFilterNetwork, type NetworkSelection } from './networkFilter'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** Rythme du classement côté service (300 s) : inutile d'interroger la route plus souvent. */
export const FEED_POLL_INTERVAL_MS = 5 * MINUTE_MS
/** Classement vieux de plus de 30 min → bandeau « pas à jour » (Global, communautés). */
export const FEED_STALE_AFTER_MS = 30 * MINUTE_MS
/**
 * « Mes abonnements » : `computedAt` y est l'heure de la requête, on ne peut juger que sur les
 * posts. Seuil large (06/10 : 12 h) — un Personnel peu fourni n'a pas de post toutes les
 * 30 min, et rien n'est en panne quand les suivis ne publient pas la nuit.
 */
export const FEED_PERSONAL_STALE_AFTER_MS = 12 * HOUR_MS

/* ── Pastilles ───────────────────────────────────────────────────────────── */

export type FeedPill = { kind: 'personal' } | { kind: 'global' } | { kind: 'community'; id: number }
export type FeedPillItem = { pill: FeedPill; key: string; mine: boolean }

export const PERSONAL_PILL: FeedPill = { kind: 'personal' }
export const GLOBAL_PILL: FeedPill = { kind: 'global' }

export function pillKey(pill: FeedPill): string {
  return pill.kind === 'community' ? `community:${pill.id}` : pill.kind
}

export function samePill(a: FeedPill, b: FeedPill): boolean {
  return pillKey(a) === pillKey(b)
}

/**
 * La clé d'une liste : la pastille, et l'interrupteur « Vérifiés » (08/12). La liste filtrée d'une
 * pastille est une autre liste que la sienne : `useFeed`, la mémoire des 15 min (F12), Umami.
 */
export function feedListKey(pill: FeedPill, verified: boolean, networks: NetworkSelection<FeedFilterNetwork> = null): string {
  // Les plateformes (17/12) : la pastille filtrée par plateforme est, elle aussi, une autre liste.
  const filtered = networks ? `${pillKey(pill)}:net=${networks.join(',')}` : pillKey(pill)
  return verified ? `${filtered}:verified` : filtered
}

/**
 * « Mes abonnements » · Global · ma communauté d'abord (punaise), puis les autres — l'ordre est
 * celui de GET /api/contents/communities. Liste des communautés inconnue (pas encore lue, route en
 * échec) : les deux premières pastilles seulement.
 */
export function feedPills(communities: FeedCommunitiesResponse | null): FeedPillItem[] {
  const fixed: FeedPillItem[] = [PERSONAL_PILL, GLOBAL_PILL].map((pill) => ({ pill, key: pillKey(pill), mine: false }))
  const seen = new Set<number>()
  const rest: FeedPillItem[] = []
  for (const community of communities?.communities ?? []) {
    if (!Number.isInteger(community.id) || community.id < 0 || seen.has(community.id)) continue
    seen.add(community.id)
    const pill: FeedPill = { kind: 'community', id: community.id }
    rest.push({ pill, key: pillKey(pill), mine: community.mine === true })
  }
  return [...fixed, ...rest]
}

/**
 * L'appel de GET /api/contents/feed pour une pastille. L'id est toujours envoyé en mode Communauté.
 * `verified` : l'interrupteur « Vérifiés » (08/12), la pastille aux seuls comptes Certifiés ou Vérifiés.
 */
export function feedRequestUrl(
  pill: FeedPill,
  options: { positions?: boolean; verified?: boolean; networks?: NetworkSelection<FeedFilterNetwork> } = {},
): string {
  const params: string[] = []
  if (pill.kind === 'global') params.push('mode=global')
  if (pill.kind === 'community') params.push('mode=community', `community=${pill.id}`)
  // Desktop (DK4) : le panneau de l'accueil demande aussi la place des auteurs sur la carte.
  if (options.positions) params.push('positions=1')
  if (options.verified) params.push('verified=1')
  // Filtrer par plateforme (17/12) : les plateformes cochées, filtrées par le service.
  const networks = networksParam(options.networks ?? null)
  if (networks) params.push(`networks=${networks}`)
  return params.length ? `/api/contents/feed?${params.join('&')}` : '/api/contents/feed'
}

/**
 * Pied « Vous êtes à jour » : UN lien (06/10, variante C) — « Continuer avec le fil
 * Global », ou « Mes abonnements » quand c'est le Global qui est ouvert. La maquette en dessine
 * deux (« Voir le fil Global • Sport »).
 */
export function nextFeed(current: FeedPill): FeedPill {
  return current.kind === 'global' ? PERSONAL_PILL : GLOBAL_PILL
}

/* ── Ce que l'écran affiche ──────────────────────────────────────────────── */

export type FeedBody =
  | { kind: 'loading' }
  /** Rien à afficher et la route a échoué : EndFeed erreur, avec le code. */
  | { kind: 'error'; code: ErrorCode }
  /** Communauté sans post récent (ou liste vide) : EndFeed No-Post, on reste sur la pastille. */
  | { kind: 'noPost'; community: boolean }
  /**
   * L'interrupteur « Vérifiés » allumé, et aucun post récent d'un compte vérifié sur cette pastille
   * (08/12) : un texte à lui, et « Voir tous les posts » qui l'éteint — jamais le Global à la place.
   */
  | { kind: 'noVerified' }
  /**
   * Des plateformes décochées (17/12), et aucun post récent sur les autres ici (`verified` : aussi
   * « Vérifiés » allumé) : un texte à lui, et « Voir tous les posts » qui remet tout.
   */
  | { kind: 'noNetworks'; verified: boolean }
  | { kind: 'list' }

/**
 * `response` : la dernière liste connue pour la pastille ouverte (gardée quand une relecture
 * échoue) ; `code` : l'échec de la dernière lecture. Une liste connue l'emporte sur l'erreur :
 * on la garde, avec le bandeau « pas à jour ».
 */
export function feedBody(state: { loading: boolean; response: FeedResponse | null; code: ErrorCode | null }): FeedBody {
  const { response } = state
  if (response && response.posts.length > 0) return { kind: 'list' }
  if (state.loading) return { kind: 'loading' }
  if (state.code) return { kind: 'error', code: state.code }
  if (response?.meta.networks) return { kind: 'noNetworks', verified: response.meta.verified === true }
  if (response?.meta.verified) return { kind: 'noVerified' }
  if (response) return { kind: 'noPost', community: response.meta.served === 'community' }
  return { kind: 'loading' }
}

/** « Réessayer » sur l'erreur plein écran : la famille `retry` seulement (pas ERR_SRV_INTERNAL… qui renvoie au support). */
export function feedErrorCanRetry(code: ErrorCode): boolean {
  return code !== 'ERR_SRV_INTERNAL' && getErrorRecovery(code) === 'retry'
}

export type FeedFallbackNotice = Exclude<FeedFallbackReason, 'no_community'>

/**
 * « Mes abonnements » vide : le Global est servi à la place, le bandeau dit pourquoi. Null hors
 * de ce cas (`no_community` est un filet de la route, sans bandeau : la pastille punaisée
 * n'existe pas quand la personne n'a pas de communauté).
 */
export function fallbackNotice(response: FeedResponse | null): FeedFallbackNotice | null {
  if (!response || response.mode !== 'personal' || response.meta.served !== 'global') return null
  const reason = response.meta.fallbackReason
  return reason === 'no_posts' || reason === 'no_consent' || reason === 'empty' ? reason : null
}

function timeOf(iso: string | null | undefined): number | null {
  if (!iso) return null
  const time = Date.parse(iso)
  return Number.isFinite(time) ? time : null
}

/** Le post le plus récent d'une liste (elle est servie du plus récent au plus ancien, sans garantie). */
export function newestPostTime(posts: readonly FeedPost[]): number | null {
  let newest: number | null = null
  for (const post of posts) {
    const time = timeOf(post.createdAt)
    if (time !== null && (newest === null || time > newest)) newest = time
  }
  return newest
}

export type FeedStaleness = {
  stale: boolean
  /** De quand date ce qui est affiché (« Fil mis à jour il y a 2 h ») ; null si inconnu. */
  since: number | null
}

/**
 * Bandeau « pas à jour » (ToastFeed LastUpdate) :
 * - réponse de secours du service (`snapshot`), ou relecture en échec avec une liste gardée ;
 * - Global et communautés : classement (`computedAt`) vieux de plus de 30 min ;
 * - « Mes abonnements » servi : post le plus récent vieux de plus de 12 h.
 * Une liste vide n'a pas de bandeau (c'est EndFeed qui parle).
 */
export function feedStaleness(response: FeedResponse | null, now: number, refreshFailed = false): FeedStaleness {
  if (!response || response.posts.length === 0) return { stale: false, since: null }
  const computedAt = timeOf(response.meta.computedAt)

  if (response.meta.served === 'personal') {
    const newest = newestPostTime(response.posts)
    if (newest !== null && now - newest > FEED_PERSONAL_STALE_AFTER_MS) return { stale: true, since: newest }
    return { stale: response.meta.snapshot || refreshFailed, since: computedAt }
  }

  const old = computedAt !== null && now - computedAt > FEED_STALE_AFTER_MS
  return { stale: old || response.meta.snapshot || refreshFailed, since: computedAt }
}

/**
 * Après un suivi (05/11) : les posts de la relecture qui ne sont pas à l'écran, QUELLE QUE
 * SOIT LEUR DATE — ceux de la personne qu'on vient de suivre sont souvent plus anciens que le premier
 * post affiché, et `countNewPosts` ne les voyait pas. Un post compte s'il n'est ni à l'écran ni le
 * jumeau d'un post à l'écran (un changement de jumeau ne fait pas un faux nouveau). Rien d'affiché : 0.
 */
export function countAddedPosts(shown: readonly FeedPost[], fresh: readonly FeedPost[]): number {
  if (shown.length === 0) return 0
  const known = new Set<string>()
  for (const post of shown) {
    known.add(post.uri)
    if (post.twin) known.add(post.twin.uri)
  }
  return fresh.filter((post) => !known.has(post.uri) && !(post.twin && known.has(post.twin.uri))).length
}

/**
 * Nouveaux posts d'une relecture : ceux qui sont plus récents que le post le plus récent affiché.
 * Par DATE, pas par `uri` (décidé le 06/10) : un changement de jumeau ne fait pas un faux nouveau.
 * Rien d'affiché : 0 (la liste est remplacée sans bandeau).
 */
export function countNewPosts(shown: readonly FeedPost[], fresh: readonly FeedPost[]): number {
  const newest = newestPostTime(shown)
  if (newest === null) return 0
  return fresh.filter((post) => {
    const time = timeOf(post.createdAt)
    return time !== null && time > newest
  }).length
}

/* ── Âges ────────────────────────────────────────────────────────────────── */

export type PostAge =
  | { kind: 'now' }
  | { kind: 'minutes'; count: number }
  | { kind: 'hours'; count: number }
  | { kind: 'yesterday' }
  | { kind: 'days'; count: number }
  | { kind: 'date'; time: number }

/**
 * Âge d'un post, comme la maquette : « 6h », « Hier », « Il y a 2 jours », « Le 27/06 » — plus
 * « À l'instant » et « 12 min », non dessinés. Sur des durées, pas sur le calendrier : pas de
 * dépendance au fuseau. Date illisible ou dans le futur (horloges décalées) : « À l'instant ».
 */
export function postAge(createdAt: string, now: number): PostAge {
  const time = timeOf(createdAt)
  if (time === null) return { kind: 'now' }
  const elapsed = now - time
  if (elapsed < MINUTE_MS) return { kind: 'now' }
  if (elapsed < HOUR_MS) return { kind: 'minutes', count: Math.floor(elapsed / MINUTE_MS) }
  if (elapsed < DAY_MS) return { kind: 'hours', count: Math.floor(elapsed / HOUR_MS) }
  if (elapsed < 2 * DAY_MS) return { kind: 'yesterday' }
  if (elapsed < 7 * DAY_MS) return { kind: 'days', count: Math.floor(elapsed / DAY_MS) }
  return { kind: 'date', time }
}

export type TimelineMarker = { kind: 'now' } | { kind: 'hours'; count: number } | { kind: 'yesterday' } | { kind: 'days'; count: number }

/**
 * Pastille « Maintenant » : l'âge des posts visibles à l'écran (celui du haut), qui suit le scroll
 * de « Maintenant » jusqu'à 48 h. Aucun post visible (chargement, liste vide) : « Maintenant ».
 */
export function timelineMarker(topPostCreatedAt: string | null, now: number): TimelineMarker {
  const time = timeOf(topPostCreatedAt)
  if (time === null) return { kind: 'now' }
  const elapsed = now - time
  if (elapsed < HOUR_MS) return { kind: 'now' }
  if (elapsed < DAY_MS) return { kind: 'hours', count: Math.floor(elapsed / HOUR_MS) }
  if (elapsed < 2 * DAY_MS) return { kind: 'yesterday' }
  return { kind: 'days', count: Math.floor(elapsed / DAY_MS) }
}

/**
 * La capsule de temps se montre dès que la liste défile — « Maintenant » dès le premier geste
 * (20/10, sur la beta : n'apparaître qu'au changement de tranche, c'était trop tard) — et
 * part 3 s après le dernier mouvement (16/10). Pas au tic de l'horloge, pas au chargement
 * (rien ne défile), pas sur un retour en haut (pastille, « Revenir en haut », « N nouveaux
 * posts » : la position arrive à 0). Positions de la zone qui défile ; une position négative (rebond
 * de Safari iOS en haut) compte pour 0.
 */
export const TIMELINE_CAPSULE_MS = 3_000

export function timelineCapsuleShows(previousTop: number, top: number): boolean {
  const position = Math.max(top, 0)
  return position > 0 && position !== Math.max(previousTop, 0)
}

/* ── Texte d'un post ─────────────────────────────────────────────────────── */

/** Une adresse http(s) et rien d'autre (`javascript:`, `data:`… refusés) ; null sinon. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

const LINK_LABEL_MAX = 32

/** « https://www.mediapart.fr/journal/france/061026/un-titre-tres-long » → « mediapart.fr/journal/france/0610… ». */
export function shortLinkLabel(href: string): string {
  const bare = href.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '')
  return bare.length > LINK_LABEL_MAX ? `${bare.slice(0, LINK_LABEL_MAX - 1)}…` : bare
}

export type TextSegment = { type: 'text'; value: string } | { type: 'link'; href: string; label: string }

const URL_PATTERN = /https?:\/\/[^\s<>"'«»]+/gi
/** Ponctuation de fin de phrase collée à une adresse : hors du lien. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/

/**
 * Le texte (toujours brut : la route nettoie le HTML) découpé en texte et en liens. Seul un lien
 * http(s) COMPLET est cliquable, affiché raccourci. Un lien déjà tronqué par Bluesky (« … » ou
 * « ... » en fin d'adresse) reste du texte : son adresse est fausse. Mentions et mots-dièse :
 * texte simple (rien dans l'app pour afficher un profil ou une recherche).
 */
export function textSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let cursor = 0
  const push = (value: string) => {
    if (!value) return
    const last = segments[segments.length - 1]
    if (last?.type === 'text') last.value += value
    else segments.push({ type: 'text', value })
  }

  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    let raw = match[0]
    push(text.slice(cursor, start))
    cursor = start + raw.length

    if (/(…|\.\.\.)$/.test(raw)) {
      push(raw)
      continue
    }
    const trailing = raw.match(TRAILING_PUNCTUATION)?.[0] ?? ''
    if (trailing) raw = raw.slice(0, -trailing.length)
    const href = safeHttpUrl(raw)
    if (href) segments.push({ type: 'link', href, label: shortLinkLabel(raw) })
    else push(raw)
    push(trailing)
  }
  push(text.slice(cursor))
  return segments
}

/** Nom affiché d'un auteur : le nom rogné de ses espaces, sinon son pseudo. */
export function authorName(post: Pick<FeedPost, 'displayName' | 'handle'>): string {
  return post.displayName?.trim() || authorHandle(post)
}

export function authorHandle(post: Pick<FeedPost, 'handle'>): string {
  const handle = post.handle.trim().replace(/^@/, '')
  return handle ? `@${handle}` : ''
}

/**
 * Le nom d'une personne morale sous sa vidéo YouTube (Y3) : son nom, sinon son pseudo X SANS
 * « @ » (c'est un compte X, pas une chaîne YouTube : il n'est jamais montré comme un pseudo). Vide
 * si le service n'a ni l'un ni l'autre.
 */
export function videoAuthorName(post: Pick<FeedVideoPost, 'displayName' | 'handle' | 'author' | 'channelHandle'>): string {
  const name = post.displayName?.trim()
  if (name) return name
  const handle = post.handle.trim().replace(/^@/, '')
  if (!post.author) return handle
  // Vidéo d'un membre sans nom connu (28/10) : son pseudo Bluesky ou Mastodon avec « @ », jamais un
  // DID ; sinon le pseudo de sa chaîne ; sinon vide (la carte écrit « YouTube »).
  if (handle && !handle.startsWith('did:')) return `@${handle}`
  return post.channelHandle ? `@${post.channelHandle}` : ''
}

/**
 * La ligne que la carte de la recherche attend pour la personne morale d'une vidéo (27/10) :
 * elle s'ouvre aussitôt sur ce que la vidéo dit, puis lit GET /api/search/profile. null : personne
 * morale pas retrouvée par la route (`authorKey` null), pas de carte.
 */
export function videoAuthorAccount(post: Pick<FeedVideoPost, 'authorKey' | 'handle' | 'displayName' | 'badge'>): SearchAccount | null {
  const key = post.authorKey
  if (!key) return null
  const handle = post.handle.trim().replace(/^@/, '')
  return {
    id: key,
    identityId: key.startsWith('i:') ? key.slice(2) : null,
    handle: handle || null,
    handleNetwork: 'twitter',
    name: post.displayName?.trim() || null,
    avatarUrl: null,
    community: null,
    relation: null,
    level: 'legal',
    networks: ['twitter', 'youtube'],
    // Le badge du post (08/12), le temps que la carte soit lue.
    ...(post.badge ? { badge: post.badge } : {}),
  }
}

/**
 * La ligne que la carte de la recherche attend pour la personne morale d'un post Bluesky ou
 * Mastodon (13/11) : elle s'ouvre aussitôt sur ce que le post dit (nom, pseudo et photo de ce
 * compte), puis lit GET /api/search/profile. null : post d'un membre (pas d'`authorKey`).
 */
export function publicAccountPostAccount(
  post: Pick<FeedNetworkPost, 'authorKey' | 'platform' | 'handle' | 'displayName' | 'avatarUrl' | 'badge'>,
): SearchAccount | null {
  const key = post.authorKey
  if (!key) return null
  const handle = post.handle.trim().replace(/^@/, '')
  return {
    id: key,
    identityId: key.startsWith('i:') ? key.slice(2) : null,
    handle: handle && !handle.startsWith('did:') ? handle : null,
    handleNetwork: post.platform,
    name: post.displayName?.trim() || null,
    avatarUrl: post.avatarUrl,
    community: null,
    relation: null,
    level: 'legal',
    networks: [post.platform],
    ...(post.badge ? { badge: post.badge } : {}),
  }
}

/** La vignette d'une vidéo : son premier média en http(s), ou rien (la carte reste sans trou). */
export function videoThumbnail(post: Pick<FeedPost, 'media'>): FeedPost['media'][number] | null {
  return post.media.find((media) => safeHttpUrl(media.url) !== null) ?? null
}

/**
 * Le post que la carte d'auteur (`useFeedAuthor`, POST /api/contents/author) attend pour l'auteur
 * d'une vidéo de MEMBRE (022, 28/10) : son compte Bluesky ou Mastodon. La route retrouve la
 * personne par l'`uri` (le DID d'un `at://`) ou le pseudo `nom@instance` : l'`uri` est construite
 * sur le compte auteur (`at://<DID>/app.bsky.feed.post/<id de la vidéo>`, `https://<instance>/@<nom>`)
 * — elle ne sert qu'à le retrouver, jamais affichée ni ouverte. null pour une personne morale ou
 * un identifiant inutilisable : pas de carte.
 */
export function memberVideoAuthorPost(post: FeedVideoPost): FeedNetworkPost | null {
  const author = post.author
  if (!author) return null
  let uri: string
  let handle = post.handle.trim()
  if (author.platform === 'bluesky') {
    const videoId = /[?&]v=([A-Za-z0-9_-]{1,64})/.exec(post.url)?.[1]
    if (!videoId) return null
    uri = `at://${author.id}/app.bsky.feed.post/${videoId}`
    if (handle.startsWith('did:') || handle.includes('@')) handle = ''
  } else {
    const at = author.id.lastIndexOf('@')
    uri = `https://${author.id.slice(at + 1)}/@${author.id.slice(0, at)}`
    handle = author.id
  }
  return {
    platform: author.platform,
    uri,
    url: post.url,
    handle,
    displayName: post.displayName,
    avatarUrl: post.avatarUrl,
    text: post.text,
    createdAt: post.createdAt,
    likes: 0,
    reposts: 0,
    replies: 0,
    media: post.media,
    actions: { liked: false, reposted: false },
    twin: null,
    // La preuve posée par la route sur la vidéo vaut pour ce compte auteur (feedAuthorProof.ts).
    ...(post.authorProof ? { authorProof: post.authorProof } : {}),
  }
}

/** Les réseaux d'un post : le sien, puis celui de son jumeau. */
export function postPlatforms(post: Pick<FeedNetworkPost, 'platform' | 'twin'>): FeedPlatform[] {
  return post.twin && post.twin.platform !== post.platform ? [post.platform, post.twin.platform] : [post.platform]
}

/* ── Agir sur un post (F10) ──────────────────────────────────────────────── */

export type LinkedFeedNetworks = Record<FeedPlatform, boolean>
type ActionField = 'liked' | 'reposted'
type CounterField = 'likes' | 'reposts'

const FIELDS: Record<FeedAction, { state: ActionField; counter: CounterField }> = {
  like: { state: 'liked', counter: 'likes' },
  repost: { state: 'reposted', counter: 'reposts' },
}

/** Bouton plein : le post OU son jumeau est liké / partagé depuis l'app. */
export function isActionActive(post: Pick<FeedNetworkPost, 'actions' | 'twin'>, action: FeedAction): boolean {
  const field = FIELDS[action].state
  return post.actions[field] || post.twin?.actions[field] === true
}

/** Sur quoi une action porte : le post affiché, ou son jumeau. */
export type FeedActionTarget = { platform: FeedPlatform; uri: string; source: 'post' | 'twin' }

export type FeedActionPlan = {
  undo: boolean
  /** Un appel par cible. Vide : rien d'utilisable, voir `connect`. */
  targets: FeedActionTarget[]
  /** Aucun réseau utilisable : celui à connecter (« Connecter … », sans appel). Null sinon. */
  connect: FeedPlatform | null
}

/**
 * Ce que fait un clic sur ♡ ou ↻. Un post et son jumeau sont le même article : l'action part sur
 * LES DEUX réseaux quand la personne a lié les deux (07/10 — avant : un seul, le post
 * d'abord).
 * - bouton plein → retirer partout où c'est fait, sur les réseaux liés ;
 * - sinon → faire sur le post et sur son jumeau, pour chaque réseau lié ;
 * - aucun réseau utilisable → `connect` (le réseau du post, ou celui où l'action est faite).
 * Un ↻ republie donc l'article aux abonnés des deux réseaux d'un seul geste.
 * Une vidéo YouTube (Y3) n'est jamais une cible : le type ne prend que les posts d'un réseau d'action.
 */
export function planFeedAction(post: FeedNetworkPost, action: FeedAction, linked: LinkedFeedNetworks): FeedActionPlan {
  const field = FIELDS[action].state
  const own: FeedActionTarget = { platform: post.platform, uri: post.uri, source: 'post' }
  const twin: FeedActionTarget | null =
    post.twin && post.twin.platform !== post.platform ? { platform: post.twin.platform, uri: post.twin.uri, source: 'twin' } : null

  if (isActionActive(post, action)) {
    const done = [post.actions[field] ? own : null, twin && post.twin?.actions[field] ? twin : null].filter((target) => target !== null)
    const targets = done.filter((target) => linked[target.platform])
    return { undo: true, targets, connect: targets.length === 0 ? (done[0]?.platform ?? own.platform) : null }
  }
  const targets = [own, ...(twin ? [twin] : [])].filter((target) => linked[target.platform])
  return { undo: false, targets, connect: targets.length === 0 ? own.platform : null }
}

/**
 * L'état d'une action posé sur le post ou son jumeau, et le compteur ajusté à l'écran : +1 quand
 * le bouton devient plein, −1 quand il redevient vide, 0 sinon (le compteur du service ne connaît
 * pas l'action). Sert à l'optimisme (valeur attendue), au retour en arrière (valeur d'avant) et à
 * la réponse de la route (valeur confirmée).
 */
export function applyFeedAction(post: FeedNetworkPost, action: FeedAction, source: 'post' | 'twin', value: boolean): FeedNetworkPost {
  const { state, counter } = FIELDS[action]
  const before = isActionActive(post, action)
  const next: FeedNetworkPost =
    source === 'twin'
      ? post.twin
        ? { ...post, twin: { ...post.twin, actions: { ...post.twin.actions, [state]: value } } }
        : post
      : { ...post, actions: { ...post.actions, [state]: value } }
  const after = isActionActive(next, action)
  if (before === after) return next
  return { ...next, [counter]: Math.max(0, next[counter] + (after ? 1 : -1)) }
}

/** Ce que la sheet d'une action qui n'aboutit pas propose (06/10 : une BottomSheet pour tous les cas). */
export type FeedActionSheetKind =
  /** Réseau non lié : « Connecter Bluesky ». */
  | 'connect'
  /** Compte à reconnecter, ou droit manquant qu'une reconnexion donne : un clic. */
  | 'reconnect'
  /** Droit manquant sans reconnexion possible (compte Fediverse) : « pas disponible pour ce réseau ». */
  | 'unavailable'
  /** Panne passagère : « Réessayer ». */
  | 'retry'
  /** Quota (du réseau ou de l'app) : réessayer plus tard — jamais une reconnexion, pas de bouton. */
  | 'later'
  /** Rien à faire (post introuvable, injoignable, instance qui ne sert plus…) : « Fermer ». */
  | 'close'

export function feedActionSheetKind(code: ErrorCode, canReconnect = true): FeedActionSheetKind {
  switch (code) {
    case 'ERR_AUTH_PROVIDER_MISSING':
      return 'connect'
    case 'ERR_AUTH_REAUTH_REQUIRED':
      return 'reconnect'
    case 'ERR_FEED_SCOPE_MISSING':
      return canReconnect ? 'reconnect' : 'unavailable'
    case 'ERR_FEED_NETWORK_RATE_LIMITED':
    case 'ERR_SRV_RATE_LIMITED':
      return 'later'
    case 'ERR_SRV_INTERNAL':
      return 'close'
    default:
      return getErrorRecovery(code) === 'retry' ? 'retry' : 'close'
  }
}

export type FeedActionFailure = { code: ErrorCode; canReconnect: boolean }

/**
 * Corps d'erreur de POST /api/contents/like|repost : `{ error, code, …contexte }`. Code inconnu →
 * ERR_SRV_INTERNAL. `canReconnect` ne vaut false que si la route le dit (compte Fediverse).
 */
export function readFeedActionFailure(body: unknown): FeedActionFailure {
  const record = body && typeof body === 'object' ? (body as { code?: unknown; canReconnect?: unknown }) : {}
  return {
    code: isApiErrorCode(record.code) ? record.code : 'ERR_SRV_INTERNAL',
    canReconnect: record.canReconnect !== false,
  }
}
