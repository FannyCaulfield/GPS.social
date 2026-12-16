import { createHash } from 'crypto'
import { ApiError } from '../api-errors'
import logger from '../log_utils'
import { redis } from '../redis'
import { readShared, SharedCacheBusyError } from '../sharedCache'
import { pgFollowJobsRepository } from '../repositories/jobs/pg-follow-jobs-repository'
import { pgOnboardingResultsRepository } from '../repositories/network/pg-onboarding-results-repository'
import { pgRelationsCountsRepository } from '../repositories/network/pg-relations-counts-repository'
import type { RelationsCounts } from '../types/stats'

/** 10 min : couvre les ouvertures répétées de Relations ; un follow ou un import change la clé. */
const CACHE_TTL_SECONDS = 600

/** Requête annulée par statement_timeout. */
const PG_QUERY_CANCELED = '57014'

/**
 * Empreinte de ce qui fait bouger les deux chiffres : le dernier job de follow (id, état, nombre
 * de follows traités — il avance pendant le job) et les jobs d'import et de sync (une nouvelle
 * archive X change les suivis). Null si l'une des deux lectures échoue : pas de cache.
 * Non couverts, rattrapés par l'expiration : un follow de l'ancien front (/reconnect), un contact
 * qui lie un compte Bluesky ou Mastodon, une cible marquée introuvable hors job.
 * Lue aussi pour les parts d'À suivre sur la carte (mapRelationsService, 125) : même univers.
 */
export async function relationsFingerprint(userId: string): Promise<string | null> {
  try {
    const [jobs, follow] = await Promise.all([
      pgOnboardingResultsRepository.getJobsFingerprint(userId),
      pgFollowJobsRepository.getStatus(userId, null),
    ])
    const followPart = follow ? `${follow.id}:${follow.status}:${follow.done}` : 'none'
    return createHash('md5').update(`${jobs}|${followPart}`).digest('hex')
  } catch {
    return null
  }
}

/**
 * Le calcul tient le verrou (`<clé>:lock`, celui de readShared) le temps de son plafond, un peu plus ; une
 * lecture qui ne l'a pas attend la valeur un peu moins longtemps que ce plafond, puis rend 503 comme un calcul
 * trop long (193 : la première page d'À suivre peut être en train de les calculer, Relations les demande en même
 * temps). On relit la valeur toutes les 15 ms : avec les 100 ms par défaut, l'attente coûtait plus que le calcul
 * qu'elle évite (stats_relations : médiane 20 → 107 ms au test de charge du 16/12).
 */
const COUNTS_LOCK_SECONDS = 15
const COUNTS_WAIT_MS = 12_000
const COUNTS_POLL_MS = 15

async function countsKey(userId: string): Promise<string | null> {
  const fp = await relationsFingerprint(userId)
  return fp ? `relations:counts:${userId}:${fp}` : null
}

async function computeCounts(userId: string): Promise<RelationsCounts> {
  try {
    return await pgRelationsCountsRepository.getCounts(userId)
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === PG_QUERY_CANCELED) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Relations counts took too long')
    }
    throw error
  }
}

export const relationsCountsService = {
  /**
   * « Mes relations (133/332) », en cache Redis 10 min sous une clé par personne et par
   * empreinte (voir relationsFingerprint). Empreinte ou Redis indisponibles : on calcule. Calcul trop
   * long (plafond du repository) : 503 ERR_SRV_UNAVAILABLE, le front n'affiche pas de chiffres.
   * Un seul calcul à la fois par clé (193) : si la première page d'À suivre les calcule déjà
   * (withCountsFromToFollow), on attend ses chiffres au lieu de refaire le calcul des candidats.
   */
  async getCounts(userId: string): Promise<RelationsCounts> {
    const key = await countsKey(userId)
    if (!key) return computeCounts(userId)

    let value: string
    try {
      value = await readShared(key, CACHE_TTL_SECONDS, async () => JSON.stringify(await computeCounts(userId)), {
        lockSeconds: COUNTS_LOCK_SECONDS,
        waitMs: COUNTS_WAIT_MS,
        pollMs: COUNTS_POLL_MS,
      })
    } catch (error) {
      if (error instanceof SharedCacheBusyError) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Relations counts still being computed')
      }
      throw error
    }
    try {
      return JSON.parse(value) as RelationsCounts
    } catch {
      logger.logWarning('Service', 'relationsCountsService.getCounts', 'Unreadable cache entry, recomputing', userId)
      return computeCounts(userId)
    }
  },

  /**
   * 193 : la première page d'À suivre rend aussi les chiffres (un seul calcul des candidats pour les deux).
   * `run` fait ce calcul ; ses chiffres sont gardés sous la clé de getCounts (même empreinte, même durée),
   * et le verrou de cette clé est tenu pendant le calcul : GET /api/stats/relations, demandé en même temps par
   * l'écran, attend ces chiffres au lieu de les recalculer. Empreinte illisible : rien n'est gardé.
   */
  async withCountsFromToFollow<T>(
    userId: string,
    run: () => Promise<{ result: T; counts: RelationsCounts | null }>,
  ): Promise<T> {
    const key = await countsKey(userId)
    if (!key) return (await run()).result
    const lockKey = `${key}:lock`
    const lock = await redis.setNxEx(lockKey, '1', COUNTS_LOCK_SECONDS)
    try {
      const { result, counts } = await run()
      if (counts) await redis.set(key, JSON.stringify(counts), CACHE_TTL_SECONDS)
      return result
    } finally {
      if (lock === true) await redis.del(lockKey)
    }
  },
}
