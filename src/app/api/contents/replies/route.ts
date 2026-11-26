import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { FeedApiError } from '@/lib/repositories/content/feed-api-repository'
import { feedService } from '@/lib/services/feedService'
import { replyUriNetwork } from '@/lib/v3/feedReplies'

/**
 * Les réponses d'un post Bluesky ou Mastodon, et de son jumeau (26/11/2026 ; état :
 * `docs/etat/ETAT_feeds_commentaires.md`).
 *
 * GET ?uri=<post>[&twin=<jumeau>] — les `uri` de `GET /api/contents/feed` (at-uri Bluesky,
 * adresse https Mastodon ; pas de vidéo YouTube).
 *
 * 200 FeedRepliesResponse { threads, replies } : ce que le service feed garde (deux niveaux, les
 *   deux fils réunis du plus ancien au plus récent), sans les réponses que la personne a signalées.
 *   Un post inconnu ou non montrable : `{ threads: [], replies: [] }`, jamais un 404.
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 · 503 ERR_FEED_SERVICE_UNAVAILABLE
 * 500 ERR_SRV_INTERNAL (service mal configuré : le détail au journal, jamais le secret)
 *
 * La personne part au service dans l'en-tête `X-Feed-Viewer-Id` (ses propres réponses marquées),
 * jamais dans l'URL ; aucun appel à un réseau ici.
 */
const ROUTE = 'GET /api/contents/replies'

const uriParam = z.string().min(1).max(2048).refine((value) => replyUriNetwork(value) !== null)

const QuerySchema = z.object({ uri: uriParam, twin: uriParam.optional() }).strict()

async function handler(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')

    const uris = [query.data.uri, ...(query.data.twin && query.data.twin !== query.data.uri ? [query.data.twin] : [])]
    return NextResponse.json(await feedService.getReplies(session.user.id, uris))
  } catch (error) {
    if (error instanceof FeedApiError) {
      if (error.kind === 'unavailable') return apiError(503, 'ERR_FEED_SERVICE_UNAVAILABLE', 'Feed service unavailable')
      logger.logError('API', ROUTE, error, session?.user?.id || 'unknown', { kind: error.kind })
      return apiError(500, 'ERR_SRV_INTERNAL', 'Feed service misconfigured')
    }
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to fetch replies' })
    }
    return internalErrorResponse(error, 'Failed to fetch replies')
  }
}

export const GET = withValidation(z.object({}), handler, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
  // Une adresse de post passerait mal les filtres génériques (`--`, `;`…) : le motif strict de
  // `replyUriNetwork` la valide à leur place.
  excludeQueryParamsFromSecurity: ['uri', 'twin'],
})
