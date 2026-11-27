import type { FeedMedia } from '@/lib/types/feed'
import type { FeedPlatform } from '@/lib/types/feedActions'
import { FEED_PLATFORMS } from '@/lib/types/feedActions'
import { mastodonHtmlToText, toMedia } from './feed'

/**
 * Les réponses d'un post Bluesky ou Mastodon (décidé le 26/11/2026 ; état :
 * `docs/etat/ETAT_feeds_commentaires.md` du dossier de travail) — règles pures, lues par les routes
 * `GET /api/contents/replies` et `POST /api/contents/reply` ET par la sheet « Réponses ».
 *
 * Le service feed garde les réponses publiques d'un post (membres ou non), deux niveaux, et les
 * rend par `GET /feed/replies` ; l'app les relaie (texte Mastodon nettoyé, réponses signalées par la
 * personne retirées). Répondre part sur le réseau de la personne, texte seul.
 */

/** Une réponse, telle que la route la rend à l'écran. */
export interface FeedReply {
  platform: FeedPlatform
  uri: string
  /** null : une réponse au post ; sinon l'`uri` de la réponse à laquelle elle répond. */
  parentUri: string | null
  depth: 1 | 2
  url: string
  createdAt: string
  /** false : « Réponse non disponible » (son auteur ne partage pas ses posts) — rien d'autre. */
  available: boolean
  handle: string | null
  displayName: string | null
  avatarUrl: string | null
  text: string
  /** La réponse est d'un compte de la personne. */
  mine: boolean
  /** Son auteur est un membre de GPS.social qui partage ses posts : le badge sur l'avatar (26/11). */
  member: boolean
  /** Son auteur est un membre que la personne suit : en tête, « vous suivez » (26/11). */
  followed: boolean
  /** Le nombre de ♡ donné par le réseau à la dernière lecture du fil ; null = pas donné. */
  likes: number | null
  /** La personne l'a aimée depuis l'app (network.feed_actions). */
  liked: boolean
  /** Ses images (liens, au plus 4). */
  media: FeedMedia[]
}

/** Un post demandé (le post, ou son jumeau) dont le service garde les réponses. */
export interface FeedRepliesThread {
  platform: FeedPlatform
  uri: string
  /** Le nombre de réponses que donne le réseau. */
  replies: number
  /** La dernière lecture du fil par le service, null tant qu'il n'a jamais été lu. */
  checkedAt: string | null
  /**
   * Le fil attend d'être relu (jamais lu, ou son nombre de réponses a bougé depuis). Faux : ce qui est
   * gardé est tout ce qui se lit ici, le reste du nombre du réseau ne se lit pas chez nous (réponse
   * privée, supprimée, d'une autre instance, instance fermée). Un service qui ne le dit pas encore :
   * « jamais lu ».
   */
  pending: boolean
}

/** `GET /api/contents/replies`. */
export interface FeedRepliesResponse {
  threads: FeedRepliesThread[]
  replies: FeedReply[]
}

/** Corps de `POST /api/contents/reply` : UN réseau par appel, comme Publier. */
export interface FeedReplyRequest {
  network: FeedPlatform
  text: string
  /** Clé d'idempotence de la rédaction (UUID du navigateur). */
  key: string
  /** Ce à quoi on répond : le post (ou son jumeau), ou une réponse. */
  uri: string
  /** Le post du fil (Bluesky : `reply.root`) ; le même que `uri` pour une réponse au post. */
  root: string
}

/** `POST /api/contents/reply` : la réponse publiée. */
export interface FeedReplyResponse {
  network: FeedPlatform
  uri: string
  url: string | null
}

/** Un post et son jumeau, au plus. */
export const REPLIES_MAX_URIS = 2
/** Une clé de post : at-uri Bluesky, adresse https Mastodon. */
export const REPLY_URI_MAX_LENGTH = 2048

const BLUESKY_POST_URI = /^at:\/\/did:[a-z0-9]+:[A-Za-z0-9._:%-]+\/app\.bsky\.feed\.post\/[A-Za-z0-9._~:-]{1,512}$/

