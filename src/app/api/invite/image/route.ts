import { NextRequest, NextResponse } from 'next/server'
import { createTranslator } from 'next-intl'
import { z } from 'zod'
import { messagesOf } from '@/i18n/request'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import { inviteService } from '@/lib/services/inviteService'
import { renderInviteImage } from '@/lib/services/inviteImageService'
import { inviteImageRequest } from '@/lib/v3/inviteImageRequest'

/**
 * GET /api/invite/image?scope=community|sub&lang=fr|en — l'image de l'invitation (10/12/2026 ;
 * `docs/etat/ETAT_invitation.md`) : PNG 1200 × 675, dessiné à la demande par `next/og`, **rien n'est
 * gardé** (ni base, ni disque, ni cache HTTP).
 * - `community` : A1 (ma communauté, ses plus grosses sous-communautés, la mienne cerclée) ;
 * - `sub` : A4 (ma sous-communauté de près) ; 400 `ERR_SRV_VALIDATION` si je n'en ai pas ;
 * - hors de la carte : A3 (le logo, le chiffre), quel que soit `scope=community`.
 * « Moi » = la photo de l'identité (adresse lue en base, garde SSRF, 2 Mo, 3 s), sinon le mot ; « N
 * contacts retrouvés » à partir de 10. Ni le texte ni l'adresse de la photo au journal.
 *
 * 200 image/png · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (20 / 5 min) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/invite/image'
const QuerySchema = z.object({ scope: z.enum(['community', 'sub']), lang: z.enum(['fr', 'en']) }).strict()
const NO_STORE = 'private, no-store'

async function image(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    const { scope, lang } = query.data

    const [source, catalog, messages] = await Promise.all([
      inviteService.source(session.user.id, session.user.social_accounts),
      communityCatalogService.current(),
      messagesOf(lang),
    ])
    // Les textes de l'image (`v3Invite.image.*`), dans la langue demandée (les fichiers et leur surcharge du build).
    const translate = createTranslator({ locale: lang, messages }) as unknown as (key: string, values?: Record<string, string | number>) => string
    const render = inviteImageRequest(scope, source, catalog, lang, (key, values) => translate(`v3Invite.image.${key}`, values))
    if (!render) return apiError(400, 'ERR_SRV_VALIDATION', 'No sub-community to share')

    const png = await renderInviteImage(render)
    const body = await png.arrayBuffer()
    return new NextResponse(body, {
      status: 200,
      headers: { 'Content-Type': 'image/png', 'Cache-Control': NO_STORE, 'Content-Length': String(body.byteLength) },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to draw the invite image' })
    return internalErrorResponse(error, 'Failed to draw the invite image')
  }
}

export const GET = withValidation(z.object({}), image, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
})
