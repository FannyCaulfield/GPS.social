/**
 * « Ma communauté » (08/12/2026, migration 185) : les caches de ma place dans le graphe — ma
 * position sur la carte (`map/me`) et ma communauté pour les pastilles du feed — et leur vidage.
 *
 * Ma place suit mes comptes liés et mes abonnements (`network.member_place`) : elle change quand je
 * lie ou délie un compte, au rattachement d'un compte, quand une synchro ou un import se termine,
 * quand je supprime mon archive X. Deux mécanismes, choisis par la session (08/12) :
 *  - les clés portent l'empreinte de mes jobs (`getJobsFingerprint`, la même que les résultats et
 *    les parts de Relations) : une synchro ou un import qui démarre ou se termine, une archive
 *    supprimée (ses imports partent avec) changent la clé d'eux-mêmes — l'app ne voit nulle part
 *    « le job est fini », elle relit ;
 *  - un lien, une déliaison, un rattachement ne touchent pas toujours aux jobs (lier X n'en crée
 *    aucun) : `clearMemberPlaceCaches` efface les clés de la personne, toutes versions.
 * Empreinte illisible : pas de cache, on calcule (rien ne casse).
 */
import logger from '@/lib/log_utils'
import { processMemo } from '@/lib/processMemo'
import { redis } from '@/lib/redis'
import { pgOnboardingResultsRepository } from '@/lib/repositories/network/pg-onboarding-results-repository'

/** r3 (185) : la règle « compte X lié, sinon abonnements » ; r2 : 132. */
export const MAP_ME_REVISION = 3

export const mapMeKey = (version: number, userId: string, fingerprint: string) =>
  `graph:map:me:${version}:r${MAP_ME_REVISION}:${userId}:${fingerprint}`

export const viewerCommunityKey = (version: number | null, userId: string, fingerprint: string) =>
  `feed:community:${version ?? 'none'}:${userId}:${fingerprint}`

/** Les motifs des clés d'une personne, toutes versions et empreintes. */
export const memberPlaceCachePatterns = (userId: string): string[] => [
  `graph:map:me:*:${userId}:*`,
  `feed:community:*:${userId}:*`,
]

/**
 * L'empreinte relue au plus toutes les 15 s par processus (charge, piste 15, 16/12/2026) : `map/me` et le
 * feed la relisaient en base devant chacun de leurs caches. Une synchro ou un import qui démarre ou se
 * termine change donc ma position et ma communauté gardées 15 s plus tard au plus. Les résultats de
 * l'onboarding, les chiffres « Mes relations » et les communautés de mes abonnés lisent toujours
 * l'empreinte du moment (`getJobsFingerprint`).
 */
const fingerprintMemo = processMemo<string>({ ttlMs: 15_000, maxEntries: 5_000 })

/** L'empreinte de mes jobs, ou null si elle est illisible (pas de cache alors). */
export async function memberJobsFingerprint(userId: string): Promise<string | null> {
  try {
    return await fingerprintMemo.get(userId, () => pgOnboardingResultsRepository.getJobsFingerprint(userId))
  } catch {
    // Déjà au journal par le dépôt.
    return null
  }
}

/**
 * Efface ma position et ma communauté gardées dans Redis. Jamais bloquant : Redis en panne = un
 * avertissement, la place reviendra à l'expiration (30 min pour la carte, 10 min pour le feed).
 */
export async function clearMemberPlaceCaches(userId: string, origin: string): Promise<void> {
  fingerprintMemo.delete(userId)
  try {
    await Promise.all(memberPlaceCachePatterns(userId).map((pattern) => redis.deleteByPattern(pattern)))
  } catch (error) {
    logger.logWarning('Service', 'clearMemberPlaceCaches', 'Member place caches not cleared (non-critical)', userId, {
      origin,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
