import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedBookmarkService } from '@/lib/services/feedBookmarkService'
import type { FeedBookmarksResponse, FeedBookmarksSendResponse } from '@/lib/types/feedBookmarks'
import { FeedBookmarksSendBodySchema, decodeBookmarkCursor } from '@/lib/v3/feedBookmarks'

/**
 * Réglages › Signets (26/11/2026 ; état : docs/etat/ETAT_signets.md).
 *
 * GET /api/contents/bookmarks?cursor= — les signets posés depuis gps.social, du plus récent au plus
 * ancien, 20 par page ; chaque post relu au réseau sans jeton (jamais gardé chez nous) : `post: null`
 * quand il ne se relit plus (« Post plus disponible », avec son lien). Avec, pour tous les signets,
 * ceux qui attendent d'aller sur le réseau (`pending`) et le droit de la session d'aujourd'hui
 * (`rights`, lu sans appeler le réseau).
 * 200 FeedBookmarksResponse · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (60 / 5 min) · 500
 *
 * POST /api/contents/bookmarks { platform } — envoie au réseau les signets qui n'y sont pas encore
 * (après une reconnexion), 25 au plus par appel.
 * 200 { platform, sent, remaining, code } · 400 · 401 · 429 · 500
 */
const GET_ROUTE = 'GET /api/contents/bookmarks'
const POST_ROUTE = 'POST /api/contents/bookmarks'

const QuerySchema = z.object({ cursor: z.string().max(1200).optional() }).strict()

async function list(request: NextRequest, _data: {}, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    const cursor = decodeBookmarkCursor(query.data.cursor)
    if (cursor === 'invalid') return apiError(400, 'ERR_SRV_VALIDATION', 'Invalid cursor')
    const page = await feedBookmarkService.list(userId, cursor)
    return NextResponse.json(page satisfies FeedBookmarksResponse)
  } catch (error) {
    logger.logError('API', GET_ROUTE, error instanceof Error ? error : new Error(String(error)), userId || 'unknown', { context: 'Reading bookmarks' })
    return internalErrorResponse(error, 'Failed to read bookmarks')
  }
}

async function sendPending(_request: NextRequest, data: z.infer<typeof FeedBookmarksSendBodySchema>, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    const body = FeedBookmarksSendBodySchema.safeParse(data)
    if (!body.success) return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    const result = await feedBookmarkService.sendPending(userId, body.data.platform)
    return NextResponse.json(result satisfies FeedBookmarksSendResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') logger.logError('API', POST_ROUTE, err, userId || 'unknown', { context: 'Sending bookmarks' })
    return internalErrorResponse(error, 'Failed to send bookmarks')
  }
}

export const GET = withValidation(z.object({}), list, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
  excludeQueryParamsFromSecurity: ['cursor'],
})

export const POST = withValidation(FeedBookmarksSendBodySchema, sendPending, {
  requireAuth: true,
  applySecurityChecks: true,
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})