/** Une clé de post de ce réseau, telle que le service les sert. */
export function isReplyTargetUri(network: FeedPlatform, uri: string): boolean {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > REPLY_URI_MAX_LENGTH) return false
  if (network === 'bluesky') return BLUESKY_POST_URI.test(uri)
  try {
    const parsed = new URL(uri)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.hostname.includes('.')
  } catch {
    return false
  }
}

/** Le réseau d'une clé de post (at-uri → Bluesky, https → Mastodon), null sinon. */
export function replyUriNetwork(uri: string): FeedPlatform | null {
  if (isReplyTargetUri('bluesky', uri)) return 'bluesky'
  if (isReplyTargetUri('mastodon', uri)) return 'mastodon'
  return null
}

function isPlatform(value: unknown): value is FeedPlatform {
  return typeof value === 'string' && (FEED_PLATFORMS as readonly string[]).includes(value)
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\//i.test(value) ? value : null
}

function validDate(value: unknown): string | null {
  const text = nonEmpty(value)
  return text && !Number.isNaN(Date.parse(text)) ? text : null
}

/** Une réponse du service → celle de l'écran, ou null si elle est mal formée (écartée). */
export function toFeedReply(value: unknown): FeedReply | null {
  const raw = value as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || !isPlatform(raw.platform)) return null
  const uri = nonEmpty(raw.uri)
  const url = httpsUrl(raw.url)
  const createdAt = validDate(raw.created_at)
  const depth = raw.depth === 2 ? 2 : raw.depth === 1 ? 1 : null
  const parentUri = raw.parent_uri === null || raw.parent_uri === undefined ? null : nonEmpty(raw.parent_uri)
  if (!uri || !url || !createdAt || depth === null) return null
  if ((depth === 1) !== (parentUri === null)) return null
  const base = { platform: raw.platform, uri, parentUri, depth, url, createdAt } as const
  if (raw.available !== true) {
    return { ...base, available: false, handle: null, displayName: null, avatarUrl: null, text: '', mine: false, member: false, followed: false, likes: null, liked: false, media: [] }
  }
  const handle = nonEmpty(raw.handle)
  if (!handle) return null
  const text = typeof raw.text === 'string' ? raw.text : ''
  return {
    ...base,
    available: true,
    handle,
    displayName: nonEmpty(raw.display_name),
    avatarUrl: httpsUrl(raw.avatar_url),
    text: raw.platform === 'mastodon' ? mastodonHtmlToText(text) : text,
    mine: raw.mine === true,
    member: raw.member === true,
    followed: raw.followed === true,
    likes: typeof raw.likes === 'number' && Number.isInteger(raw.likes) && raw.likes >= 0 ? raw.likes : null,
    liked: false,
    media: toMedia(raw.media),
  }
}

/** Le corps de `GET /feed/replies` → la réponse de la route (sans les réponses signalées). */
export function toFeedReplies(body: unknown, reported: ReadonlySet<string> = new Set()): FeedRepliesResponse {
  const raw = body as { threads?: unknown; replies?: unknown } | null
  const threads: FeedRepliesThread[] = []
  for (const item of Array.isArray(raw?.threads) ? raw.threads : []) {
    const thread = item as Record<string, unknown> | null
    if (!thread || !isPlatform(thread.platform)) continue
    const uri = nonEmpty(thread.uri)
    const count = typeof thread.replies === 'number' && Number.isInteger(thread.replies) && thread.replies >= 0 ? thread.replies : 0
    if (!uri) continue
    const checkedAt = validDate(thread.checked_at)
    const pending = typeof thread.pending === 'boolean' ? thread.pending : checkedAt === null
    threads.push({ platform: thread.platform, uri, replies: count, checkedAt, pending })
  }
  const replies: FeedReply[] = []
  const dropped = new Set<string>()
  for (const item of Array.isArray(raw?.replies) ? raw.replies : []) {
    const reply = toFeedReply(item)
    if (!reply) continue
    // Signalée par la personne : cachée pour elle seule, ses réponses avec elle.
    if (reported.has(reply.uri) || (reply.parentUri !== null && dropped.has(reply.parentUri))) {
      dropped.add(reply.uri)
      continue
    }
    replies.push(reply)
  }
  return { threads, replies }
}

/**
 * Le nombre de réponses à afficher en titre : celui du réseau (le post et son jumeau additionnés),
 * jamais moins que ce qu'on montre.
 */
