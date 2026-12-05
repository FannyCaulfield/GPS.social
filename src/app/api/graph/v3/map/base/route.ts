import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import { versionedCacheControl } from '@/lib/services/graphVersionCache'
import { MAP_NODES_REVISION, type GraphMapBaseResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/base?v=<version> — le fond de l'échelle Réseau de la carte v3 (C2) : les
 * 8 000 plus gros degrés de la version en cours, à plat (x, y, community, degree). Publique : ni
 * id ni label de nœud, rien qui dise qui est où.
 *
 * `v` = `graph.versions.id` (comme GET /api/graph/v3/communities) : réponse gardée longtemps
 * (navigateur 1 h, nginx 7 jours) ; une page restée sur une ancienne version reçoit la version en
 * cours, qui dit son numéro, en `no-store`. `r` = MAP_NODES_REVISION (facultatif ; une autre révision :
 * 400) : une nouvelle URL quand les points changent (sans les communautés masquées, 05/12).
 *
 * 200 GraphMapBaseResponse · 400 ERR_SRV_VALIDATION · 429 (120 / 5 min par IP)
 * 503 ERR_SRV_UNAVAILABLE (au-delà de 10 s, aucune version en cours) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/base'

const QuerySchema = z
  .object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/), r: z.literal(String(MAP_NODES_REVISION)).optional() })
  .strict()

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=604800'

async function base(request: NextRequest) {
  try {
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await graphMapService.base()
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapBaseResponse, {
      headers: { 'Cache-Control': versionedCacheControl(request.nextUrl.searchParams.get('v'), response.version.id, CACHE_CONTROL) },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read graph map base' })
    }
    return internalErrorResponse(error, 'Failed to read graph map base')
  }
}

export const GET = withPublicValidation(
  z.object({}),
  base,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
)
