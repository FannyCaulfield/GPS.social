import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { withValidation } from '@/lib/validation/middleware'
import { historyService } from '@/lib/services/historyService'
import { HISTORY_CURSOR_PATTERN, HISTORY_FILTERS, decodeHistoryCursor, type HistoryPage } from '@/lib/v3/history'

/**
 * GET /api/users/history?filter=<filtre>&cursor=<curseur> — Réglages › Votre historique (H1 ;
 * 12/11 et 13/11/2026). La personne est celle de la session, jamais un paramètre.
 *
 * `filter` : all (défaut), consents, follows, posts, accounts, reports. `cursor` : celui de la page
 * précédente (base64url, date et clé de sa dernière ligne). 30 entrées par page, du plus récent au
 * plus ancien.
 *
 * 200 HistoryPage { entries, nextCursor, since } (src/lib/v3/history.ts) — jamais d'adresse IP, de
 * user agent brut, de décision de modération ni de message d'erreur d'un job.
 * 400 ERR_SRV_VALIDATION (filtre ou curseur illisible) · 401 ERR_AUTH_REQUIRED · 429 (120 / 5 min)
 * 503 ERR_SRV_UNAVAILABLE (base injoignable, ou requête plafonnée à 5 s dépassée) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/users/history'

const QuerySchema = z.object({
  filter: z.enum(HISTORY_FILTERS).optional(),
  cursor: z.string().regex(HISTORY_CURSOR_PATTERN).optional(),
}).strict()

async function handler(request: NextRequest, _data: {}, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    const cursor = query.data.cursor ? decodeHistoryCursor(query.data.cursor) : null
    if (query.data.cursor && !cursor) return apiError(400, 'ERR_SRV_VALIDATION', 'Invalid cursor')

    const page = await historyService.page(userId, query.data.filter ?? 'all', cursor)
    return NextResponse.json(page satisfies HistoryPage)
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === '57014') {
      logger.logWarning('API', ROUTE, 'History query timed out', userId)
      return apiError(503, 'ERR_SRV_UNAVAILABLE', 'History temporarily unavailable')
    }
    logger.logError('API', ROUTE, error instanceof Error ? error : new Error(String(error)), userId || 'unknown', {
      context: 'Reading the history',
    })
    return internalErrorResponse(error, 'Failed to read history')
  }
}

export const GET = withValidation(z.object({}), handler, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
  excludeQueryParamsFromSecurity: ['cursor'],
})