export function repliesTotal(response: FeedRepliesResponse): number {
  const network = response.threads.reduce((sum, thread) => sum + thread.replies, 0)
  return Math.max(network, response.replies.length)
}

/**
 * Le réseau en compte plus qu'on n'en montre (au-delà de deux niveaux, ou pas encore relues) :
 * l'écran propose « Voir la suite sur … » (le post sur son réseau).
 */
export function hasMoreOnNetwork(response: FeedRepliesResponse, platform: FeedPlatform): boolean {
  const thread = response.threads.find((t) => t.platform === platform)
  if (!thread) return false
  const shown = response.replies.filter((r) => r.platform === platform).length
  return thread.replies > shown
}

/** Un fil où le réseau compte des réponses attend d'être relu par le service : elles arrivent. */
export function repliesPending(response: FeedRepliesResponse): boolean {
  return response.threads.some((t) => t.replies > 0 && t.pending)
}

/**
 * Les réseaux où part une réponse AU POST : ceux du post et de son jumeau que la personne a liés
 * (cochés par défaut). Une réponse À UNE RÉPONSE part sur le seul réseau de cette réponse.
 */
export function replyNetworks(
  targets: ReadonlyArray<{ platform: FeedPlatform; uri: string }>,
  linked: Readonly<Record<FeedPlatform, boolean>>,
): Array<{ platform: FeedPlatform; uri: string }> {
  const seen = new Set<FeedPlatform>()
  const out: Array<{ platform: FeedPlatform; uri: string }> = []
  for (const target of targets) {
    if (seen.has(target.platform) || !linked[target.platform]) continue
    seen.add(target.platform)
    out.push(target)
  }
  return out
}

/** La réponse de la personne, montrée tout de suite (avant que le service la relise). */
export function localReply(
  sent: FeedReplyResponse,
  parent: { uri: string; depth: 0 | 1 | 2; parentUri?: string | null },
  me: { handle: string | null; displayName: string | null; avatarUrl: string | null },
  text: string,
  now: Date = new Date(),
): FeedReply | null {
  if (!sent.uri) return null
  // Répondre au post → niveau 1 ; à une réponse de niveau 1 → niveau 2, sous elle ; à une réponse
  // de niveau 2 → montrée au niveau 2, sous la même réponse de niveau 1 (l'écran n'a que deux niveaux).
  const depth: 1 | 2 = parent.depth === 0 ? 1 : 2
  return {
    platform: sent.network,
    uri: sent.uri,
    parentUri: parent.depth === 0 ? null : parent.depth === 2 ? (parent.parentUri ?? null) : parent.uri,
    depth,
    url: sent.url ?? '',
    createdAt: now.toISOString(),
    available: true,
    handle: me.handle,
    displayName: me.displayName,
    avatarUrl: me.avatarUrl,
    text,
    mine: true,
    // La personne est membre ; partage-t-elle ses posts ? Le service le dira à la relecture.
    member: false,
    followed: false,
    likes: 0,
    liked: false,
    // Les images envoyées se voient à la relecture du service (quelques minutes).
    media: [],
  }
}

/** Les réponses du service, plus celles de la personne pas encore relues, à leur place. */
export function mergeLocalReplies(server: readonly FeedReply[], local: readonly FeedReply[]): FeedReply[] {
  const known = new Set(server.map((r) => r.uri))
  // Reconnue aussi par son adresse web (27/11 : une réponse Mastodon gardée sous son uri ActivityPub
  // avant ce jour, le service sous son adresse web — vue deux fois).
  const knownUrls = new Set(server.map((r) => r.url).filter(Boolean))
  const pending = local.filter((r) => !known.has(r.uri) && !(r.url && knownUrls.has(r.url)))
  // Le service relit la réponse : sa version prend la place de la locale.
  if (pending.length === 0) return [...server]
  const out: FeedReply[] = []
  const byParent = new Map<string, FeedReply[]>()
  const top: FeedReply[] = []
  for (const reply of pending) {
    if (reply.parentUri && known.has(reply.parentUri)) {
      byParent.set(reply.parentUri, [...(byParent.get(reply.parentUri) ?? []), reply])
    } else {
      top.push({ ...reply, parentUri: null, depth: 1 })
    }
  }
  for (let i = 0; i < server.length; i += 1) {
    const reply = server[i]
    out.push(reply)
    const next = server[i + 1]
    // Les réponses locales à une réponse se posent après ses propres réponses.
    const parentUri = reply.depth === 1 ? reply.uri : reply.parentUri
    const endOfGroup = !next || next.depth === 1 || next.parentUri !== parentUri
    if (parentUri && endOfGroup && byParent.has(parentUri)) {
      out.push(...byParent.get(parentUri)!)
      byParent.delete(parentUri)
    }
  }
  return [...out, ...top]
}

