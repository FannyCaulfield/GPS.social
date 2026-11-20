import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { followJobService } from '@/lib/services/followJobService'

/**
 * GET /api/follow-jobs/status[?jobId=<uuid>] — l'état du job de follow, pour relire la sheet
 * « C'est fait ! » après un rechargement (l'état courant arrive sinon par le SSE `followJob`).
 *
 * 200 { job: FollowJobView } — sans `jobId` : le dernier job de la personne, ou { job: null }
 * 404 ERR_JOB_NOT_FOUND — `jobId` inconnu, ou job d'une autre personne (même réponse)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 500 · 503
 *
 * Le détail d'un échec reste dans les journaux du worker : la réponse ne porte qu'un code.
 * Lecture seule, elle répond même quand la file est fermée (FOLLOW_JOBS_ENABLED).
 */
const ROUTE = 'GET /api/follow-jobs/status'

const QuerySchema = z.object({
  jobId: z.string().uuid().optional(),
}).strict()

async function getFollowJobStatus(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const job = await followJobService.getStatus(session.user.id, query.data.jobId ?? null)
    return NextResponse.json({ job })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read follow job status' })
    }
    return internalErrorResponse(error, 'Failed to fetch follow job status')
  }
}

export const GET = withValidation(
  z.object({}),
  getFollowJobStatus,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    skipRateLimit: true, // comme import-status : la sheet peut l'interroger toutes les quelques secondes
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
