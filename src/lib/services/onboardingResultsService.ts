import logger from '../log_utils'
import { redis } from '../redis'
import { resolveSyncNetworkIds } from '../onboarding/syncNetworkIds'
import { pgFediverseInstanceRepository } from '../repositories/instances/pg-fediverse-instance-repository'
import { pgOnboardingResultsRepository } from '../repositories/network/pg-onboarding-results-repository'
import type { OnboardingResultsResponse } from '../types/onboarding'

/** 5 min : couvre les rechargements de l'écran Résultat. */
const CACHE_TTL_SECONDS = 300

type LinkedAccount = { provider: string; username?: string | null; instance?: string | null }

function cacheKey(userId: string, fingerprint: string): string {
  return `onboarding:results:${userId}:${fingerprint}`
}

export const onboardingResultsService = {
  /**
   * Résultat par source, en cache Redis 5 min sous une clé par personne ET par état de ses jobs
   * (`getJobsFingerprint`) : un job qui démarre ou se termine change la clé, l'ancien résultat
   * n'est plus jamais lu et expire seul. Redis absent : on calcule, rien ne casse.
   *
   * Le calcul coûte ≈20 ms pour un compte courant et jusqu'à ≈1,6 s à chaud (plusieurs secondes
   * à froid) pour les plus grosses archives X (2,5 M contacts) — le cache n'accélère que les
   * rechargements, pas le premier affichage.
   */
  async getResults(userId: string, accounts: readonly LinkedAccount[] | undefined): Promise<OnboardingResultsResponse> {
    const fingerprint = await pgOnboardingResultsRepository.getJobsFingerprint(userId)
    const key = cacheKey(userId, fingerprint)

    const cached = await redis.get(key)
    if (cached) {
      try {
        return JSON.parse(cached) as OnboardingResultsResponse
      } catch {
        logger.logWarning('Service', 'onboardingResultsService.getResults', 'Unreadable cache entry, recomputing', userId)
      }
    }

    const rows = await pgOnboardingResultsRepository.getResults(userId)

    // Jobs et arêtes d'un compte Fediverse sont en `mastodon` (option C du 21/09) : même règle
    // que les lignes d'import (resolveSyncNetworkIds). Eurosky reste sous `bluesky`.
    let mastodonIsFediverse = false
    if (rows.some(row => row.provider === 'mastodon')) {
      const ids = await resolveSyncNetworkIds(
        accounts,
        null,
        async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
      )
      mastodonIsFediverse = ids.mastodon === 'fediverse'
    }

    const response: OnboardingResultsResponse = {
      sources: rows.map(row => ({
        provider: row.provider === 'mastodon' && mastodonIsFediverse ? 'fediverse' : row.provider,
        status: row.status,
        contacts: row.contacts,
        matched: row.matched,
        jobFinishedAt: row.job_finished_at,
      })),
    }

    await redis.set(key, JSON.stringify(response), CACHE_TTL_SECONDS)
    return response
  },
}
