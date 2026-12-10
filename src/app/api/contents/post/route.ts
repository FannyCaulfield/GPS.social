import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedComposeService } from '@/lib/services/feedComposeService'
import { readComposeForm } from '@/lib/validation/feedComposeForm'
import { FEED_COMPOSE_IMAGE_MAX_BYTES, FEED_COMPOSE_MAX_IMAGES } from '@/lib/v3/feedCompose'

/**
 * Publier un post depuis l'onglet Feeds (bouton +, 04/11/2026), avec le compte de la personne.
 *
 * GET → 200 FeedComposeLimits : les limites des réseaux liés (Bluesky 300 graphèmes ; Mastodon,
 *   celles de l'instance de la personne, lues sur `/api/v2/instance` après la garde SSRF) et
 *   `sharesPosts` (le post n'apparaîtra dans les feeds que si la personne partage ses posts).
 *
 * POST, multipart/form-data — UN réseau par appel (l'écran en fait un par réseau coché, en
 *   parallèle ; l'un peut réussir et l'autre échouer, comme ♡ ↻) :
 *   network : 'bluesky' | 'mastodon' · text : le texte, non vide · key : clé d'idempotence de la
 *   rédaction (UUID ; rejouer la même ne republie pas) · image × 0 à 4 (JPEG, PNG ou WebP,
 *   1 000 000 octets au plus, type lu dans les octets), avec pour chacune, dans le même ordre,
 *   alt (obligatoire, 04/11), width et height (facultatifs, pour le cadrage Bluesky).
 *   Partager une vidéo (10/12) : link (une adresse YouTube seulement, réécrite `watch?v=<id>` ; sinon
 *   400), linkTitle et linkDescription (la carte de lien Bluesky, 300 caractères au plus), jamais avec
 *   une image. Bluesky : `app.bsky.embed.external`, la vignette téléchargée par le serveur depuis
 *   i.ytimg.com à partir de l'id (en échec : la carte sans image) ; Mastodon : l'adresse en fin de texte.
 *   La longueur se compte sur le texte de chaque réseau (`videoShareText`), comme l'écran.
 *   Mastodon : visibilité publique seulement (04/11).
 *
 * 200 FeedPublishResponse { network, uri, url }
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 400 ERR_AUTH_PROVIDER_MISSING (`network`)
 * 401 ERR_AUTH_REAUTH_REQUIRED (`network`, `requiresReauth`)
 * 403 ERR_FEED_SCOPE_MISSING (`scope`, `canReconnect` : false pour un compte Fediverse)
 * 400 ERR_FEED_POST_TOO_LONG (`limit`) · 422 ERR_FEED_MEDIA_REJECTED · 422 ERR_FEED_PUBLISH_REJECTED
 * 429 ERR_FEED_NETWORK_RATE_LIMITED (`retryAfter` ; jamais une reconnexion) · 502 ERR_FEED_NETWORK_UNAVAILABLE · 500 · 503
 *
 * Le texte n'est ni gardé, ni journalisé, ni passé aux filtres SQL / XSS du middleware : il ne
 * va qu'au réseau de la personne, en texte brut.
 */
const ROUTE = 'POST /api/contents/post'

/** Le corps entier : 4 images au plafond, le texte, la marge du multipart. */
const MAX_BODY_BYTES = FEED_COMPOSE_MAX_IMAGES * FEED_COMPOSE_IMAGE_MAX_BYTES + 512 * 1024

const invalid = (reason: string) => apiError(400, 'ERR_SRV_VALIDATION', `Request body validation failed: ${reason}`)

async function postHandler(request: NextRequest, _data: unknown, session: any) {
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

    const published = await feedComposeService.publish({ userId: session.user.id, ...parsed.post })
    logger.logInfo('API', ROUTE, 'Post published', session.user.id, { network: published.network, images: parsed.post.images.length, link: parsed.post.link !== null })
    return NextResponse.json(published)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Publish failed' })
    }
    return internalErrorResponse(error, 'Publish failed')
  }
}

async function getHandler(_request: NextRequest, _data: unknown, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    return NextResponse.json(await feedComposeService.limits(session.user.id))
  } catch (error) {
    logger.logError('API', 'GET /api/contents/post', error instanceof Error ? error : new Error(String(error)), session?.user?.id || 'unknown')
    return internalErrorResponse(error, 'Failed to read compose limits')
  }
}

export const POST = withValidation(z.object({}).passthrough(), postHandler, {
  requireAuth: true,
  // Le multipart n'est pas lu par le middleware (il passe `{}` au schéma) : la validation est ici.
  expectedContentType: 'multipart/form-data',
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})

export const GET = withValidation(z.object({}), getHandler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
})
