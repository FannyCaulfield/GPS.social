import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedService } from '@/lib/services/feedService'
import type { ViewerCommunityResponse } from '@/lib/types/feed'

/**
 * GET /api/contents/community — ma communauté dans le graphe (F6).
 *
 * 200 { community: number | null } — le numéro de ma communauté dans la version en cours du graphe
 *     (`graph.graph_current`, C6) : compte X lié,
 *     sinon identité du compte Bluesky, sinon du compte Mastodon (les chemins du worker). `null`
 *     sans pont vers le graphe : pas de pastille punaisée. Cache Redis 10 min, par version.
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (60 / 5 min) · 500 · 503
 */
async function handler(_request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const community = await feedService.getViewerCommunity(session.user.id)
    return NextResponse.json({ community } satisfies ViewerCommunityResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/contents/community', err, session?.user?.id || 'unknown', {
      context: 'Failed to resolve viewer community',
    })
    return internalErrorResponse(error, 'Failed to resolve community')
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
