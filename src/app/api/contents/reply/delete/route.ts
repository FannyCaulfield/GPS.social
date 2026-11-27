import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedApiRepository } from '@/lib/repositories/content/feed-api-repository'
import { feedComposeService } from '@/lib/services/feedComposeService'
import { isReplyTargetUri, type FeedReplyDeleteResponse } from '@/lib/v3/feedReplies'

/**
 * Supprimer une de SES réponses sur le réseau (27/11/2026, décidé par Fanny ; état :
 * `docs/etat/ETAT_feeds_commentaires.md`). UN réseau par appel.
 *
 * POST, JSON `{ network, uri, root }` — `uri` : la réponse ; `root` : le post du fil (le service le
 *   relit en priorité ensuite). Bluesky : seulement un post du dépôt de la personne ; Mastodon :
 *   l'instance de la personne refuse le statut d'un autre.
 *
 * 200 { network, uri, deleted: true } (aussi quand elle était déjà supprimée)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 400 ERR_AUTH_PROVIDER_MISSING (`network`)
 * 401 ERR_AUTH_REAUTH_REQUIRED (`network`) · 403 ERR_FEED_SCOPE_MISSING (`scope`, `canReconnect` :
 * Bluesky, une connexion d'avant le 27/11) · 404 ERR_FEED_POST_NOT_FOUND (pas la sienne)
 * 429 ERR_FEED_NETWORK_RATE_LIMITED · 502 ERR_FEED_NETWORK_UNAVAILABLE / ERR_FEED_POST_UNREACHABLE /
 * ERR_FEED_INSTANCE_DOWN · 500
 */
const ROUTE = 'POST /api/contents/reply/delete'

const BodySchema = z
  .object({ network: z.enum(['bluesky', 'mastodon']), uri: z.string().min(1).max(600), root: z.string().min(1).max(600) })
  .strict()
  .refine((body) => isReplyTargetUri(body.network, body.uri) && isReplyTargetUri(body.network, body.root), { message: 'Invalid reply uri' })

async function handler(_request: NextRequest, data: z.infer<typeof BodySchema>, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')

    // Relu ici : `uri` et `root` sont exclus des filtres du middleware, ce schéma les valide.
    const body = BodySchema.safeParse(data)
    if (!body.success) return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')

    const { network, uri, root } = body.data
    await feedComposeService.deleteReply(session.user.id, network, uri)
    logger.logInfo('API', ROUTE, 'Reply deleted', session.user.id, { network })
    // Le service relit ce fil au prochain tour : la réponse y disparaît ; jamais bloquant.
    await feedApiRepository.refreshReplies([root])
    const response: FeedReplyDeleteResponse = { network, uri, deleted: true }
    return NextResponse.json(response)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Reply delete failed' })
    }
    return internalErrorResponse(error, 'Reply delete failed')
  }
}

export const POST = withValidation(BodySchema, handler, {
  requireAuth: true,
  applySecurityChecks: true,
  excludeFromSecurityChecks: ['uri', 'root'],
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})
