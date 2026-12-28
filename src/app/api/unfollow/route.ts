import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { unfollowJobService } from '@/lib/services/unfollowJobService'

/**
 * POST /api/unfollow — « Ne plus suivre » une personne depuis sa carte de profil (U3 ; migration
 * 089, worker `unfollow_job`). Retrait réel, de TOUS les réseaux liés où elle a un compte
 * (21/10) : le corps ne porte que l'identité, aucun réseau, aucun handle.
 *
 * Corps : { identityId: uuid } — l'identité de la carte (`i:<uuid>` d'une ligne de Relations,
 * `follow.identityId` d'un auteur du feed, `identityId` d'un résultat de la recherche, ou la clé de suivi
 * d'une personne morale non membre, 209 : `follow.identityId` de sa carte).
 * La base (jobs.enqueue_unfollow) refuse soi-même et une personne que je ne suis pas d'après mes
 * données ; elle pose aussitôt la marque network.identity_unfollows (À suivre, Suivi au titre de
 * X, reconnexion automatique), et le worker retire le suivi sur chaque réseau.
 *
 * 200 { job: UnfollowJobView } — job créé, ou le job déjà actif pour cette identité (deuxième tap)
 * 200 { job: null } — rien à retirer (soi-même, pas suivie d'après mes données)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 · 500
 * 503 ERR_SRV_UNAVAILABLE — base injoignable, ou file pas encore ouverte (UNFOLLOW_ENABLED)
 *
 * La suite se lit sur le SSE `unfollowJob` et sur GET /api/unfollow/status.
 */
const ROUTE = 'POST /api/unfollow'

const BodySchema = z.object({
  identityId: z.string().uuid(),
}).strict()

async function startUnfollow(_request: NextRequest, data: z.infer<typeof BodySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : rien de ce que la route transmet à la base ne dépend du seul middleware.
    const body = BodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    const job = await unfollowJobService.start(session.user.id, body.data.identityId)
    return NextResponse.json({ job })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to start unfollow job' })
    }
    return internalErrorResponse(error, 'Failed to start unfollow job')
  }
}

export const POST = withValidation(
  BodySchema,
  startUnfollow,
  {
    requireAuth: true,
    applySecurityChecks: true,
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
