import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedActionService } from '@/lib/services/feedActionService'
import { FeedActionBodySchema } from '@/lib/v3/feedActions'

/**
 * POST /api/contents/repost — partager (↻ : repost Bluesky, boost Mastodon) un post du feed avec le compte de la personne (F10).
 *
 * Corps : { platform: 'bluesky' | 'mastodon', uri, undo?: boolean }
 * `uri` = celui du post dans GET /feed, ou celui de son `twin` : l'écran choisit le réseau que la
 * personne a lié, la route agit sur ce qu'elle reçoit. `undo: true` retire l'action.
 *
 * 200 { platform, uri, reposted: boolean } — l'état après l'action ; refaire une action déjà faite
 *     ne crée pas de doublon et rend le même état.
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED
 * 400 ERR_AUTH_PROVIDER_MISSING — réseau du post non lié (`network`)
 * 401 ERR_AUTH_REAUTH_REQUIRED — compte lié, à reconnecter (`network`, `requiresReauth`)
 * 403 ERR_FEED_SCOPE_MISSING — le jeton Mastodon n'a pas le droit (`scope`, `canReconnect`)
 * 404 ERR_FEED_POST_NOT_FOUND — supprimé, ou action refusée pour de bon
 * 502 ERR_FEED_POST_UNREACHABLE · 502 ERR_FEED_INSTANCE_DOWN — Mastodon, voir NOTE_feeds_F10
 * 429 ERR_FEED_NETWORK_RATE_LIMITED (`retryAfter`) · 502 ERR_FEED_NETWORK_UNAVAILABLE · 500 · 503
 */
const ROUTE = 'POST /api/contents/repost'

async function handler(_request: NextRequest, data: z.infer<typeof FeedActionBodySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : `uri` est exclu des filtres du middleware, ce schéma est sa seule validation.
    const body = FeedActionBodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    const { platform, uri, undo } = body.data
    const reposted = await feedActionService.perform(session.user.id, 'repost', platform, uri, undo === true)
    return NextResponse.json({ platform, uri, reposted })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Feed action failed' })
    }
    return internalErrorResponse(error, 'Feed action failed')
  }
}

export const POST = withValidation(
  FeedActionBodySchema,
  handler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    excludeFromSecurityChecks: ['uri'],
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
