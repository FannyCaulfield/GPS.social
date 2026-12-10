import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedComposeService } from '@/lib/services/feedComposeService'
import { feedApiRepository } from '@/lib/repositories/content/feed-api-repository'
import { readComposeForm } from '@/lib/validation/feedComposeForm'
import { FEED_COMPOSE_IMAGE_MAX_BYTES, FEED_COMPOSE_MAX_IMAGES } from '@/lib/v3/feedCompose'
import { isReplyTargetUri, type FeedReplyResponse } from '@/lib/v3/feedReplies'

/**
 * Répondre à un post du feed, ou à une de ses réponses, avec le compte de la personne (26/11/2026 ;
 * état : `docs/etat/ETAT_feeds_commentaires.md`). Sur le modèle de `POST /api/contents/post`.
 *
 * POST, multipart/form-data — UN réseau par appel (l'écran en fait un par réseau coché pour une
 *   réponse au post et à son jumeau ; un seul pour une réponse à une réponse) : les champs de
 *   Publier (network, text, key, image × 0 à 4 avec alt, width, height ; `feedComposeForm`) plus
 *   uri : ce à quoi on répond (at-uri Bluesky, adresse https Mastodon, du même réseau) · root : le
 *   post du fil (le même que `uri` pour une réponse au post ; Bluesky : `reply.root`). Mastodon en
 *   public.
 *
 * 200 FeedReplyResponse { network, uri, url }
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 400 ERR_AUTH_PROVIDER_MISSING (`network`)
 * 401 ERR_AUTH_REAUTH_REQUIRED (`network`, `requiresReauth`)
 * 403 ERR_FEED_SCOPE_MISSING (`scope`, `canReconnect`) · 404 ERR_FEED_POST_NOT_FOUND
 * 502 ERR_FEED_POST_UNREACHABLE / ERR_FEED_INSTANCE_DOWN (Mastodon) · 400 ERR_FEED_POST_TOO_LONG (`limit`)
 * 422 ERR_FEED_MEDIA_REJECTED · 422 ERR_FEED_PUBLISH_REJECTED (le réseau refuse : réponses fermées…)
 * 429 ERR_FEED_NETWORK_RATE_LIMITED (`retryAfter` ; jamais une reconnexion) · 502 ERR_FEED_NETWORK_UNAVAILABLE · 500
 *
 * Le texte n'est ni gardé, ni journalisé, ni passé aux filtres SQL / XSS du middleware : il ne va
 * qu'au réseau de la personne. Une trace sans le texte ni les images (`network.feed_published_posts`),
 * comme un post publié.
 */
const ROUTE = 'POST /api/contents/reply'

/** Le corps entier : 4 images au plafond, le texte, la marge du multipart. */
const MAX_BODY_BYTES = FEED_COMPOSE_MAX_IMAGES * FEED_COMPOSE_IMAGE_MAX_BYTES + 512 * 1024

const invalid = (reason: string) => apiError(400, 'ERR_SRV_VALIDATION', `Request body validation failed: ${reason}`)

async function handler(request: NextRequest, _data: unknown, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')

    const length = Number(request.headers.get('content-length') ?? '0')
    if (length > MAX_BODY_BYTES) return invalid('body too large')

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return invalid('unreadable form data')
    }

    const parsed = await readComposeForm(form)
    if (!parsed.ok) return invalid(parsed.reason)
    // Une réponse n'a pas de carte de lien (le partage d'une vidéo passe par /api/contents/post).
    if (parsed.post.link) return invalid('link')
    const uri = form.get('uri')
    const root = form.get('root')
    const { network } = parsed.post
    if (typeof uri !== 'string' || typeof root !== 'string' || !isReplyTargetUri(network, uri) || !isReplyTargetUri(network, root)) {
      return invalid('reply target')
    }

    const sent = await feedComposeService.reply({ userId: session.user.id, ...parsed.post, replyTo: { uri, root } })
    logger.logInfo('API', ROUTE, 'Reply published', session.user.id, { network, toPost: uri === root, images: parsed.post.images.length })
    // Le service relit ce fil au prochain tour de ses collecteurs (27/11) ; jamais bloquant.
    await feedApiRepository.refreshReplies([root])
    const response: FeedReplyResponse = { network: sent.network, uri: sent.uri, url: sent.url }
    return NextResponse.json(response)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Reply failed' })
    }
    return internalErrorResponse(error, 'Reply failed')
  }
}

export const POST = withValidation(z.object({}).passthrough(), handler, {
  requireAuth: true,
  // Le multipart n'est pas lu par le middleware (il passe `{}` au schéma) : la validation est ici.
  expectedContentType: 'multipart/form-data',
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})
