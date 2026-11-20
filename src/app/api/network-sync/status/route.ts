import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { networkSyncStatusService } from '@/lib/services/networkSyncStatusService'

/**
 * GET /api/network-sync/status[?provider=bluesky|mastodon|fediverse|youtube]
 *
 * Le pendant de `/api/import-status/[jobId]` pour les syncs API. Adressé par provider et non
 * par jobId : le job est mis en file au signIn (`enqueueNetworkSyncJobBestEffort`), le front
 * n'a jamais vu son id. Le SSE `networkSync` reste le chemin nominal ; cette route est le filet
 * au montage de l'écran et au rechargement.
 *
 * 200 { jobs: [...], allDone, hasOnboarded } — le dernier job de chaque provider.
 * Sans job : `jobs: []` et `allDone: false`.
 */
const QuerySchema = z.object({
  // `fediverse` est un provider d'authentification ; ses jobs sont des jobs `mastodon`.
  provider: z.enum(['bluesky', 'mastodon', 'fediverse', 'youtube']).optional(),
}).strict()

async function getNetworkSyncStatus(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const provider = query.data.provider === 'fediverse' ? 'mastodon' : query.data.provider

    const status = await networkSyncStatusService.getStatus(session.user.id, {
      provider,
      hasOnboarded: !!session.user.has_onboarded,
    })

    return NextResponse.json(status)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/network-sync/status', err, session?.user?.id || 'unknown', {
      context: 'Failed to read network sync status',
    })
    return internalErrorResponse(error, 'Failed to fetch network sync status')
  }
}

export const GET = withValidation(
  z.object({}),
  getNetworkSyncStatus,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
