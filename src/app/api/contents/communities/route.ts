import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedService } from '@/lib/services/feedService'

/**
 * GET /api/contents/communities — les pastilles de l'écran Feeds (F6).
 *
 * 200 { mine: number | null, communities: [{ id, mine }] } (FeedCommunitiesResponse) : les
 *     communautés de la version en cours du graphe (le catalogue, `graph.communities`, C6), la
 *     mienne d'abord, puis les autres par numéro. Aucun numéro n'est codé ici. L'écran prend nom
 *     et couleur dans le même catalogue (`useCommunities`, src/lib/v3/communities.ts).
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (60 / 5 min) · 500 · 503
 */
async function handler(_request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    return NextResponse.json(await feedService.listCommunities(session.user.id))
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/contents/communities', err, session?.user?.id || 'unknown', {
      context: 'Failed to list communities',
    })
    return internalErrorResponse(error, 'Failed to list communities')
  }
}

export const GET = withValidation(
  z.object({}),
  handler,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
