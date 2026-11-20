import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { withValidation } from '@/lib/validation/middleware'
import { historyService } from '@/lib/services/historyService'
import {
  HISTORY_CURSOR_PATTERN,
  HISTORY_GROUP_ID_PATTERN,
  decodeHistoryGroupCursor,
  parseHistoryGroupId,
  type HistoryGroupPage,
} from '@/lib/v3/history'

/**
 * GET /api/users/history/group?id=<groupe>&cursor=<curseur> — Votre historique : les comptes d'une
 * entrée regroupée (H1). `id` : `job:<uuid>` (un job de suivi de la personne) ou
 * `legacy:<bluesky|mastodon>:<AAAA-MM-JJ>` (les suivis d'avant le v3 d'un jour de Paris). 50 comptes
 * par page.
 *
 * 200 HistoryGroupPage { accounts, nextCursor } — un échec porte son code (`error`), jamais son message.
 * 404 ERR_JOB_NOT_FOUND — job inconnu ou d'une autre personne (la même réponse)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (120 / 5 min) · 503 ERR_SRV_UNAVAILABLE · 500
 */
const ROUTE = 'GET /api/users/history/group'

const QuerySchema = z.object({
  id: z.string().regex(HISTORY_GROUP_ID_PATTERN),
  cursor: z.string().regex(HISTORY_CURSOR_PATTERN).optional(),
}).strict()

async function handler(request: NextRequest, _data: {}, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')

    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const group = query.success ? parseHistoryGroupId(query.data.id) : null
    if (!query.success || !group) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    const cursor = query.data.cursor ? decodeHistoryGroupCursor(query.data.cursor, query.data.id) : null
    if (query.data.cursor && !cursor) return apiError(400, 'ERR_SRV_VALIDATION', 'Invalid cursor')

    const page = await historyService.group(userId, group, query.data.id, cursor?.k ?? null)
    if (!page) return apiError(404, 'ERR_JOB_NOT_FOUND', 'Job not found')
    return NextResponse.json(page satisfies HistoryGroupPage)
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === '57014') {
      logger.logWarning('API', ROUTE, 'History group query timed out', userId)
      return apiError(503, 'ERR_SRV_UNAVAILABLE', 'History temporarily unavailable')
    }
    logger.logError('API', ROUTE, error instanceof Error ? error : new Error(String(error)), userId || 'unknown', {
      context: 'Reading a history group',
    })
    return internalErrorResponse(error, 'Failed to read history group')
  }
}

export const GET = withValidation(z.object({}), handler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
  // Tous deux validés par motif ici (base64url ; `job:<uuid>` ou `legacy:<réseau>:<jour>`).
  excludeQueryParamsFromSecurity: ['cursor', 'id'],
})
