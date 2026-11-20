import type { FeedAuthorPlace, FeedAuthorPositions, FeedPost } from '@/lib/types/feed'
import { feedAuthorLookup } from './feedAuthor'
import { postAuthorKey } from './feedIdentity'
import { authorHandle, videoAuthorName } from './feedScreen'
import { normalizeInstance } from './memberIdentity'

/**
 * Desktop DK4 — le lien feed → carte (05/11 ; esquisse D3 v2 `134:9213`) : au fil du
 * défilement du feed du panneau, l'auteur du post lu s'allume sur la carte. Règles pures, côté serveur (ce que la route demande à la
 * base, 121) et côté écran (quel point montrer).
 *
 * Vie privée (06/11, « A ») : la base ne rend une place que pour une personne visible sur le
 * graphe, une personne morale, un de mes abonnements ou moi ; tout autre auteur est absent de la
 * réponse, et son post n'a rien de spécial à l'écran. C'est le serveur qui choisit les auteurs (ceux
 * des posts qu'il sert), jamais le navigateur.
 */

/** Une page du feed : 200 posts au plus (la route, le service), donc 200 auteurs au plus (121 l'impose aussi). */
export const FEED_POSITIONS_MAX = 200

/** Ce que 121 reçoit pour un auteur : son compte (DID Bluesky, pseudo + instance Mastodon) ou la clé d'une personne morale. */
export type FeedPositionRequest =
  | { k: string; did: string }
  | { k: string; username: string; instance: string }
  | { k: string; person: string }

const PERSON_KEY = /^(i:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|x:-?[0-9]{1,19})$/

/**
 * La clé de la place d'un auteur : celle de son compte auteur (`b:<DID>`, `m:<pseudo>@<instance>`,
 * comme l'identité, `postAuthorKey`) ; pour la vidéo ou le post d'une personne morale, la clé de sa
 * carte (`i:` / `x:`, `authorKey`). null : un auteur qu'on ne sait pas retrouver (pas de point).
 */
export function feedPositionKey(post: FeedPost): string | null {
  // Le post d'une personne morale (13/11) : la clé de sa carte, comme pour ses vidéos.
  if (post.platform !== 'youtube' && post.authorKey && PERSON_KEY.test(post.authorKey)) return post.authorKey
  const key = postAuthorKey(post)
  if (key) return key
  if (post.platform === 'youtube' && !post.author && post.authorKey && PERSON_KEY.test(post.authorKey)) return post.authorKey
  return null
}

function requestFor(post: FeedPost, key: string): FeedPositionRequest | null {
  if (key.startsWith('b:')) return { k: key, did: key.slice(2) }
  if (key.startsWith('m:')) {
    // Le pseudo à la casse du post : la base le cherche aussi tel quel dans le dictionnaire (index).
    if (post.platform === 'youtube') {
      const id = post.author?.id ?? ''
      const at = id.lastIndexOf('@')
      return at > 0 ? { k: key, username: id.slice(0, at), instance: normalizeInstance(id.slice(at + 1)) } : null
    }
    const lookup = feedAuthorLookup(post.platform, post.uri, post.handle)
    return lookup?.username && lookup.instance ? { k: key, username: lookup.username, instance: normalizeInstance(lookup.instance) } : null
  }
  return PERSON_KEY.test(key) ? { k: key, person: key } : null
}

/**
 * Desktop DK7 : les comptes d'une page de la recherche, par leur clé de carte (`i:` / `x:`, l'`id` de
 * la ligne), chacun une fois ; 200 au plus. Une clé illisible est ignorée.
 */
export function searchPositionRequests(ids: readonly string[]): FeedPositionRequest[] {
  const seen = new Set<string>()
  const requests: FeedPositionRequest[] = []
  for (const id of ids) {
    if (seen.has(id) || !PERSON_KEY.test(id)) continue
    seen.add(id)
    requests.push({ k: id, person: id })
    if (requests.length >= FEED_POSITIONS_MAX) break
  }
  return requests
}

