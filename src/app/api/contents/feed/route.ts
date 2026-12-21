import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { FeedApiError } from '@/lib/repositories/content/feed-api-repository'
import { feedService } from '@/lib/services/feedService'
import { FEED_MODES } from '@/lib/types/feed'
import { FEED_FILTER_NETWORKS, NETWORKS_PARAM_PATTERN, parseNetworksParam } from '@/lib/v3/networkFilter'

/**
 * GET /api/contents/feed?mode=personal|global|community&community=<id>[&positions=1][&verified=1][&networks=…] — un feed pour l'écran (F6).
 *
 * `networks=bluesky,mastodon` (filtrer par plateforme, 17/12) : les seules plateformes cochées, parmi
 * bluesky, mastodon, youtube (les trois = pas de filtre). Filtré par le service (un classement par
 * plateforme), `meta.networks` ; se cumule avec `verified=1`. « Mes abonnements » filtré ne retombe pas sur
 * le Global. Valeur inconnue ou doublon → 400 ; un service qui ne sait pas filtrer → 503
 * ERR_FEED_FILTER_UNAVAILABLE, comme `verified`.
 *
 * `verified=1` (le feed « vérifiés », 08/12) : la même pastille, aux seuls auteurs Certifiés ou Vérifiés,
 * filtrée par le service (`meta.verified`). « Mes abonnements » filtré ne retombe jamais sur le Global :
 * liste vide. Un service qui ne sait pas encore filtrer → 503 ERR_FEED_FILTER_UNAVAILABLE (jamais le feed
 * entier sous l'interrupteur).
 *
 * `positions=1` (desktop, DK4) : la réponse porte aussi `positions`, la place sur la carte des
 * auteurs des posts servis (121 : visibles sur le graphe, personnes morales, mes abonnements, moi ;
 * les autres absents). Jamais bloquant : null si la base ne répond pas en 3 s.
 *
 * `mode` : `personal` par défaut (« Mes abonnements »). `community` : mode Communauté seulement ;
 * absent → ma communauté. Tout autre paramètre est refusé — `viewer` en premier : la personne
 * servie est celle de la session, jamais un id venu du navigateur. Toujours 200 posts au plus,
 * pas de pagination. La lecture n'exige pas le consentement `feed` (il porte sur MES posts).
 *
 * 200 FeedResponse { mode, posts, meta } — src/lib/types/feed.ts. `meta.served` dit ce qui est
 *     réellement servi ; un Personnel vide est remplacé par le Global (`meta.fallbackReason`).
 *     Chaque post et son `twin` portent `actions` : ce qui a été fait depuis l'app (F10).
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (120 / 5 min)
 * 503 ERR_FEED_SERVICE_UNAVAILABLE — le service ne répond pas (délai, panne, secours vide) : retry
 * 503 ERR_FEED_FILTER_UNAVAILABLE — `verified=1` ou `networks=`, et le service ne l'applique pas (pas encore déployé) : retry
 * 500 ERR_SRV_INTERNAL — service mal configuré (variable absente, Bearer refusé) ou appel refusé
 * 503 ERR_SRV_UNAVAILABLE — la base ne répond pas (mode Communauté sans id)
 */
const ROUTE = 'GET /api/contents/feed'

const QuerySchema = z
  .object({
    mode: z.enum(FEED_MODES).optional(),
    community: z.string().regex(/^[0-9]{1,7}$/).optional(),
    // Desktop (DK4) : la place sur la carte des auteurs des posts servis (le panneau de l'accueil).
    positions: z.literal('1').optional(),
    // Le feed « vérifiés » (08/12) : les seuls auteurs Certifiés ou Vérifiés.
    verified: z.literal('1').optional(),
    // Filtrer par plateforme (17/12) : les plateformes cochées, séparées par des virgules.
    networks: z.string().regex(NETWORKS_PARAM_PATTERN).optional(),
  })
  .strict()
  .refine(query => query.community === undefined || query.mode === 'community')

async function handler(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const networks = parseNetworksParam(query.data.networks, FEED_FILTER_NETWORKS)
    if (networks === 'invalid') {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const community = query.data.community === undefined ? undefined : Number(query.data.community)
    const feed = await feedService.getFeed(session.user.id, query.data.mode ?? 'personal', community, {
      positions: query.data.positions === '1',
      verified: query.data.verified === '1',
      networks,
    })
    return NextResponse.json(feed)
  } catch (error) {
    if (error instanceof FeedApiError) {
      if (error.kind === 'unavailable') {
        return apiError(503, 'ERR_FEED_SERVICE_UNAVAILABLE', 'Feed service unavailable')
      }
      if (error.kind === 'filter_unsupported') {
        return apiError(503, 'ERR_FEED_FILTER_UNAVAILABLE', 'Feed service cannot apply this filter yet')
      }
      // Rien que la personne puisse faire : variable absente, Bearer refusé, appel refusé (422).
      logger.logError('API', ROUTE, error, session?.user?.id || 'unknown', { kind: error.kind })
      return apiError(500, 'ERR_SRV_INTERNAL', 'Feed service misconfigured')
    }
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to fetch feed' })
    }
    return internalErrorResponse(error, 'Failed to fetch feed')
  }
}

export const GET = withValidation(
  z.object({}),
  handler,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
