import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError } from '@/lib/api-errors'
import { graphCacheResetEnabled, resetGraphCaches } from '@/lib/services/graphCacheReset'

/**
 * POST /api/dev/graph-cache-reset — le bouton de dev des Réglages : vide les caches Redis de la
 * carte et de ce qui dépend du graphe (graphCacheReset.ts). Seulement si le serveur a
 * `DEV_CACHE_RESET=on` (la beta) ; sinon 404, comme une route qui n'existe pas. Jamais en prod.
 *
 * Corps : {} (aucun paramètre).
 * 200 { deleted, byPattern } · 401 ERR_AUTH_REQUIRED · 404 (drapeau absent) · 429
 * 503 ERR_SRV_UNAVAILABLE (Redis injoignable) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'POST /api/dev/graph-cache-reset'

const BodySchema = z.object({}).strict()

async function reset(_request: NextRequest, _data: z.infer<typeof BodySchema>, session: any) {
  if (!graphCacheResetEnabled()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    const result = await resetGraphCaches()
    logger.logInfo('API', ROUTE, `Graph caches reset: ${result.deleted} keys`, session.user.id, result.byPattern)
    return NextResponse.json(result)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to reset graph caches' })
    // Ce qui échoue ici, c'est Redis : on peut réessayer.
    return apiError(503, 'ERR_SRV_UNAVAILABLE', 'Cache unavailable')
  }
}

export const POST = withValidation(
  BodySchema,
  reset,
  {
    requireAuth: true,
    applySecurityChecks: true,
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
