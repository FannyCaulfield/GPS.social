import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withValidation } from '@/lib/validation/middleware'
import { ApiError, apiError, internalErrorResponse } from '@/lib/api-errors'
import logger from '@/lib/log_utils'
import { deleteArchive } from '@/lib/services/archiveDeleteService'
import { parseArchiveNetwork } from '@/lib/v3/archiveImport'

/**
 * DELETE /api/archive?network=twitter|linkedin — supprimer son archive X ou LinkedIn (Réglages ›
 * Mes archives ; Fanny, 08/12/2026). La session seule désigne la personne. Suppression réelle, comme
 * DELETE /api/delete. Détail : src/lib/services/archiveDeleteService.ts.
 *
 * Réponses : 200 `{ deleted, cancelledFollowJob }` (`deleted: false` : rien à effacer) ;
 * 400 ERR_SRV_VALIDATION (réseau inconnu) ; 409 ERR_UPLOAD_ARCHIVE_BUSY (retry : un import ou un
 * suivi lit l'archive) ; 503 ERR_SRV_UNAVAILABLE (plus d'une minute, rien d'effacé) ; 500
 * ERR_SRV_INTERNAL (dont 184 pas appliquée).
 */

const EmptySchema = z.object({}).strict()
const QuerySchema = z.object({ network: z.enum(['twitter', 'linkedin']) }).strict()

async function deleteHandler(request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  const userId = session?.user?.id as string | undefined
  const network = parseArchiveNetwork(new URL(request.url).searchParams.get('network'))
  if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized')
  if (!network) return apiError(400, 'ERR_SRV_VALIDATION', 'Unknown archive network')
  try {
    const done = await deleteArchive(userId, network)
    return NextResponse.json(done, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ApiError) return error.toResponse()
    logger.logError('API', 'DELETE /api/archive', error instanceof Error ? error : new Error(String(error)), userId, { network })
    return internalErrorResponse(error, 'Failed to delete archive')
  }
}

export const DELETE = withValidation(EmptySchema, deleteHandler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
  customRateLimit: { windowMs: 5 * 60_000, maxRequests: 20 },
})
