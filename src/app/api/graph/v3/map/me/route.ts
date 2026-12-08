import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import type { GraphMapMeResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/me?v=<version> — ma position et mes relations sur la carte v3 (C2).
 *
 * - position : mon nœud X ; sinon (132, 10/11) l'abonnement le plus central de ma sous-communauté
 *   majoritaire dans ma communauté majoritaire — « Vous » sur un vrai compte de ma communauté,
 *   jamais entre deux ; `source: 'median'` garde son nom ; null si aucun abonnement n'est dans le
 *   graphe (carte sans « Vous ») ;
 * - relations : mes abonnements placés (archive X + synchros Bluesky / Mastodon rapprochées par
 *   identité), à plat (x, y, community, found) ; found = retrouvé sur Bluesky / Mastodon
 *   (15/10) ; ni id ni nom. network.map_me (074, SECURITY DEFINER), l'id de la session seulement.
 * - sub (04/12) : la sous-communauté de mon nœud X, seulement avec `source: node` (la carte
 *   « Vous êtes ici ») ; relue à chaque appel, hors de Redis.
 *
 * Données personnelles : authentifiée, `no-store` (jamais dans un cache HTTP), 30 minutes dans
 * Redis par personne, par règle et par empreinte des jobs (`graph:map:me:<version>:r3:<user>:<empreinte>`, 185).
 *
 * 200 GraphMapMeResponse · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED
 * 429 (60 / 5 min) · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/me'

const QuerySchema = z.object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/) }).strict()

const NO_STORE = 'private, no-store'

async function me(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await graphMapService.me(session.user.id)
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapMeResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read my map position' })
    }
    return internalErrorResponse(error, 'Failed to read my map position')
  }
}

export const GET = withValidation(
  z.object({}),
  me,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
