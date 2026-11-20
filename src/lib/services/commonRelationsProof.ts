import { createHmac, timingSafeEqual } from 'crypto'
import { COMMON_RELATIONS_PROOF_PATTERN } from '../types/commonRelations'

/**
 * Preuve que la carte d'une personne a été servie (relations en commun, 16/11) : la règle de V3-10
 * (une carte ne s'ouvre que pour une personne servie) appliquée à la liste des relations en commun.
 *
 * La base laisse lire la liste d'une personne montrable ou d'une de mes relations (la règle de la
 * carte de la recherche) ; la carte d'un auteur du feed s'ouvre AUSSI pour une personne qui n'est
 * ni l'une ni l'autre (POST /api/contents/author, sur la preuve du post). Pour que le bouton marche
 * partout où la case s'affiche, cette route pose sur la carte servie une preuve de plus, liée à la
 * personne de la session ET à l'identité de la carte : GET /api/my_network/common la vérifie et la
 * passe à la base (`p_served`).
 *
 * HMAC-SHA256 (secret de NextAuth, préfixe propre à cet usage), sans état. `<exp>.<hex>`.
 */
export const COMMON_RELATIONS_PROOF_TTL_S = 24 * 60 * 60

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!value) throw new Error('NEXTAUTH_SECRET (or AUTH_SECRET) must be set')
  return value
}

function sign(userId: string, identityId: string, exp: number): string {
  return createHmac('sha256', secret())
    .update(`common-relations-proof:v1|${userId}|${identityId.toLowerCase()}|${exp}`)
    .digest('hex')
}

export function signCommonRelationsProof(userId: string, identityId: string, now: number = Date.now()): string {
  const exp = Math.floor(now / 1000) + COMMON_RELATIONS_PROOF_TTL_S
  return `${exp}.${sign(userId, identityId, exp)}`
}

/** Vrai seulement pour un jeton de CETTE personne, pour CETTE identité, pas expiré, intact. */
export function verifyCommonRelationsProof(
  proof: string | null | undefined,
  userId: string,
  identityId: string,
  now: number = Date.now(),
): boolean {
  if (!proof) return false
  const match = COMMON_RELATIONS_PROOF_PATTERN.exec(proof)
  if (!match) return false
  const exp = Number(match[1])
  if (!Number.isSafeInteger(exp) || exp * 1000 < now) return false
  const expected = Buffer.from(sign(userId, identityId, exp), 'hex')
  const given = Buffer.from(match[2], 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