/** Réponses montrées sous un post avant « Voir les N autres » (esquisse « sous le post », 26/11). */
export const REPLIES_PREVIEW = 3

/**
 * Ce que la carte montre : sans les réponses que la personne vient de signaler (ni leurs réponses),
 * les `REPLIES_PREVIEW` premières tant que le bloc n'est pas tout déplié ; `more` = combien restent.
 */
export function visibleReplies(
  replies: readonly FeedReply[],
  expanded: boolean,
  hidden: ReadonlySet<string> = new Set(),
): { shown: FeedReply[]; more: number } {
  const kept = replies.filter((reply) => !hidden.has(reply.uri) && !(reply.parentUri !== null && hidden.has(reply.parentUri)))
  const shown = expanded ? kept : kept.slice(0, REPLIES_PREVIEW)
  return { shown, more: kept.length - shown.length }
}

/** L'ordre des réponses sous un post (26/11) : la plus récente en haut (par défaut), ou les plus aimées. */
export type RepliesSort = 'recent' | 'liked'
export const REPLIES_SORT_DEFAULT: RepliesSort = 'recent'
/** Les pastilles de tri apparaissent dès ce nombre de réponses. */
export const REPLIES_SORT_MIN = 3

/**
 * Trie les fils sous un post : chaque réponse au post emmène ses réponses (dans l'ordre du temps, sous
 * elle). Les réponses des membres que la personne suit passent devant ; puis `recent` (la plus récente
 * en haut) ou `liked` (le plus de ♡ en haut, puis la plus récente).
 */
export function sortReplies(replies: readonly FeedReply[], sort: RepliesSort): FeedReply[] {
  const groups: Array<{ head: FeedReply; children: FeedReply[] }> = []
  const byUri = new Map<string, { head: FeedReply; children: FeedReply[] }>()
  for (const reply of replies) {
    if (reply.depth === 1 || reply.parentUri === null) {
      const group = { head: reply, children: [] as FeedReply[] }
      groups.push(group)
      byUri.set(reply.uri, group)
    }
  }
  const orphans: FeedReply[] = []
  for (const reply of replies) {
    if (reply.depth === 2 && reply.parentUri !== null) {
      const group = byUri.get(reply.parentUri)
      if (group) group.children.push(reply)
      else orphans.push(reply)
    }
  }
  const time = (reply: FeedReply) => Date.parse(reply.createdAt) || 0
  groups.sort((a, b) => {
    if (a.head.followed !== b.head.followed) return a.head.followed ? -1 : 1
    if (sort === 'liked') {
      const diff = (b.head.likes ?? 0) - (a.head.likes ?? 0)
      if (diff !== 0) return diff
    }
    return time(b.head) - time(a.head)
  })
  const out: FeedReply[] = []
  for (const group of groups) {
    out.push(group.head, ...group.children.sort((a, b) => time(a) - time(b)))
  }
  return [...out, ...orphans]
}

/** Les adresses des réponses, pour lire ce que la personne a aimé depuis l'app. */
export function replyUris(response: FeedRepliesResponse): string[] {
  return response.replies.filter((reply) => reply.available).map((reply) => reply.uri)
}

/** Pose `liked` d'après les gestes faits depuis l'app (network.feed_actions). */
export function withLikedReplies(response: FeedRepliesResponse, liked: ReadonlySet<string>): FeedRepliesResponse {
  if (liked.size === 0) return response
  return { ...response, replies: response.replies.map((reply) => (liked.has(reply.uri) ? { ...reply, liked: true } : reply)) }
}

// ---------------------------------------------------------------------------------------------
// Supprimer une de ses réponses, et ce qui reste sur l'appareil en attendant le service (27/11)
// ---------------------------------------------------------------------------------------------

