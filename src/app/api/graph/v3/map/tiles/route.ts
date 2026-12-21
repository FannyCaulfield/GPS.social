import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import { degreeCacheControl, versionedCacheControl } from '@/lib/services/graphVersionCache'
import { MAP_TILE_MAX_Z, MAP_TILE_MIN_Z } from '@/lib/repositories/graph/pg-graph-map-repository'
import { MAP_NODES_REVISION, type GraphMapTileResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/tiles?v=<version>&z=<niveau>&tx=<colonne>&ty=<ligne> — une tuile de
 * l'échelle Réseau de la carte v3 (C2) : x dans [tx, tx + 1) / 2^z, y dans [ty, ty + 1) / 2^z
 * (coordonnées du graphe), ses 8 000 plus gros degrés, à plat (x, y, community, degree). Publique :
 * ni id ni label de nœud. Index (x, y) : migration 073 (sans lui, la table entière est lue).
 *
 * `deg=bm` (facultatif) : le degré Bluesky + Mastodon (199), comme GET /api/graph/v3/map/base.
 *
 * z de 2 à 8 (2 : les comptes vus de loin, dès l'échelle des sous-communautés ou en mode expert) ; tx, ty de 0 à 2^z − 1. Version dans l'URL, gardée longtemps (navigateur 1 h, nginx
 * 7 jours), pas dans Redis ; demandée avec un autre `v` : la version en cours, en `no-store`. `r` =
 * MAP_NODES_REVISION (facultatif ; une autre révision : 400), comme GET /api/graph/v3/map/base.
 *
 * 200 GraphMapTileResponse · 400 ERR_SRV_VALIDATION · 429 (1 200 / 5 min par IP : un zoom lit
 * des dizaines de tuiles) · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/tiles'

const int = /^(0|[1-9][0-9]{0,3})$/
const QuerySchema = z.object({
  v: z.string().regex(/^[1-9][0-9]{0,8}$/),
  z: z.string().regex(int),
  tx: z.string().regex(int),
  ty: z.string().regex(int),
  r: z.literal(String(MAP_NODES_REVISION)).optional(),
  deg: z.literal('bm').optional(),
}).strict()

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=604800'

async function tiles(request: NextRequest) {
  try {
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const zoom = Number(params.data.z)
    const tx = Number(params.data.tx)
    const ty = Number(params.data.ty)
    const side = 2 ** zoom
    if (zoom < MAP_TILE_MIN_Z || zoom > MAP_TILE_MAX_Z || tx >= side || ty >= side) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Tile out of range')
    }
    const degree = params.data.deg ?? 'twitter'
    const response = await graphMapService.tile(zoom, tx, ty, degree)
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapTileResponse, {
      headers: { 'Cache-Control': degreeCacheControl(degree, response.degree, versionedCacheControl(params.data.v, response.version.id, CACHE_CONTROL)) },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read graph map tile' })
    }
    return internalErrorResponse(error, 'Failed to read graph map tile')
  }
}

export const GET = withPublicValidation(
  z.object({}),
  tiles,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
)
