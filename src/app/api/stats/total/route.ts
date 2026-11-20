import { NextRequest, NextResponse } from 'next/server'
import { StatsService } from '@/lib/services/statsServices'
import { pgStatsRepository } from '@/lib/repositories/cache/pg-stats-repository'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { z } from 'zod'
import { StatsQueryParamsSchema } from '@/lib/validation/schemas'
import { apiError, internalErrorResponse } from '@/lib/api-errors'

// Endpoint GET refactorisé avec le middleware de validation
export const GET = withValidation(
  // Schéma vide car pas de données à valider pour GET
  z.object({}),
  async (request: NextRequest, data: {}, session) => {
    try {
      if (!session) {
        return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized')
      }

      const statsService = new StatsService(pgStatsRepository)

      const stats = await statsService.getGlobalStatsWithNewRelations()

      logger.logInfo('API', 'GET /api/stats/total', 'Retrieved global stats', session.user?.id || 'anonymous', {
        context: 'Global stats retrieved',
      })

      return NextResponse.json(stats)
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))

      logger.logError('API', 'GET /api/stats/total', err, session?.user?.id || 'anonymous', {
        context: 'Failed to retrieve global stats',
      })

      return internalErrorResponse(error, 'Internal Server Error')
    }
  },
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de données à valider pour GET
    skipRateLimit: true,
    validateQueryParams: true, // Activer explicitement la validation des paramètres d'URL
    queryParamsSchema: StatsQueryParamsSchema,
  }
);