/** Réponse de POST /api/contents/reply/delete. */
export interface FeedReplyDeleteResponse {
  network: FeedPlatform
  uri: string
  deleted: true
}

/**
 * Le service relit le fil au réseau à chaque lecture (27/11), mais le réseau peut ne pas encore
 * rendre ce que la personne vient de faire (une réponse Mastodon partie d'une autre instance que
 * celle du post, quelques secondes sur Bluesky) : en attendant, l'appareil le garde, pour que sa
 * réponse reste là (ou reste partie) même après un rechargement. sessionStorage, 30 min, jamais
 * envoyé ; le texte de la réponse y est — celui que la personne vient d'écrire, sur son appareil.
 */
export const REPLIES_LOCAL_KEY = 'op.v3.repliesLocal'
export const REPLIES_LOCAL_TTL_MS = 30 * 60 * 1000
/**
 * Les réponses en direct (27/11 ; `docs/etat/ETAT_feeds_commentaires.md`). Le service ne relit pas
 * un fil au réseau plus d'une fois toutes les 10 s, tous lecteurs confondus.
 * - après une réponse envoyée ou supprimée : deux relectures discrètes (le temps que le réseau la rende) ;
 * - un fil dit `pending` (sa lecture au réseau court encore, ou il vient de changer) : relu 2,5 s,
 *   puis 5 s, puis 10 s plus tard ;
 * - tant que le bloc est déplié et l'onglet visible : relu toutes les 30 s, 10 min au plus.
 */
export const REPLIES_AFTER_ACTION_DELAYS_MS = [2_500, 14_000] as const
export const REPLIES_PENDING_DELAY_MS = 2_500
export const REPLIES_PENDING_MAX_REREADS = 3
export const REPLIES_LIVE_POLL_MS = 30_000
export const REPLIES_LIVE_POLL_MAX = 20
/** Une réponse envoyée d'ici ne corrige le 💬 que ce temps-là : au-delà, le réseau la compte déjà. */
export const REPLIES_COUNT_WAIT_MS = 2 * 60 * 1000

/**
 * Le 💬 d'un post : le nombre que le réseau vient de donner, corrigé de ce que la personne vient de
 * faire et que le réseau ne rend pas encore — ses réponses directes au post envoyées d'ici et pas
 * encore servies (+1 chacune, 2 min au plus : une réponse que le service ne montre jamais — au-delà
 * des 100 premières, sous avertissement — est déjà dans le nombre du réseau), celles qu'elle a
 * supprimées et qui sont encore servies (−1 chacune).
 */
export function threadCountWithLocal(
  count: number,
  platform: FeedPlatform,
  served: readonly FeedReply[],
  local: readonly FeedReply[],
  deleted: ReadonlySet<string>,
  now: number = Date.now(),
): number {
  const recent = (reply: FeedReply) => {
    const at = Date.parse(reply.createdAt)
    return Number.isFinite(at) && now - at < REPLIES_COUNT_WAIT_MS
  }
  const direct = (reply: FeedReply) => reply.platform === platform && reply.depth === 1 && !reply.parentUri
  const uris = new Set(served.map((reply) => reply.uri))
  const urls = new Set(served.map((reply) => reply.url).filter(Boolean))
  const waiting = local.filter((reply) => direct(reply) && recent(reply) && !deleted.has(reply.uri) && !uris.has(reply.uri) && !(reply.url && urls.has(reply.url))).length
  const stillServed = served.filter((reply) => direct(reply) && deleted.has(reply.uri)).length
  return Math.max(0, count + waiting - stillServed)
}

export interface RepliesLocalStore {
  sent: Array<{ post: string; at: number; reply: FeedReply }>
  deleted: Array<{ uri: string; at: number }>
}

/** Relu sans confiance ; les entrées de plus de 30 min tombent. */
export function parseRepliesLocal(raw: string | null, now = Date.now()): RepliesLocalStore {
  if (!raw) return { sent: [], deleted: [] }
  try {
    const parsed = JSON.parse(raw) as Partial<RepliesLocalStore> | null
    const fresh = (at: unknown) => typeof at === 'number' && now - at < REPLIES_LOCAL_TTL_MS && at <= now + 60_000
    const sent = Array.isArray(parsed?.sent)
      ? parsed!.sent.filter((entry) => entry && typeof entry.post === 'string' && fresh(entry.at) && entry.reply && typeof entry.reply.uri === 'string' && typeof entry.reply.text === 'string').slice(-50)
      : []
    const deleted = Array.isArray(parsed?.deleted) ? parsed!.deleted.filter((entry) => entry && typeof entry.uri === 'string' && fresh(entry.at)).slice(-100) : []
    return { sent, deleted }
  } catch {
    return { sent: [], deleted: [] }
  }
}

