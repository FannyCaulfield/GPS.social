import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { pgImportJobsRepository } from '@/lib/repositories/jobs/pg-import-jobs-repository'
import { readCachedImportJob, shapeCachedImportJob, shapeDbImportJob } from '@/lib/services/importStatusService'

/**
 * GET /api/import-status[?since=<ISO>][&jobType=large_file_import|linkedin_archive_import|direct_import]
 *
 * Le dernier import d'archive de la personne connectée, pour reprendre l'écran d'attente
 * quand le front a perdu le jobId (onglet fermé). Une fois le job retrouvé, la lecture est
 * celle de `/api/import-status/[jobId]` : Redis d'abord, la base ensuite, même forme.
 *
 * 200 { job: { jobId, jobType, createdAt, ...forme de [jobId] } } — ou { job: null } s'il n'y en a aucun.
 */
const ROUTE = 'GET /api/import-status'

const QuerySchema = z.object({
  // Ignore les jobs créés avant cette date.
  since: z.string().datetime({ offset: true }).optional(),
  // Seulement ce type de job : la page d'import v3 suit l'archive X et l'archive LinkedIn à part.
  jobType: z.enum(['large_file_import', 'direct_import', 'linkedin_archive_import']).optional(),
}).strict()

async function getLatestImportStatus(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      logger.logWarning('API', ROUTE, 'Unauthorized access attempt')
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    const userId: string = session.user.id

    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const row = await pgImportJobsRepository.getLatestJobForUser(userId, query.data.since, query.data.jobType)
    if (!row) {
      return NextResponse.json({ job: null })
    }

    let cached: any | null = null
    try {
      cached = await readCachedImportJob(row.id)
    } catch (redisError) {
      logger.logWarning('API', ROUTE, 'Redis unavailable, fallback to DB', userId, {
        jobId: row.id,
        error: redisError instanceof Error ? redisError.message : 'Unknown Redis error',
      })
    }

    // La ligne vient d'être lue pour cette personne : une entrée Redis qui en nomme une autre
    // est incohérente, on s'en tient à la base.
    if (cached && cached.user_id !== userId) {
      logger.logWarning('API', ROUTE, 'Cached job owner mismatch, fallback to DB', userId, { jobId: row.id })
      cached = null
    }

    // L'entrée Redis du worker ne porte un statut qu'en fin de job, et un échec constaté hors
    // du worker (tentatives épuisées) n'existe qu'en base : la ligne comble ces deux trous.
    const body = cached
      ? shapeCachedImportJob(
          { ...cached, status: cached.status ?? row.status, error_log: cached.error_log ?? row.error_log },
          userId, row.id, ROUTE,
        )
      : shapeDbImportJob(row, userId, row.id, ROUTE)

    // jobType : X (large_file_import) ou LinkedIn (linkedin_archive_import) — l'écran d'import du
    // parcours v3 nomme la ligne d'après lui ; createdAt : ordre des lignes.
    return NextResponse.json({ job: { ...body, jobId: row.id, jobType: row.job_type, createdAt: row.created_at } })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', {
      context: 'Failed to read latest import status',
    })
    return internalErrorResponse(error, 'Failed to fetch job status')
  }
}

export const GET = withValidation(
  z.object({}),
  getLatestImportStatus,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    skipRateLimit: true, // comme [jobId] : l'écran d'attente l'interroge toutes les 3 à 5 s
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
