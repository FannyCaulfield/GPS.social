import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Short-lived HMAC signature used to bind a NextAuth credentials sign-in to a
 * payload that was produced server-side (e.g. the Bluesky OAuth callback route).
 *
 * The credentials providers (`bluesky`, `fediverse`) must NEVER trust raw client
 * input: their `authorize()` callback is reachable directly over HTTP, so without
 * a server-issued signature an attacker could POST `{ id: "<victim-uuid>" }` and
 * mint a session for any user. We sign over `${provider}:${userId}:${exp}` with a
 * server-only secret and verify it (constant time, with expiry) inside authorize().
 */

const DEFAULT_TTL_MS = 5 * 60 * 1000 // 5 minutes

function getSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET (or AUTH_SECRET) must be set to sign credentials payloads')
  }
  return secret
}

function buildMessage(provider: string, userId: string, exp: number): string {
  return `${provider}:${userId}:${exp}`
}

export interface CredentialsSignature {
  auth_exp: number
  auth_signature: string
}

/**
 * Produce a signature for a server-issued credentials payload.
 */
export function signCredentialsPayload(
  provider: string,
  userId: string,
  ttlMs: number = DEFAULT_TTL_MS
): CredentialsSignature {
  const auth_exp = Date.now() + ttlMs
  const auth_signature = createHmac('sha256', getSecret())
    .update(buildMessage(provider, userId, auth_exp))
    .digest('hex')
  return { auth_exp, auth_signature }
}

/**
 * Verify a credentials payload signature in constant time and enforce expiry.
 * Returns false for anything missing, malformed, expired, or tampered.
 */
export function verifyCredentialsSignature(params: {
  provider: string
  userId: unknown
  auth_exp: unknown
  auth_signature: unknown
}): boolean {
  const userId = typeof params.userId === 'string' ? params.userId : ''
  const signature = typeof params.auth_signature === 'string' ? params.auth_signature : ''
  const exp =
    typeof params.auth_exp === 'number'
      ? params.auth_exp
      : typeof params.auth_exp === 'string'
        ? parseInt(params.auth_exp, 10)
        : NaN

  if (!userId || !signature || !Number.isFinite(exp)) return false
  if (Date.now() > exp) return false

  let providedBuf: Buffer
  let expectedBuf: Buffer
  try {
    providedBuf = Buffer.from(signature, 'hex')
    expectedBuf = Buffer.from(
      createHmac('sha256', getSecret())
        .update(buildMessage(params.provider, userId, exp))
        .digest('hex'),
      'hex'
    )
  } catch {
    return false
  }

  if (providedBuf.length !== expectedBuf.length || providedBuf.length === 0) return false
  return timingSafeEqual(providedBuf, expectedBuf)
}
