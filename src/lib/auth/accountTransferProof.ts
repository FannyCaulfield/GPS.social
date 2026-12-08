import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { redis } from '@/lib/redis'
import logger from '@/lib/log_utils'

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md).
 *
 * Au refus `*AccountAlreadyLinked`, la personne vient de prouver par OAuth qu'elle possède le compte.
 * Cette preuve est gardée **côté serveur** : Redis, 10 minutes, sous une clé aléatoire ; le navigateur
 * n'a que la clé, dans un cookie httpOnly signé (HMAC, secret de NextAuth). Jamais un identifiant de
 * profil lu dans l'URL ou le corps d'une requête : le profil gardé est celui de la session au moment du
 * refus, l'autre celui qui possède le compte en base. La confirmation vérifie que la session est
 * toujours le profil gardé.
 *
 * Les jetons neufs de l'échange OAuth sont dans la preuve, chiffrés (clé de l'app, comme
 * `"next-auth".accounts`) : la confirmation les écrit sur le profil gardé.
 */

export const ACCOUNT_TRANSFER_COOKIE = 'op_account_transfer'
export const ACCOUNT_TRANSFER_TTL_S = 10 * 60

/** Le réseau du compte, tel que rangé en base (`"next-auth".social_accounts.provider`). */
export type TransferProvider = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin'

export type TransferTokens = {
  access_token?: string | null
  refresh_token?: string | null
  expires_at?: number | null
  token_type?: string | null
  scope?: string | null
  id_token?: string | null
  session_state?: string | null
}

/** Ce que l'écran montre du compte : son nom, son pseudo, sa photo (publics sur le réseau). */
export type TransferDisplay = {
  name: string | null
  handle: string | null
  avatar: string | null
}

export type TransferProofInput = {
  provider: TransferProvider
  providerAccountId: string
  /** Mastodon : l'origine de l'instance (`https://piaille.fr`) ; '' ailleurs. */
  instance: string
  keptUserId: string
  otherUserId: string
  tokens: TransferTokens | null
  /** Le nom, le pseudo et la photo seulement : jamais le profil entier du réseau (YouTube et LinkedIn y mettent l'e-mail). */
  display: TransferDisplay
}

export type TransferProof = Omit<TransferProofInput, 'tokens'> & {
  v: 1
  createdAt: number
  tokens: TransferTokens | null
}

type StoredProof = Omit<TransferProof, 'tokens'> & { tokens: string | null }

const proofKey = (key: string) => `account_transfer:proof:${key}`

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!value) throw new Error('NEXTAUTH_SECRET (or AUTH_SECRET) must be set')
  return value
}

function sign(key: string): string {
  return createHmac('sha256', secret()).update(`account-transfer:v1|${key}`).digest('hex')
}

/** La valeur du cookie : `<clé>.<signature>`. */
export function signTransferCookie(key: string): string {
  return `${key}.${sign(key)}`
}

/** La clé portée par le cookie, ou null s'il manque, est mal formé ou altéré. */
export function readTransferCookie(value: string | undefined | null): string | null {
  if (!value) return null
  const parts = value.split('.')
  if (parts.length !== 2) return null
  const [key, signature] = parts
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(key) || !/^[0-9a-f]{64}$/.test(signature)) return null
  const expected = Buffer.from(sign(key), 'hex')
  const given = Buffer.from(signature, 'hex')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  return key
}

/** Les attributs du cookie (httpOnly, Lax : le retour du réseau est une navigation de premier niveau). */
export function transferCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge: ACCOUNT_TRANSFER_TTL_S,
  }
}

/**
 * Pose la preuve dans Redis et rend la valeur du cookie, ou null si Redis ne répond pas (alors l'écran
 * d'erreur d'avant, sans proposition : jamais bloquant pour le refus lui-même).
 */
export async function createTransferProof(input: TransferProofInput, now: number = Date.now()): Promise<string | null> {
  const key = randomBytes(32).toString('base64url')
  // Chargé ici : le module exige ENCRYPTION_KEY dès son import, et les routes de connexion qui
  // importent ce fichier ne doivent pas en dépendre avant un refus.
  const { encrypt } = await import('@/lib/encryption')
  const stored: StoredProof = {
    ...input,
    v: 1,
    createdAt: now,
    tokens: input.tokens ? encrypt(JSON.stringify(input.tokens)) : null,
  }
  try {
    const ok = await redis.set(proofKey(key), JSON.stringify(stored), ACCOUNT_TRANSFER_TTL_S)
    if (!ok) return null
  } catch (error) {
    logger.logWarning('Auth', 'accountTransfer.createProof', 'Transfer proof not stored', input.keptUserId, {
      provider: input.provider,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
  // Mesure (prompt §0) : chaque refus, avec les deux profils, au journal de l'app.
  logger.logInfo('Auth', 'accountTransfer.offer', 'Account already linked to another profile: transfer offered', input.keptUserId, {
    provider: input.provider,
    otherUserId: input.otherUserId,
  })
  return signTransferCookie(key)
}

export type TransferProofResult =
  | { status: 'ok'; key: string; proof: TransferProof }
  | { status: 'missing' }
  | { status: 'expired' }
  | { status: 'other_session' }

/**
 * La preuve du cookie, pour la session `sessionUserId`. `missing` : pas de cookie, cookie altéré ;
 * `expired` : la clé est signée mais la preuve n'est plus dans Redis, ou a plus de 10 minutes ;
 * `other_session` : la session n'est plus le profil gardé.
 */
export async function readTransferProof(
  cookieValue: string | undefined | null,
  sessionUserId: string,
  now: number = Date.now()
): Promise<TransferProofResult> {
  const key = readTransferCookie(cookieValue)
  if (!key) return { status: 'missing' }
  const raw = await redis.get(proofKey(key))
  if (!raw) return { status: 'expired' }
  let stored: StoredProof
  try {
    stored = JSON.parse(raw) as StoredProof
  } catch {
    return { status: 'expired' }
  }
  if (stored.v !== 1 || now - stored.createdAt > ACCOUNT_TRANSFER_TTL_S * 1000) return { status: 'expired' }
  if (stored.keptUserId !== sessionUserId) return { status: 'other_session' }
  let tokens: TransferTokens | null = null
  if (stored.tokens) {
    try {
      const { decrypt } = await import('@/lib/encryption')
      tokens = JSON.parse(decrypt(stored.tokens)) as TransferTokens
    } catch {
      tokens = null
    }
  }
  return { status: 'ok', key, proof: { ...stored, tokens } }
}

/** La preuve consommée : un second clic ne rejoue pas le transfert. */
export async function deleteTransferProof(key: string): Promise<void> {
  try {
    await redis.del(proofKey(key))
  } catch {
    // Elle expire seule dans 10 minutes.
  }
}
