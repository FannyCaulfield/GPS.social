import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import type { GraphMapNamesResponse } from '@/lib/types/graphMap'
import { DISCOVER_PUBLIC_CACHE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/names?v=<version> — les noms de la carte sans compte (« Explorer incognito »,
 * `/discover`) : la MÊME réponse que GET /api/graph/v3/map/names, qui ne dépend pas du membre
 * (network.map_names, 074 : « Visibilité sur le graphe » et personnes morales, consentement relu à
 * chaque appel ; nom et photo d'un membre = son identité). Seules sortent les clés `i:` / `x:`.
 *
 * Publique, par IP. Cache public court (16/11 : un retrait de « Visibilité sur le graphe »
 * doit s'appliquer vite) : 2 min au CDN, plus les 5 min de Redis du service — 7 min au plus.
 * `X-Robots-Tag: noindex` sur toute réponse.
 *
 * 200 GraphMapNamesResponse · 400 ERR_SRV_VALIDATION · 429 ERR_SRV_RATE_LIMITED (60 / 5 min par IP)
 * 503 ERR_SRV_UNAVAILABLE (aucune version, délai dépassé) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/discover/names'

const QuerySchema = z.object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/) }).strict()

async function names(request: NextRequest) {
  try {
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await graphMapService.names()
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapNamesResponse, {
      headers: { 'Cache-Control': DISCOVER_PUBLIC_CACHE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read public map names' })
    }
    return internalErrorResponse(error, 'Failed to read public map names')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  names,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
