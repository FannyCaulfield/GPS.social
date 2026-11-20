import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import type { GraphMapNamesResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/names?v=<version> — les noms de la carte v3 (C2) : les personnes que la
 * recherche montre (064 : « Visibilité sur le graphe » et personnes morales, 15/10), à leur
 * nœud, avec la clé de leur carte de profil (`i:<identité>` / `x:<id X>`), les 4 000 plus gros
 * degrés. network.map_names (074) relit le consentement à chaque appel.
 *
 * Authentifiée (la carte est dans l'app). `no-store` : jamais dans un cache HTTP (navigateur,
 * nginx) ; 5 minutes dans Redis — un retrait de consentement disparaît en 5 minutes au plus
 * (14/10).
 *
 * 200 GraphMapNamesResponse · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED
 * 429 (60 / 5 min) · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/names'

const QuerySchema = z.object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/) }).strict()

const NO_STORE = 'private, no-store'

async function names(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await graphMapService.names()
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapNamesResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read graph map names' })
    }
    return internalErrorResponse(error, 'Failed to read graph map names')
  }
}

export const GET = withValidation(
  z.object({}),
  names,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
