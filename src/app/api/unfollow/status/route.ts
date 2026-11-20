import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { unfollowJobService } from '@/lib/services/unfollowJobService'

/**
 * GET /api/unfollow/status[?jobId=<uuid>] — l'état d'un job « Ne plus suivre », en secours du SSE
 * `unfollowJob` (SSE coupé, onglet revenu au premier plan, rechargement).
 *
 * 200 { job: UnfollowJobView } — sans `jobId` : le dernier job de la personne, ou { job: null }
 * 404 ERR_JOB_NOT_FOUND — `jobId` inconnu, ou job d'une autre personne (même réponse)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 500 · 503
 *
 * Lecture seule, elle répond même quand la file est fermée (UNFOLLOW_ENABLED).
 */
const ROUTE = 'GET /api/unfollow/status'

const QuerySchema = z.object({
  jobId: z.string().uuid().optional(),
}).strict()

async function getUnfollowStatus(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const job = await unfollowJobService.getStatus(session.user.id, query.data.jobId ?? null)
    return NextResponse.json({ job })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read unfollow job status' })
    }
    return internalErrorResponse(error, 'Failed to fetch unfollow job status')
  }
}

export const GET = withValidation(
  z.object({}),
  getUnfollowStatus,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    skipRateLimit: true, // comme follow-jobs/status : relue toutes les quelques secondes pendant un retrait
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
