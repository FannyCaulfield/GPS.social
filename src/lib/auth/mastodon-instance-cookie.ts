import { createHmac, timingSafeEqual } from 'crypto'
import { isValidMastodonHostname } from '@/lib/validation/mastodon-host'

/**
 * L'instance Mastodon d'une connexion en cours, du départ (`/api/auth/signin/mastodon?instance=…`)
 * au retour (`/api/auth/callback/mastodon`). Le retour ne porte pas l'instance : on la relit dans
 * ce cookie, signé par le serveur (HMAC, secret de NextAuth) et limité dans le temps, pour
 * construire le provider de CETTE requête (voir `auth.ts`).
 *
 * Valeur : `<hôte>~<expiration ms>~<signature hex>`.
 */
export const MASTODON_INSTANCE_COOKIE = 'op_mastodon_instance'
export const MASTODON_INSTANCE_COOKIE_TTL_S = 15 * 60

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!value) throw new Error('NEXTAUTH_SECRET (or AUTH_SECRET) must be set')
  return value
}

function sign(host: string, exp: number): string {
  return createHmac('sha256', secret()).update(`mastodon-instance:${host}:${exp}`).digest('hex')
}

export function signMastodonInstance(host: string, now: number = Date.now()): string {
  const exp = now + MASTODON_INSTANCE_COOKIE_TTL_S * 1000
  return `${host}~${exp}~${sign(host, exp)}`
}

/** L'hôte signé, ou null si le cookie manque, est altéré, expiré, ou ne contient pas un hôte. */
export function readMastodonInstance(value: string | undefined | null, now: number = Date.now()): string | null {
  if (!value) return null
  const parts = value.split('~')
  if (parts.length !== 3) return null
  const [host, expRaw, signature] = parts
  const exp = Number(expRaw)
  if (!Number.isFinite(exp) || exp < now) return null
  if (!isValidMastodonHostname(host)) return null
  const expected = Buffer.from(sign(host, exp), 'hex')
  const given = Buffer.from(signature, 'hex')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  return host
}

/** En-tête `Set-Cookie` du départ. Lax : le retour est une navigation de premier niveau. */
export function mastodonInstanceSetCookie(host: string, secure: boolean): string {
  return [
    `${MASTODON_INSTANCE_COOKIE}=${signMastodonInstance(host)}`,
    'Path=/api/auth',
    `Max-Age=${MASTODON_INSTANCE_COOKIE_TTL_S}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}
