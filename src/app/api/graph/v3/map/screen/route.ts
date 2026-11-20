import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import { consumeMapScreenQuota } from '@/lib/services/searchQuota'
import type { GraphMapScreenResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/screen?v=<version>&x0=&x1=&y0=&y1= — le « @ » de la carte v3 (C3,
 * 15/10) : les personnes suivables par moi dont le nœud est dans la fenêtre (ce qui est à l'écran),
 * en coordonnées du GRAPHE.
 *
 * - qui : les montrables aux niveaux `graph` et `legal` (064) — les mêmes que les noms de la carte,
 *   jamais un compte anonyme sur le graphe — avec un compte Bluesky ou Mastodon suivable sur un
 *   réseau que j'ai lié, ni déjà suivi, ni moi (network.map_screen_accounts, 075) ;
 * - combien : 100 au plus — les 50 plus gros degrés de la fenêtre et 50 tirés au hasard parmi les
 *   autres, à chaque appel ; `total` = les suivables de la fenêtre avant la coupe ;
 * - quota : 30 appels par jour et par personne (minuit UTC), chaque appel valide compte.
 *
 * Données personnelles (mes statuts de suivi) : authentifiée, `no-store`, jamais dans Redis.
 *
 * 200 GraphMapScreenResponse · 400 ERR_SRV_VALIDATION (paramètre absent, fenêtre vide ou hors
 * bornes) · 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (30 / 5 min)
 * 429 ERR_MAP_SCREEN_QUOTA { retryAfter } · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/screen'

/** Une coordonnée : un décimal signé, sans exposant (pas de `e`, ni `=`, ni `--` dans l'URL). */
const COORDINATE = z.string().regex(/^-?[0-9]{1,2}(\.[0-9]{1,9})?$/).transform(Number)

/** La fenêtre peut déborder du carré [0, 1]² (bord de la carte), pas au-delà d'une demi-unité. */
const WINDOW_MIN = -0.5
const WINDOW_MAX = 1.5

const QuerySchema = z.object({
  v: z.string().regex(/^[1-9][0-9]{0,8}$/),
  x0: COORDINATE,
  x1: COORDINATE,
  y0: COORDINATE,
  y1: COORDINATE,
}).strict().refine(
  (q) => [q.x0, q.x1, q.y0, q.y1].every((n) => n >= WINDOW_MIN && n <= WINDOW_MAX) && q.x0 < q.x1 && q.y0 < q.y1,
)

const NO_STORE = 'private, no-store'

async function screen(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const quota = await consumeMapScreenQuota(session.user.id)
    if (!quota.allowed) {
      return apiError(429, 'ERR_MAP_SCREEN_QUOTA', 'Daily map screen selection quota reached', { retryAfter: quota.retryAfter })
    }

    const { x0, x1, y0, y1 } = params.data
    const response = await graphMapService.screen(session.user.id, { minX: x0, maxX: x1, minY: y0, maxY: y1 })
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapScreenResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read map screen accounts' })
    }
    return internalErrorResponse(error, 'Failed to read map screen accounts')
  }
}

export const GET = withValidation(
  z.object({}),
  screen,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
