import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { FeedApiError } from '@/lib/repositories/content/feed-api-repository'
import { discoverFeedService } from '@/lib/services/discoverFeedService'
import { DISCOVER_FILTER_NETWORKS, NETWORKS_PARAM_PATTERN, parseNetworksParam } from '@/lib/v3/networkFilter'
import { DISCOVER_NO_STORE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/feed — le feed de la carte sans compte (« Explorer incognito ») : le Global, **seuls les
 * posts des organisations** (personnes morales). Le filtre est fait ici, côté serveur (`discoverFeed.ts`) :
 * aucun post d'une personne ne sort, ni par une citation, ni par l'avant-goût des réponses. Aucune session
 * lue, aucun état de membre (♡, ↻, signet) ; la route connectée (`/api/contents/feed`) ne change pas.
 *
 * `networks=bluesky` ou `networks=mastodon` (filtrer par plateforme, 22/12) : filtré par le service, comme dans
 * l'app ; absent ou les deux : tout.
 * 200 { posts: FeedNetworkPost[], positions } (DiscoverFeedResponse), dans l'ordre du Global ; vide : aucun post
 * d'organisation dans le Global du moment. `positions` : la place sur la carte de ces organisations, null si illisible.
 * 400 ERR_SRV_VALIDATION (autre paramètre, autre plateforme) · 429 ERR_SRV_RATE_LIMITED (60 / 5 min par IP)
 * 503 ERR_FEED_SERVICE_UNAVAILABLE · 503 ERR_FEED_FILTER_UNAVAILABLE (le service n'applique pas le filtre) · 500 ERR_SRV_INTERNAL
 * `private, no-store` (gardée 1 min dans Redis, pas chez le visiteur), `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/feed'

const QuerySchema = z.object({ networks: z.string().regex(NETWORKS_PARAM_PATTERN).optional() }).strict()

async function feed(request: NextRequest) {
  try {
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const networks = query.success ? parseNetworksParam(query.data.networks, DISCOVER_FILTER_NETWORKS) : 'invalid'
    if (networks === 'invalid') {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    return NextResponse.json(await discoverFeedService.read(networks), { headers: { 'Cache-Control': DISCOVER_NO_STORE } })
  } catch (error) {
    if (error instanceof FeedApiError) {
      if (error.kind === 'unavailable') {
        return apiError(503, 'ERR_FEED_SERVICE_UNAVAILABLE', 'Feed service unavailable')
      }
      if (error.kind === 'filter_unsupported') {
        return apiError(503, 'ERR_FEED_FILTER_UNAVAILABLE', 'Feed service cannot apply this filter yet')
      }
      // Variable absente, Bearer refusé, appel refusé : rien que le visiteur puisse faire.
      logger.logError('API', ROUTE, error, 'anonymous', { kind: error.kind })
      return apiError(500, 'ERR_SRV_INTERNAL', 'Feed service misconfigured')
    }
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to fetch public feed' })
    }
    return internalErrorResponse(error, 'Failed to fetch public feed')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  feed,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
