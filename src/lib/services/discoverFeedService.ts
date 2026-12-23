/**
 * Le feed de `/discover` (« Explorer incognito », sans compte ; docs/etat/ETAT_discover.md) : le Global du service
 * feed, demandé sans lectrice (`viewer`), filtré ici sur les posts des organisations (`discoverFeed.ts`).
 *
 * La réponse filtrée est gardée une minute dans Redis, la même pour tout le monde : un post supprimé ou retiré par le
 * service disparaît en une minute au plus. Redis en panne : relue à chaque appel. Le badge Certifié / Vérifié de
 * l'organisation et sa place sur la carte (desktop : la carte suit la lecture) ne sont jamais bloquants. Lève `FeedApiError` : la route la traduit.
 */
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { feedApiRepository } from '@/lib/repositories/content/feed-api-repository'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import { pgVideoAuthorRepository } from '@/lib/repositories/network/pg-video-author-repository'
import { graphMapService } from '@/lib/services/graphMapService'
import { publicAccountBadgesOf } from '@/lib/services/publicAccountBadgeService'
import type { DiscoverFeedResponse } from '@/lib/types/discover'
import type { FeedAuthorPositions, FeedNetworkPost } from '@/lib/types/feed'
import { FEED_LIMIT, videoAuthorKey, withPublicAccountBadges } from '@/lib/v3/feed'
import { networksParam, type DiscoverFilterNetwork, type NetworkSelection } from '@/lib/v3/networkFilter'
import { DISCOVER_FEED_TTL_SECONDS, discoverFeedKey, organisationPosts, organisationPositions } from '@/lib/v3/discoverFeed'

function parseCached(raw: string | null): DiscoverFeedResponse | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as DiscoverFeedResponse | null
    return value && Array.isArray(value.posts) ? value : null
  } catch {
    return null
  }
}

/**
 * Personne : la base (`network.map_feed_authors`) ne rend alors que les comptes que tout le monde voit sur la carte,
 * jamais une relation. Et seules les clés des organisations servies lui sont demandées.
 */
const NOBODY = '00000000-0000-0000-0000-000000000000'

async function positionsOf(posts: readonly FeedNetworkPost[], idsByUri: ReadonlyMap<string, string>): Promise<FeedAuthorPositions | null> {
  try {
    const keyById = new Map<string, string>()
    for (const row of await pgVideoAuthorRepository.findPublicAccountsByIds([...new Set(idsByUri.values())])) {
      const key = videoAuthorKey(row)
      if (key) keyById.set(row.id, key)
    }
    const places = await graphMapService.searchAccounts(NOBODY, [...keyById.values()])
    return places ? organisationPositions(posts, idsByUri, keyById, places) : null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.logWarning('Service', 'discoverFeedService.read', `Organisation positions unavailable: ${message}`, 'anonymous')
    return null
  }
}

export const discoverFeedService = {
  /** `networks` : filtré par le service (son classement de la plateforme), comme dans l'app ; null : tout. */
  async read(networks: NetworkSelection<DiscoverFilterNetwork> = null): Promise<DiscoverFeedResponse> {
    const key = discoverFeedKey(networksParam(networks))
    const cached = parseCached(await redis.get(key).catch(() => null))
    if (cached) return cached

    const [result, hidden] = await Promise.all([
      feedApiRepository.fetchFeed({ limit: FEED_LIMIT, ...(networks ? { networks: [...networks] } : {}) }),
      communityCatalogService.hidden().catch(() => new Set<number>()),
    ])
    const { posts, idsByUri } = organisationPosts(result.posts, hidden)
    const [badges, positions] = await Promise.all([
      publicAccountBadgesOf('anonymous', { ids: [...new Set(idsByUri.values())] }, 'discoverFeedService.read'),
      positionsOf(posts, idsByUri),
    ])
    const response: DiscoverFeedResponse = { posts: withPublicAccountBadges(posts, idsByUri, badges), positions }
    await redis.set(key, JSON.stringify(response), DISCOVER_FEED_TTL_SECONDS).catch(() => undefined)
    return response
  },
}
