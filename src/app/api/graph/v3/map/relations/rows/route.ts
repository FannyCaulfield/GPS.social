import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { myNetworkService } from '@/lib/services/myNetworkService'
import { GRAPH_MAP_RELATION_TABS, type GraphMapRelationRowsResponse } from '@/lib/types/graphMap'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'

/**
 * GET /api/graph/v3/map/relations/rows?v=<version>&community=<n>[&sub=<C.k>][&tab=] — les premières
 * lignes de la modale « Vos relations dans <nom> » de la carte de Relations (desktop). Règle
 * (10/11) : une relation seule qui n'a pas consenti est un point anonyme — son nom ne paraît nulle part
 * sur la carte, la modale comprise. Les lignes : les personnes de l'onglet ouvert (`tab`, Vous suit
 * par défaut ; 10/11 : la modale suit l'onglet) dans la communauté (ou la sous-communauté) qui
 * ont consenti (montrables `graph` / `legal`) ou qui sont mutuelles, les plus influentes d'abord, 4 au
 * plus — le filtre est en base (network.map_relation_bubble_rows, 129). « Voir les N dans le panneau
 * → » (Vous suit seulement) ouvre la liste Vous suit filtrée (GET /api/my_network), qui ne change pas.
 *
 * `community` : une communauté du catalogue de la version en cours ; `sub` : une de ses
 * sous-communautés dans la version (400 sinon). La réponse porte la version EN COURS.
 *
 * Authentifiée, `private, no-store`, pas de Redis. Plafond 8 s (SET LOCAL statement_timeout) → 503.
 *
 * 200 GraphMapRelationRowsResponse · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (60 / 5 min)
 * · 503 ERR_SRV_UNAVAILABLE (plafond, 129 absente, catalogue illisible, aucune version) · 500
 */
const ROUTE = 'GET /api/graph/v3/map/relations/rows'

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

async function rows(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await myNetworkService.getMapModalRows(
      session.user.id,
      params.data.tab ?? 'followers',
      Number(params.data.community),
      params.data.sub ?? null,
    )
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapRelationRowsResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read the relations modal rows' })
    }
    return internalErrorResponse(error, 'Failed to read the relations modal rows')
  }
}

export const GET = withValidation(
  z.object({}),
  rows,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
