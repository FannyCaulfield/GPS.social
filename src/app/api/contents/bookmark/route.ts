import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedBookmarkService } from '@/lib/services/feedBookmarkService'
import { FeedBookmarkBodySchema } from '@/lib/v3/feedBookmarks'

/**
 * POST /api/contents/bookmark — mettre un post (Bluesky, Mastodon) ou une vidéo YouTube en signet,
 * ou l'en retirer (26/11/2026 ; état : docs/etat/ETAT_signets.md).
 *
 * Corps : { platform: 'bluesky' | 'mastodon' | 'youtube', uri, undo?: boolean }
 * `uri` = celui du post dans GET /feed, ou celui de son `twin` : l'écran choisit, comme pour ♡ ↻.
 *
 * Le signet est TOUJOURS gardé chez gps.social : poser rend 200 même si le réseau ne l'a pas eu.
 * 200 { platform, uri, bookmarked, network, code, canReconnect } — `network` : `sent` (posé sur le
 *     réseau), `scope_missing` / `reauth_required` (se reconnecter, `canReconnect`), `not_linked`,
 *     `failed` (`code` : ERR_FEED_*), `local_only` (YouTube) ; null après un retrait.
 * Retirer : chez nous toujours, sur le réseau s'il y avait été posé. Le réseau muet :
 * 429 ERR_FEED_NETWORK_RATE_LIMITED · 502 ERR_FEED_NETWORK_UNAVAILABLE / ERR_FEED_INSTANCE_DOWN —
 *     le signet est gardé, à réessayer.
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (100 / 5 min) · 500
 */
const ROUTE = 'POST /api/contents/bookmark'

async function handler(_request: NextRequest, data: z.infer<typeof FeedBookmarkBodySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : `uri` est exclu des filtres du middleware, ce schéma est sa seule validation.
    const body = FeedBookmarkBodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    const { platform, uri, undo } = body.data
    return NextResponse.json(await feedBookmarkService.perform(session.user.id, platform, uri, undo === true))
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Bookmark failed' })
    }
    return internalErrorResponse(error, 'Bookmark failed')
  }
}

export const POST = withValidation(FeedBookmarkBodySchema, handler, {
  requireAuth: true,
  applySecurityChecks: true,
  excludeFromSecurityChecks: ['uri'],
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})
