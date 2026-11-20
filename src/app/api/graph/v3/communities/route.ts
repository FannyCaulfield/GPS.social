import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import { versionedCacheControl } from '@/lib/services/graphVersionCache'
import { MAP_COMMUNITIES_REVISION, type GraphMapCommunitiesResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/communities?v=<version> — l'échelle Carte de la carte v3 : une ligne par
 * communauté de la version en cours du graphe (numéro, taille, centroïde, étalement), aucun nœud.
 * Publique : des agrégats, ni id ni label de nœud.
 *
 * `v` = `graph.versions.id` de la version en cours, donné par la page (graphMapService) : la
 * version est dans l'URL, la réponse se garde longtemps (navigateur 1 h, nginx 7 jours) et une
 * nouvelle version a une autre URL. Une page restée ouverte pendant un changement de version
 * envoie l'ancien numéro : elle reçoit la version en cours, qui dit son numéro, en `no-store`
 * (`versionedCacheControl` : seule l'URL de la version servie se garde).
 *
 * `r` = la révision du centre (MAP_COMMUNITIES_REVISION ; 2 : le barycentre des sous-communautés,
 * 03/11) : une nouvelle URL, que nginx n'a pas gardée avec l'ancien centre. Facultative : une page
 * chargée avant le changement (sans `r`) reçoit le nouveau centre plutôt qu'un 400 ; une autre
 * révision : 400.
 *
 * 200 GraphMapCommunitiesResponse
 * 400 ERR_SRV_VALIDATION : `v` absent ou pas un entier, `r` d'une autre révision, paramètre inconnu.
 * 429 (120 / 5 min par IP) · 503 ERR_SRV_UNAVAILABLE (GROUP BY au-delà de 10 s, base injoignable,
 * aucune version en cours) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/communities'

const QuerySchema = z
  .object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/), r: z.literal(String(MAP_COMMUNITIES_REVISION)).optional() })
  .strict()

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=604800'

async function communities(request: NextRequest) {
  try {
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const response = await graphMapService.communities()
    if (!response) {
      // 071 appliquée mais aucune version en cours : rien à montrer, et rien à garder en cache.
      return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    }
    return NextResponse.json(response satisfies GraphMapCommunitiesResponse, {
      headers: { 'Cache-Control': versionedCacheControl(request.nextUrl.searchParams.get('v'), response.version.id, CACHE_CONTROL) },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read graph communities' })
    }
    return internalErrorResponse(error, 'Failed to read graph communities')
  }
}

export const GET = withPublicValidation(
  z.object({}),
  communities,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
)
