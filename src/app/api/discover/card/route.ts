import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import { discoverService } from '@/lib/services/discoverService'
import { graphMapService } from '@/lib/services/graphMapService'
import type { DiscoverCardResponse } from '@/lib/types/discover'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'
import { DISCOVER_PUBLIC_CACHE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/card?community=<C>[&sub=<C.k>] — la fiche publique d'une communauté ou d'une
 * sous-communauté (« Explorer incognito », `/discover`) : taille et comptes influents (142,
 * network.public_top_accounts : les personnes que la carte nomme, par nombre de membres qui les
 * suivent). Ni part de mon réseau, ni post, ni bouton de suivi : rien qui dépende d'un membre.
 *
 * 200 { community, sub?, size, influencers } (DiscoverCardResponse) — `influencers` : 8 au plus,
 * `[]` si la lecture échoue ou si 142 manque (jamais d'erreur pour ce bloc).
 * 400 ERR_SRV_VALIDATION : `community` hors du catalogue de la version en cours, `sub` hors des
 *   sous-communautés de cette communauté, paramètre inconnu.
 * 429 ERR_SRV_RATE_LIMITED (120 / 5 min par IP) · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 * Cache public court (2 min au CDN, 5 min dans Redis), `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/card'

const QuerySchema = z.object({ community: z.string().regex(/^[0-9]{1,4}$/), sub: z.string().regex(SUB_COMMUNITY_KEY_PATTERN).optional() }).strict()

async function card(request: NextRequest) {
  try {
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const community = params.success ? Number(params.data.community) : null
    if (community === null || !(await communityCatalogService.has(community))) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const headers = { 'Cache-Control': DISCOVER_PUBLIC_CACHE }

    const sub = params.success ? params.data.sub : undefined
    if (sub !== undefined) {
      const cluster = sub.split('.')[0] === String(community)
        ? (await graphMapService.clusters().catch(() => null))?.clusters.find((c) => c.key === sub && c.community === community)
        : undefined
      if (!cluster) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
      const response = await discoverService.subCard(community, sub, cluster.size)
      return NextResponse.json(response satisfies DiscoverCardResponse, { headers })
    }

    const response = await discoverService.card(community)
    return NextResponse.json(response satisfies DiscoverCardResponse, { headers })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read public community card' })
    }
    return internalErrorResponse(error, 'Failed to read public community card')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  card,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
