import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedReportService } from '@/lib/services/feedReportService'
import { FeedReportBodySchema, type FeedReportBody } from '@/lib/v3/feedReport'

/**
 * POST /api/contents/report — signaler un post d'un feed (F15 C2a, règle 11 du standard RGPD).
 *
 * Corps : { platform: 'bluesky' | 'mastodon' | 'youtube', uri, reason, comment? }
 * `uri` = celui du post dans GET /feed (pour une vidéo YouTube : son adresse `watch?v=`, 100). `reason` : illegal | harassment | spam | sensitive |
 * other. `comment` : 500 caractères au plus, facultatif sauf pour `other` (obligatoire). Le lien public et l'auteur du post sont
 * tirés de l'`uri` par la route. La route ne vérifie pas que le post est dans un feed (il faudrait
 * appeler le service) : tout `uri` bien formé est accepté, la limite borne l'abus.
 *
 * Le signalement est écrit dans network.feed_reports (061) ; un mail au support et un message
 * Telegram partent ensuite, « au mieux », sans être attendus. Le post est ensuite retiré de
 * GET /api/contents/feed pour cette personne.
 *
 * 200 { platform, uri, reported: true } — la même réponse pour un premier envoi et pour un post
 *     déjà signalé par la même personne (alors : aucune ligne, aucun mail, aucun message de plus).
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (30 / 5 min)
 * 500 ERR_SRV_INTERNAL — le signalement n'a pas pu être écrit
 */
const ROUTE = 'POST /api/contents/report'

async function handler(_request: NextRequest, data: FeedReportBody, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : `uri` et `comment` sont exclus des filtres du middleware, ce schéma est
    // leur seule validation.
    const body = FeedReportBodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    const { platform, uri, reason, comment } = body.data
    await feedReportService.report(session.user.id, platform, uri, reason, comment)
    return NextResponse.json({ platform, uri, reported: true })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Feed report failed' })
    }
    return internalErrorResponse(error, 'Feed report failed')
  }
}

export const POST = withValidation(
  FeedReportBodySchema,
  handler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    excludeFromSecurityChecks: ['uri', 'comment'],
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
