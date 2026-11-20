import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { relationsCountsService } from '@/lib/services/relationsCountsService'

/**
 * GET /api/stats/relations — « Mes relations (133/332) », titre de l'écran Relations v3.
 *
 * 200 { reconnected, reconnectable } (RelationsCounts) : reconnexions effectives / possibles au
 * maximum, même univers que l'onglet À suivre (archive X). Décisions du 29/09/2026.
 * Calcul : network.my_relations_counts (migration 047), plafonné à 10 s → 503
 * ERR_SRV_UNAVAILABLE au-delà. Cache Redis 10 min (voir relationsCountsService).
 * Distinct de GET /api/stats et du SSE `stats:user`, que l'ancien front lit.
 */
const QuerySchema = z.object({}).strict()

async function getRelationsCounts(_request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const counts = await relationsCountsService.getCounts(session.user.id)
    return NextResponse.json(counts)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/stats/relations', err, session?.user?.id || 'unknown', {
      context: 'Failed to compute relations counts',
    })
    return internalErrorResponse(error, 'Failed to fetch relations counts')
  }
}

export const GET = withValidation(
  z.object({}),
  getRelationsCounts,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
