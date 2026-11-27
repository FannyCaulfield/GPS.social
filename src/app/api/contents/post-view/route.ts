import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedPostViewService } from '@/lib/services/feedPostViewService'
import { decodePostId, PostIdSchema } from '@/lib/v3/postView'

/**
 * La fiche d'un post (27/11/2026) : `GET /api/contents/post-view?id=<base64url de l'adresse>`.
 * Le post relu au réseau sans jeton (n'importe quel post public Bluesky ou Mastodon, pas seulement
 * ceux du feed), avec l'état ♡ ↻ et signet de la personne. État : `docs/etat/ETAT_feeds_app.md`.
 *
 * 200 PostViewResponse { post, unavailable: null | 'restricted' | 'removed', url, network }
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 404 ERR_FEED_POST_NOT_FOUND
 * 502 ERR_FEED_NETWORK_UNAVAILABLE · 500
 */
const ROUTE = 'GET /api/contents/post-view'

const QuerySchema = z.object({ id: PostIdSchema }).strict()

async function handler(request: NextRequest, _data: unknown, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const ref = query.success ? decodePostId(query.data.id) : null
    if (!ref) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    return NextResponse.json(await feedPostViewService.read(session.user.id, ref))
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Post view failed' })
    }
    return internalErrorResponse(error, 'Post view failed')
  }
}

export const GET = withValidation(z.object({}).passthrough(), handler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
})
