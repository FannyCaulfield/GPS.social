import { createHash } from 'crypto'
import { ApiError } from '../api-errors'
import logger from '../log_utils'
import { redis } from '../redis'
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

export const relationsCountsService = {
  /**
   * « Mes relations (133/332) », en cache Redis 10 min sous une clé par personne et par
   * empreinte (voir relationsFingerprint). Empreinte ou Redis indisponibles : on calcule. Calcul trop
   * long (plafond du repository) : 503 ERR_SRV_UNAVAILABLE, le front n'affiche pas de chiffres.
   */
  async getCounts(userId: string): Promise<RelationsCounts> {
    const fp = await relationsFingerprint(userId)
    const key = fp ? `relations:counts:${userId}:${fp}` : null

    if (key) {
      const cached = await redis.get(key)
      if (cached) {
        try {
          return JSON.parse(cached) as RelationsCounts
        } catch {
          logger.logWarning('Service', 'relationsCountsService.getCounts', 'Unreadable cache entry, recomputing', userId)
        }
      }
    }

    let counts: RelationsCounts
    try {
      counts = await pgRelationsCountsRepository.getCounts(userId)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_QUERY_CANCELED) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Relations counts took too long')
      }
      throw error
    }

    if (key) await redis.set(key, JSON.stringify(counts), CACHE_TTL_SECONDS)
    return counts
  },
}
