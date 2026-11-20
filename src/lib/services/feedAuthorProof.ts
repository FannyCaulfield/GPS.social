import { createHmac, timingSafeEqual } from 'crypto'
import type { FeedPost } from '../types/feed'
import { feedAuthorLookup, type FeedAuthorLookup } from '../v3/feedAuthor'
import { memberVideoAuthorPost } from '../v3/feedScreen'

/**
 * Preuve qu'un auteur a été servi à une personne dans ses feeds :
 * POST /api/contents/author ne rend la carte d'un auteur que sur présentation de ce jeton, donc
 * seulement pour un compte que la personne a vu passer dans ses feeds.
 *
 * - Posé par GET /api/contents/feed (`feedService.getFeed`) sur chaque post Bluesky ou Mastodon
 *   et sur la vidéo d'un membre (son compte auteur) ; jamais sur un post cité (sa carte ne
 *   s'ouvre pas) ni sur la vidéo d'une personne morale (sa carte est celle de la recherche).
 * - HMAC-SHA256 (secret de NextAuth, préfixe propre à cet usage) de la personne de la session,
 *   du compte auteur tel que la route le retrouve (`feedAuthorLookup` : plateforme, DID, pseudo,
 *   instance) et de l'expiration. Lié au compte, pas au post : la route ne lit que le compte, et
 *   la vidéo d'un membre n'a pas de post à elle.
 * - Sans état : ni Redis, ni base. Valeur `<expiration en secondes>.<signature hex>`.
 */

/** 24 h : bien au-delà d'une page gardée (F12 : 15 min) ; une page plus vieille rouvre la carte sans profil. */
export const FEED_AUTHOR_PROOF_TTL_S = 24 * 60 * 60

/** Ce que le corps de la route accepte : chiffres, un point, la signature en hex (passe les filtres d'URL et de corps). */
export const FEED_AUTHOR_PROOF_PATTERN = /^(\d{1,12})\.([0-9a-f]{64})$/

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!value) throw new Error('NEXTAUTH_SECRET (or AUTH_SECRET) must be set')
  return value
}

/** Le compte, sous la forme que la base compare (pseudo et instance sans casse). */
function accountKey(lookup: FeedAuthorLookup): string {
  return [
    lookup.platform,
    lookup.accountId ?? '',
    (lookup.username ?? '').toLowerCase(),
    (lookup.instance ?? '').toLowerCase(),
  ].join('|')
}

function sign(userId: string, lookup: FeedAuthorLookup, exp: number): string {
  return createHmac('sha256', secret())
    .update(`feed-author-proof:v1|${userId}|${accountKey(lookup)}|${exp}`)
    .digest('hex')
}

export function signFeedAuthorProof(userId: string, lookup: FeedAuthorLookup, now: number = Date.now()): string {
  const exp = Math.floor(now / 1000) + FEED_AUTHOR_PROOF_TTL_S
  return `${exp}.${sign(userId, lookup, exp)}`
}

/** Vrai seulement pour un jeton de CETTE personne, de CE compte, pas expiré, intact. */
export function verifyFeedAuthorProof(
  proof: string | null | undefined,
  userId: string,
  lookup: FeedAuthorLookup,
  now: number = Date.now(),
): boolean {
  if (!proof) return false
  const match = FEED_AUTHOR_PROOF_PATTERN.exec(proof)
  if (!match) return false
  const exp = Number(match[1])
  if (!Number.isSafeInteger(exp) || exp * 1000 < now) return false
  const expected = Buffer.from(sign(userId, lookup, exp), 'hex')
  const given = Buffer.from(match[2], 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Le compte dont la carte s'ouvre depuis ce post, tel que l'écran l'enverra ; null s'il n'y en a pas. */
export function feedPostAuthorLookup(post: FeedPost): FeedAuthorLookup | null {
  if (post.platform === 'youtube') {
    const authorPost = memberVideoAuthorPost(post)
    return authorPost ? feedAuthorLookup(authorPost.platform, authorPost.uri, authorPost.handle) : null
  }
  return feedAuthorLookup(post.platform, post.uri, post.handle)
}

/** Les posts d'une page de feed, chacun avec la preuve de son auteur pour cette personne. */
export function withAuthorProofs<T extends FeedPost>(userId: string, posts: T[], now: number = Date.now()): T[] {
  return posts.map((post) => {
    const lookup = feedPostAuthorLookup(post)
    return lookup ? { ...post, authorProof: signFeedAuthorProof(userId, lookup, now) } : post
  })
}
