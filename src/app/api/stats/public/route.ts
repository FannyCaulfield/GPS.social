import { NextRequest, NextResponse } from 'next/server'
import { StatsService } from '@/lib/services/statsServices'
import { pgStatsRepository } from '@/lib/repositories/cache/pg-stats-repository'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { z } from 'zod'
import { internalErrorResponse } from '@/lib/api-errors'

export const dynamic = 'force-dynamic';
export const revalidate = 300; // Cache for 5 minutes

/**
 * Public endpoint for global stats - no authentication required.
 * Returns aggregated platform statistics for the discover page.
 */
export const GET = withPublicValidation(
  z.object({}),
  async (request: NextRequest) => {
    try {
      const statsService = new StatsService(pgStatsRepository)
      const stats = await statsService.getGlobalStatsWithCommunities()

      logger.logInfo('API', 'GET /api/stats/public', 'Retrieved public global stats', 'anonymous', {
        context: 'Public global stats retrieved',
      })

      return NextResponse.json({
        success: true,
        stats: {
          users: stats.users,
          connections: stats.connections,
          // Omis quand le nombre est inconnu (colonne absente de la base), jamais un faux 0.
          ...(stats.communities ? { communities: stats.communities } : {}),
          updated_at: stats.updated_at,
        }
      })
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))

      logger.logError('API', 'GET /api/stats/public', err, 'anonymous', {
        context: 'Failed to retrieve public global stats',
      })

      return internalErrorResponse(error, 'Internal Server Error')
    }
  },
  {
    applySecurityChecks: false,
    // TEMPORAIRE (2026-09-18, tests de la Landing v3) : rate limit coupé. Sans entrée dédiée dans
    // rate-limit.ts, la route prenait la limite par défaut (10 requêtes / 5 min), vite atteinte en
    // rechargeant depuis plusieurs appareils derrière la même IP — et la Landing masque alors son
    // bloc Stats. À REMETTRE à false avant la prod, avec une entrée '/api/stats/public' plus large.
    skipRateLimit: true,
  }
);