/** Les auteurs d'une page, chacun une fois, dans l'ordre des posts ; 200 au plus. */
export function feedPositionRequests(posts: readonly FeedPost[]): FeedPositionRequest[] {
  const seen = new Set<string>()
  const requests: FeedPositionRequest[] = []
  for (const post of posts) {
    const key = feedPositionKey(post)
    if (!key || seen.has(key)) continue
    const request = requestFor(post, key)
    if (!request) continue
    seen.add(key)
    requests.push(request)
    if (requests.length >= FEED_POSITIONS_MAX) break
  }
  return requests
}

export type FeedPositionRow = {
  author_key: string | null
  x: number | string | null
  y: number | string | null
  community: number | string | null
  sub_community: string | null
}

const SUB_KEY = /^-?[0-9]{1,7}\.[0-9]{1,7}$/
const toNumber = (value: number | string | null): number => (value === null ? Number.NaN : Number(value))
const round6 = (value: number) => Math.round(value * 1e6) / 1e6

/** Les lignes de 121 → la réponse ; seules les clés demandées, lisibles, sortent. */
export function toFeedAuthorPositions(version: number, rows: readonly FeedPositionRow[], asked: readonly FeedPositionRequest[]): FeedAuthorPositions {
  const wanted = new Set(asked.map((request) => request.k))
  const authors: Record<string, FeedAuthorPlace> = {}
  for (const row of rows) {
    if (!row.author_key || !wanted.has(row.author_key)) continue
    const x = toNumber(row.x)
    const y = toNumber(row.y)
    const community = toNumber(row.community)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(community)) continue
    const sub = row.sub_community && SUB_KEY.test(row.sub_community) ? row.sub_community : null
    authors[row.author_key] = { x: round6(x), y: round6(y), community, sub }
  }
  return { version, authors }
}

/* ── L'écran ─────────────────────────────────────────────────────────────── */

/** Un auteur allumé sur la carte (coordonnées du graphe ; la carte les tourne, `toMapSpace`). */
export type FeedMapAuthor = FeedAuthorPlace & { key: string; label: string }

/**
 * Ce que le panneau dit à la carte : l'auteur du post lu. Les auteurs des autres posts à l'écran
 * (petits points de l'esquisse) sont retirés (06/11 : sans leur pseudo, « pas très logique »).
 */
export type FeedMapLink = {
  version: number
  /** L'auteur du post lu, s'il a une place ; null sinon (son post n'a rien de spécial). */
  reading: FeedMapAuthor | null
  /** Les étiquettes de toute la page (la planche de lettres de la carte ne change qu'avec la liste). */
  labels: string[]
}

/** L'étiquette d'un auteur sur la carte : son @pseudo (celui du post), le nom d'une personne morale. */
export function feedMapLabel(post: FeedPost): string {
  if (post.platform === 'youtube' && !post.author) return videoAuthorName(post)
  return authorHandle(post) || (post.displayName ?? '').trim()
}

/** L'auteur placé d'un post, ou null (pas de clé, pas de place). */
export function placedAuthor(post: FeedPost | undefined, positions: FeedAuthorPositions | null | undefined): FeedMapAuthor | null {
  if (!post || !positions) return null
  const key = feedPositionKey(post)
  const place = key ? positions.authors[key] : undefined
  return key && place ? { ...place, key, label: feedMapLabel(post) } : null
}

/** Le lien du panneau : l'auteur du post lu (index `reading`) ; null sans positions. */
export function feedMapLink(
  posts: readonly FeedPost[],
  positions: FeedAuthorPositions | null | undefined,
  reading: number | null,
): FeedMapLink | null {
  if (!positions) return null
  const read = reading === null ? null : placedAuthor(posts[reading], positions)
  const labels = new Set<string>()
  for (const post of posts) {
    const author = placedAuthor(post, positions)
    if (author?.label) labels.add(author.label)
  }
  return { version: positions.version, reading: read, labels: [...labels] }
}

/** Deux liens qui montrent la même chose : la carte ne redessine rien. */
export function sameFeedMapLink(a: FeedMapLink | null, b: FeedMapLink | null): boolean {
  if (a === null || b === null) return a === b
  if (a.version !== b.version || a.reading?.key !== b.reading?.key) return false
  return a.labels.length === b.labels.length && a.labels.every((label, i) => label === b.labels[i])
}
