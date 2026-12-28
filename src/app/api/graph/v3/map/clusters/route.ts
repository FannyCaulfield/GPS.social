import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import { clusterDiscsMissing, versionedCacheControl } from '@/lib/services/graphVersionCache'
import { MAP_CLUSTERS_REVISION, type GraphMapClustersResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/clusters?v=<version> — l'échelle Clusters de la carte v3 (C5) : les
 * sous-communautés de la version en cours (clé `C.k`, communauté, taille, centre, rayon, bruit
 * dessiné chez elle). Publique : des agrégats, ni id ni
 * label de nœud. Les noms des sous-communautés n'y sont pas : ils viennent du catalogue (layout de
 * l'app), qui se corrige en une heure.
 *
 * `v` = `graph.versions.id` (comme GET /api/graph/v3/communities), `r` = la révision de la
 * géométrie (MAP_CLUSTERS_REVISION ; une autre révision : 400) : réponse gardée longtemps
 * (navigateur 1 h, nginx 7 jours) ; une page restée sur une ancienne version reçoit la version en
 * cours, qui dit son numéro, en `no-store`. Une version sans sous-communautés (le 03/11) : `clusters` vide. Aucun
 * disque du calcul en base (085) : gardée 5 minutes seulement ; quelques disques estimés (des
 * sous-communautés sans nom) : gardée comme les autres.
 *
 * 200 GraphMapClustersResponse · 400 ERR_SRV_VALIDATION · 429 (120 / 5 min par IP)
 * 503 ERR_SRV_UNAVAILABLE (au-delà de 10 s, aucune version en cours) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/clusters'

const QuerySchema = z.object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/), r: z.literal(String(MAP_CLUSTERS_REVISION)) }).strict()

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=604800'
const ESTIMATED_CACHE_CONTROL = 'public, max-age=300, s-maxage=300'

async function clusters(request: NextRequest) {
  try {
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await graphMapService.clusters()
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapClustersResponse, {
      headers: {
        'Cache-Control': versionedCacheControl(
          request.nextUrl.searchParams.get('v'),
          response.version.id,
          clusterDiscsMissing(response) ? ESTIMATED_CACHE_CONTROL : CACHE_CONTROL,
        ),
      },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read graph map clusters' })
    }
    return internalErrorResponse(error, 'Failed to read graph map clusters')
  }
}

export const GET = withPublicValidation(
  z.object({}),
  clusters,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
)
