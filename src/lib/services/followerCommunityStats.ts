import { redis } from '@/lib/redis'
import { graphMapService } from '@/lib/services/graphMapService'
import { pgMatchingHashRepository } from '@/lib/repositories/network/pg-matching-hash-repository'
import { pgOnboardingResultsRepository } from '@/lib/repositories/network/pg-onboarding-results-repository'

/**
 * « Communautés de vos followers » d'une personne onboardée : la part de ses abonnés dans chaque
 * communauté du graphe (migration 046). Lu par GET /api/graph/followers-community-stats (Relations)
 * et par la fiche d'une communauté (GET /api/communities/card, « n % de votre réseau »).
 */
export type FollowerCommunityStats = {
  communities: Array<{ community: number; count: number; percentage: number }>
  totalFollowersInGraph: number
}

/** 10 min : l'écran Relations relit la route à chaque ouverture. */
const CACHE_TTL_SECONDS = 600

/**
 * En cache Redis sous une clé par version du graphe, par personne ET par état de ses jobs (même
 * empreinte que GET /api/onboarding/results) : un import d'archive X qui se termine change la clé,
 * l'ancien résultat n'est plus lu et expire seul ; un recalcul du graphe aussi (C6 : les numéros
 * de communauté changent). Empreinte ou Redis indisponibles : on calcule, rien ne casse.
 * Exportée pour les parts des onglets Suivi / Lien mutuel de la carte (mapRelationsService, 123).
 */
export async function statsKey(prefix: string, userId: string): Promise<string | null> {
  try {
    const [fingerprint, version] = await Promise.all([
      pgOnboardingResultsRepository.getJobsFingerprint(userId),
      graphMapService.currentVersion(),
    ])
    return `${prefix}:${version?.id ?? 'none'}:${userId}:${fingerprint}`
  } catch {
    return null
  }
}

export async function getOwnFollowerCommunityStats(userId: string): Promise<{ data: FollowerCommunityStats | null; error: any }> {
  const key = await statsKey('graph:followers-communities', userId)

  if (key) {
    const cached = await redis.get(key)
    if (cached) {
      try {
        return { data: JSON.parse(cached) as FollowerCommunityStats, error: null }
      } catch {
        // Entrée illisible : on recalcule.
      }
    }
  }

  const result = await pgMatchingHashRepository.getFollowerCommunityStats(userId)
  if (key && result.data && !result.error) {
    await redis.set(key, JSON.stringify(result.data), CACHE_TTL_SECONDS)
  }
  return result
}

/**
 * La fiche d'une sous-communauté (C5) : mes abonnés présents dans le graphe, par sous-communauté
 * (migration 084), et leur total — le même dénominateur que la part d'une communauté (le bruit y
 * est compté). Même cache que la part par communauté (clé par version, personne et empreinte des
 * jobs, 10 min). Lecture en échec (084 pas appliquée) : l'erreur remonte.
 */
export type FollowerSubCommunityStats = {
  subs: Array<{ sub: string; count: number }>
  totalFollowersInGraph: number
}

export async function getOwnFollowerSubCommunityStats(userId: string): Promise<FollowerSubCommunityStats> {
  const key = await statsKey('graph:followers-sub-communities', userId)
  if (key) {
    const cached = await redis.get(key).catch(() => null)
    if (cached) {
      try {
        const value = JSON.parse(cached) as FollowerSubCommunityStats
        if (Array.isArray(value?.subs) && Number.isFinite(value.totalFollowersInGraph)) return value
      } catch {
        // Entrée illisible : on recalcule.
      }
    }
  }
  const rows = await pgMatchingHashRepository.getFollowerSubCommunityStats(userId)
  const value: FollowerSubCommunityStats = {
    subs: rows.filter((row) => row.sub !== null).map((row) => ({ sub: row.sub as string, count: row.count })),
    totalFollowersInGraph: rows.reduce((sum, row) => sum + row.count, 0),
  }
  if (key) await redis.set(key, JSON.stringify(value), CACHE_TTL_SECONDS).catch(() => undefined)
  return value
}

/** La part d'une sous-communauté en pour cent (0..100) ; null sans abonné connu dans le graphe. */
export function subCommunityShare(stats: FollowerSubCommunityStats | null, sub: string): number | null {
  if (!stats || !(stats.totalFollowersInGraph > 0)) return null
  const count = stats.subs.find((entry) => entry.sub === sub)?.count ?? 0
  return Math.min(100, Math.max(0, parseFloat(((count / stats.totalFollowersInGraph) * 100).toFixed(1))))
}