/** Les réponses envoyées d'ici pour ce post (ou son jumeau), pas encore relues par le service. */
export function sentRepliesFor(store: RepliesLocalStore, posts: readonly string[]): FeedReply[] {
  const deleted = new Set(store.deleted.map((entry) => entry.uri))
  return store.sent.filter((entry) => posts.includes(entry.post) && !deleted.has(entry.reply.uri)).map((entry) => entry.reply)
}

export function withSentReplies(store: RepliesLocalStore, post: string, replies: readonly FeedReply[], now = Date.now()): RepliesLocalStore {
  const known = new Set(replies.map((reply) => reply.uri))
  return { ...store, sent: [...store.sent.filter((entry) => !known.has(entry.reply.uri)), ...replies.map((reply) => ({ post, at: now, reply }))] }
}

export function withDeletedReply(store: RepliesLocalStore, uri: string, now = Date.now()): RepliesLocalStore {
  return { sent: store.sent.filter((entry) => entry.reply.uri !== uri), deleted: [...store.deleted.filter((entry) => entry.uri !== uri), { uri, at: now }] }
}

export function readRepliesLocal(): RepliesLocalStore {
  try {
    return parseRepliesLocal(window.sessionStorage.getItem(REPLIES_LOCAL_KEY))
  } catch {
    return { sent: [], deleted: [] }
  }
}

export function writeRepliesLocal(store: RepliesLocalStore): void {
  try {
    window.sessionStorage.setItem(REPLIES_LOCAL_KEY, JSON.stringify(store))
  } catch {
    // Stockage refusé : ce qui vient d'être fait ne vit que le temps de la page.
  }
}

// ---------------------------------------------------------------------------------------------
// Ses propres réponses, reconnues par l'app (27/11)
// ---------------------------------------------------------------------------------------------

/** Les comptes de la personne, sous la forme des réponses : DID Bluesky, `nom@instance` Mastodon. */
export interface OwnReplyAccounts {
  blueskyDid: string | null
  mastodon: { username: string; host: string } | null
}

/**
 * `mine` posé par l'app aussi (27/11 : le service ne reconnaît une réponse que par sa table des
 * membres ; vu par Fanny, sa réponse sans « Supprimer »). Bluesky : l'at-uri de la réponse est dans
 * son dépôt (`at://<son DID>/…`) ; Mastodon : son pseudo `nom@instance`, ou son adresse sur son
 * instance (`https://<instance>/@<nom>/…`). Jamais retiré : ce que le service dit reste.
 */
export function withOwnReplies(response: FeedRepliesResponse, accounts: OwnReplyAccounts): FeedRepliesResponse {
  const did = accounts.blueskyDid?.startsWith('did:') ? accounts.blueskyDid : null
  const masto = accounts.mastodon ? { username: accounts.mastodon.username.replace(/^@/, '').toLowerCase(), host: accounts.mastodon.host.toLowerCase() } : null
  if (!did && !masto) return response
  const isOwn = (reply: FeedReply): boolean => {
    if (!reply.available) return false
    if (reply.platform === 'bluesky') return !!did && reply.uri.startsWith(`at://${did}/`)
    if (!masto) return false
    const handle = (reply.handle ?? '').replace(/^@/, '').toLowerCase()
    if (handle === `${masto.username}@${masto.host}`) return true
    try {
      const url = new URL(reply.url)
      return url.hostname.toLowerCase() === masto.host && url.pathname.toLowerCase().startsWith(`/@${masto.username}/`)
    } catch {
      return false
    }
  }
  let changed = false
  const replies = response.replies.map((reply) => {
    if (reply.mine || !isOwn(reply)) return reply
    changed = true
    return { ...reply, mine: true }
  })
  return changed ? { ...response, replies } : response
}
