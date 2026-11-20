import { z } from 'zod'
import { FEED_PLATFORMS, type FeedPlatform } from '@/lib/types/feedActions'

/**
 * Liker et partager un post du feed (F10) — règles pures : forme des `uri`, rapprochement d'un
 * statut Mastodon, lecture des erreurs des réseaux. Aucun appel réseau ici.
 */

/** at://did:plc:…/app.bsky.feed.post/<rkey> — un DID, jamais un handle (c'est ce que sert /feed). */
const BLUESKY_POST_URI = /^at:\/\/did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.%-]{1,253})\/app\.bsky\.feed\.post\/[a-zA-Z0-9._~-]{1,512}$/

/** Adresse publique d'un statut : https, hôte nu (ni port, ni identifiants), un chemin. */
const MASTODON_STATUS_URL = /^https:\/\/[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\/[A-Za-z0-9@._~:/%+-]{1,300}$/

export function isFeedPostUri(platform: FeedPlatform, uri: string): boolean {
  return platform === 'bluesky' ? BLUESKY_POST_URI.test(uri) : MASTODON_STATUS_URL.test(uri)
}

/**
 * Corps de POST /api/contents/like et /repost. `uri` est exclu des filtres de sécurité du
 * middleware (un hôte en punycode contient `--`) : c'est ce motif qui le valide.
 */
export const FeedActionBodySchema = z
  .object({
    platform: z.enum(FEED_PLATFORMS),
    uri: z.string().min(1).max(600),
    undo: z.boolean().optional(),
  })
  .strict()
  .refine((body) => isFeedPostUri(body.platform, body.uri), { message: 'Invalid post uri', path: ['uri'] })

function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase()
}

/**
 * Le statut rendu par `search?resolve=true` est-il bien celui demandé ? Une instance qui a la
 * recherche plein texte peut rendre des statuts qui CITENT l'adresse : on n'agit que sur le bon.
 * Même adresse (`url` ou `uri` ActivityPub), ou même hôte et même identifiant en fin de chemin
 * (`/@nom/123` et `/users/nom/statuses/123` désignent le même statut).
 */
export function sameMastodonStatus(candidate: { url?: string | null; uri?: string | null }, wanted: string): boolean {
  const target = normalizeUrl(wanted)
  const addresses = [candidate.url, candidate.uri].filter((v): v is string => typeof v === 'string' && v.length > 0)
  if (addresses.some((address) => normalizeUrl(address) === target)) return true

  let wantedUrl: URL
  try {
    wantedUrl = new URL(wanted)
  } catch {
    return false
  }
  const wantedId = wantedUrl.pathname.split('/').filter(Boolean).pop()
  if (!wantedId) return false
  return addresses.some((address) => {
    try {
      const url = new URL(address)
      return url.hostname.toLowerCase() === wantedUrl.hostname.toLowerCase()
        && url.pathname.split('/').filter(Boolean).pop() === wantedId
    } catch {
      return false
    }
  })
}

/** `https://piaille.fr/` → `piaille.fr` (social_accounts garde une origine, parfois un hôte nu). */
export function bareHost(instance: string | null | undefined): string | null {
  const host = (instance ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return host || null
}

const DEFAULT_RETRY_AFTER_SECONDS = 300

/**
 * Secondes à attendre après un 429. Mastodon : `X-RateLimit-Reset` est une date ISO ; Bluesky :
 * `RateLimit-Reset` est une heure Unix en secondes ; `Retry-After` : des secondes. Borné à 24 h.
 */
export function retryAfterSeconds(headers: { get(name: string): string | null } | Record<string, string | undefined> | undefined, now = Date.now()): number {
  const read = (name: string): string | null => {
    if (!headers) return null
    if (typeof (headers as { get?: unknown }).get === 'function') return (headers as { get(n: string): string | null }).get(name)
    const record = headers as Record<string, string | undefined>
    return record[name] ?? record[name.toLowerCase()] ?? null
  }
  const clamp = (seconds: number) => Math.min(Math.max(Math.ceil(seconds), 1), 86400)

  const retryAfter = Number(read('Retry-After'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) return clamp(retryAfter)

  const reset = read('X-RateLimit-Reset') ?? read('RateLimit-Reset')
  if (reset) {
    const asNumber = Number(reset)
    const at = Number.isFinite(asNumber) ? asNumber * 1000 : Date.parse(reset)
    if (Number.isFinite(at) && at > now) return clamp((at - now) / 1000)
  }
  return DEFAULT_RETRY_AFTER_SECONDS
}

/**
 * Une session Bluesky qui ne reviendra pas sans reconnexion (mêmes motifs que
 * AccountService.verifyAndRefreshBlueskyToken, dont les tests sont privés à la classe).
 */
export function isBlueskyReauthError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return message.includes('invalid_grant')
    || message.includes('invalid refresh')
    || message.includes('credentials might get revoked')
    || message.includes('token has expired or been revoked')
    || message.includes('session was deleted')
    || message.includes('session not found')
    || message.includes('session missing')
}

const INSTANCE_DOWN_CODES = new Set([
  'ENOTFOUND',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])

/**
 * L'instance ne SERT plus (domaine inexistant, certificat d'un autre site, expiré ou auto-signé),
 * par opposition à une panne passagère (délai, refus de connexion). Même partage que le job de
 * follow (`instance_down`, 30/09). `fetch` range le code dans `cause`.
 */
export function isInstanceDownError(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code
    ?? (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && INSTANCE_DOWN_CODES.has(code)
}

/** Une ligne de network.feed_actions assez récente pour que Bluesky n'ait pas encore indexé l'action. */
export const BLUESKY_INDEXING_GRACE_MS = 60_000
