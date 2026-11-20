import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { discoverService } from '@/lib/services/discoverService'
import type { DiscoverCardsResponse } from '@/lib/types/discover'
import { DISCOVER_PUBLIC_CACHE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/cards — la vue Liste de la carte sans compte (« Explorer incognito ») : une
 * carte par communauté de la version en cours, **triée par taille** (la règle d'un membre sans
 * réseau, C4), avec ses comptes influents (142). Ni part de mon réseau, ni rang, ni post.
 *
 * 200 { version: { id }, cards: [{ community, size, influencers }] } (DiscoverCardsResponse)
 * 400 ERR_SRV_VALIDATION (paramètre inconnu) · 429 ERR_SRV_RATE_LIMITED (30 / 5 min par IP)
 * 503 ERR_SRV_UNAVAILABLE (aucune version en cours) · 500 ERR_SRV_INTERNAL
 * Cache public court (2 min au CDN, 5 min dans Redis), `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/cards'

const QuerySchema = z.object({}).strict()

async function cards(request: NextRequest) {
  try {
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await discoverService.cards()
    return NextResponse.json(response satisfies DiscoverCardsResponse, {
      headers: { 'Cache-Control': DISCOVER_PUBLIC_CACHE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read public community cards' })
    }
    return internalErrorResponse(error, 'Failed to read public community cards')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  cards,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
