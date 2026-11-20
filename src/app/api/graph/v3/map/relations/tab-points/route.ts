import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { mapRelationsService } from '@/lib/services/mapRelationsService'
import { GRAPH_MAP_RELATION_TABS, type GraphMapRelationTabPointsResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/relations/tab-points?v=<version>&tab=followers|following|mutual|to_follow —
 * Desktop DK5 : l'onglet ouvert de Relations allume ses personnes sur la carte (06/11) — Vous
 * suit mes abonnés, Suivi mes abonnements, Lien mutuel les deux ; À suivre (09/11, 125) mes
 * contacts de la liste ET des blocs des réseaux non liés ; 20 000 points au plus
 * (MAP_RELATION_TAB_POINTS_MAX, passé au SQL), les plus gros degrés d'abord.
 * network.map_relation_points (123, SECURITY DEFINER), l'id de la session seulement : mes abonnés
 * et mes abonnements, même non visibles sur le graphe — en points ANONYMES ; jamais les relations de
 * relations.
 *
 * `points` à plat [x, y, community, f, …] (pas de 4, MAP_RELATION_TAB_POINT_STRIDE ; f = 1
 * retrouvé sur Bluesky / Mastodon, 0 sinon ; Lien mutuel, À suivre : la règle de Suivi), coordonnées du
 * graphe à 1e-5. Ni id ni nom. `truncated` : le plafond est atteint. La réponse porte la version
 * EN COURS (l'écran compare).
 *
 * `names` (124, 06/11 : à l'échelle Réseau, les relations de l'onglet portent leur nom) :
 * les MAP_RELATION_NAMES_MAX plus gros degrés de l'onglet qui ont une identité et un nom, et (128,
 * 10/11) qui ont consenti ou sont mutuels — un abonné seul ou un abonnement seul non consentant
 * reste un point sans nom, sans survol ni clic (network.map_relation_names), une entrée par identité, clé `i:<identité>` — jamais d'id X ;
 * le nom et la photo de la liste de Relations, ceux d'un membre = son identité (102). Lus en
 * parallèle des points, jamais bloquants : 124 absente ou en échec → `names: []`, les points sortent.
 *
 * À suivre sans 125 (la fonction refuse l'onglet, 22023) : `{ points: [], names: [] }` et un
 * avertissement au journal, pas une erreur ; les autres onglets ne changent pas.
 *
 * Authentifiée, `private, no-store`, pas de Redis (≈ 600 Ko par personne et par onglet, à
 * justifier par la mesure d'abord : voir mapRelationsService). Plafond 10 s (SET LOCAL
 * statement_timeout) → 503.
 *
 * 200 GraphMapRelationTabPointsResponse · 400 ERR_SRV_VALIDATION (version, `tab` manquant ou
 * inconnu, paramètre en trop) · 401 ERR_AUTH_REQUIRED · 429 (60 / 5 min) · 503 ERR_SRV_UNAVAILABLE
 * (plafond, 123 absente, aucune version) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/relations/tab-points'

const QuerySchema = z
  .object({
    v: z.string().regex(/^[1-9][0-9]{0,8}$/),
    tab: z.enum(GRAPH_MAP_RELATION_TABS),
  })
  .strict()

const NO_STORE = 'private, no-store'

async function tabPoints(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await mapRelationsService.tabPoints(session.user.id, params.data.tab)
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapRelationTabPointsResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read my relation tab points' })
    }
    return internalErrorResponse(error, 'Failed to read my relation tab points')
  }
}

export const GET = withValidation(
  z.object({}),
  tabPoints,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
