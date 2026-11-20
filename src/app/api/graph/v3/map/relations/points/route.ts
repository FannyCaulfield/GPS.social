import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { mapRelationsService } from '@/lib/services/mapRelationsService'
import { GRAPH_MAP_RELATION_TABS, type GraphMapRelationPointsResponse } from '@/lib/types/graphMap'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'

/**
 * GET /api/graph/v3/map/relations/points?v=<version>&community=<n>[&sub=<C.k>][&tab=] — Desktop DK5 : les
 * points de la modale « Vos relations dans <nom> » (06/11). `tab` (129, 10/11 : la modale
 * suit l'onglet ouvert) : following | mutual | to_follow → network.map_relation_bubble_points, les
 * personnes de l'onglet dans la bulle ; absent ou followers : ce qui suit (122). TOUS mes abonnés de la
 * communauté (ou de la sous-communauté) présents dans la version en cours, sans plafond : un nœud = un point, le même univers que la part (046 / 084) ;
 * network.map_follower_points (122, SECURITY DEFINER), l'id de la session seulement.
 *
 * `points` à plat [x, y, f, …] (f = 1 retrouvé sur Bluesky / Mastodon, 0 sinon), coordonnées du
 * graphe à 1e-5 : la réponse reste légère jusqu'à ≈ 41 000 points. Ni id ni nom.
 *
 * `community` : une communauté du catalogue de la version en cours ; `sub` : une de ses
 * sous-communautés dans la version (nommée ou non). La réponse porte la version EN COURS
 * (l'écran compare).
 *
 * Authentifiée, `private, no-store`, pas de Redis (les points changent avec mes abonnés ; voir
 * mapRelationsService). Plafond 10 s (SET LOCAL statement_timeout) → 503.
 *
 * 200 GraphMapRelationPointsResponse · 400 ERR_SRV_VALIDATION (paramètres, communauté hors
 * catalogue, sous-communauté hors de la communauté ou de la version) · 401 ERR_AUTH_REQUIRED
 * 429 (60 / 5 min) · 503 ERR_SRV_UNAVAILABLE (plafond, 122 absente, catalogue illisible, aucune
 * version) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/relations/points'

const QuerySchema = z
  .object({
    v: z.string().regex(/^[1-9][0-9]{0,8}$/),
    // Chiffres seulement (pas de « 1e1 » ni de « » vide).
    community: z.string().regex(/^[0-9]{1,4}$/),
    sub: z.string().regex(SUB_COMMUNITY_KEY_PATTERN).optional(),
    // 129 (10/11) : l'onglet ouvert de Relations ; sans lui, Vous suit.
    tab: z.enum(GRAPH_MAP_RELATION_TABS).optional(),
  })
  .strict()

const NO_STORE = 'private, no-store'

async function points(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await mapRelationsService.points(
      session.user.id,
      Number(params.data.community),
      params.data.sub ?? null,
      params.data.tab ?? 'followers',
    )
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapRelationPointsResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read my follower points' })
    }
    return internalErrorResponse(error, 'Failed to read my follower points')
  }
}

export const GET = withValidation(
  z.object({}),
  points,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
