import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedAuthorService } from '@/lib/services/feedAuthorService'
import { consumeSearchProfileQuota } from '@/lib/services/searchQuota'
import { searchService } from '@/lib/services/searchService'
import { SEARCH_PERSON_KEY_PATTERN, type SearchProfileResponse } from '@/lib/types/search'
import { withViewerStates } from '@/lib/services/feedService'

/**
 * GET /api/search/profile?id=<i:identité | x:id X> — la carte d'une personne trouvée par la
 * recherche ou parmi les comptes influents d'une communauté (S8). `id` = le champ `id` d'une
 * ligne de GET /api/search ou d'un compte influent de GET /api/communities/card.
 *
 * C'est la SEULE lecture de la recherche qui rend les comptes d'une personne (Bluesky, Mastodon,
 * X), ses cibles de suivi et « Communs » : les lignes ne portent plus que ce qu'elles affichent.
 *
 * 200 { profile: SearchProfile | null, lastPost } — profile null : la personne n'a pas (ou plus)
 *     de carte (plus montrable et pas une de mes relations, sans compte Bluesky ni Mastodon, clé
 *     inconnue). La même réponse dans tous ces cas. `lastPost` : son dernier post si elle partage
 *     ses posts et qu'aucun de ses comptes n'est modéré (network.last_post_owner), ou celui d'une
 *     personne morale non inscrite (28/12, feedAuthorService.getLastPost) ; null sinon —
 *     jamais bloquant. Un post désigne un compte : pour une personne trouvée par la recherche, il
 *     n'est rendu que par cette route (GET /api/contents/author-post ne répond que pour mes
 *     relations).
 * 400 ERR_SRV_VALIDATION : `id` absent ou mal formé, paramètre inconnu.
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (60 / 5 min) · 500 · 503 ERR_SRV_UNAVAILABLE
 * 429 ERR_SEARCH_PROFILE_QUOTA { retryAfter } : plus de 500 cartes ouvertes dans la journée (UTC) ;
 *     `retryAfter` = secondes jusqu'à minuit UTC. Chaque appel valide compte, quelle que soit la
 *     réponse. Compteur : searchQuota (Redis).
 *
 * Calcul : network.search_accounts_page, liste `card` (migration 069), qui relit consentement et
 * relation à chaque appel.
 */
const ROUTE = 'GET /api/search/profile'

const QuerySchema = z.object({
  id: z.string().regex(SEARCH_PERSON_KEY_PATTERN),
}).strict()

async function profile(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const quota = await consumeSearchProfileQuota(session.user.id)
    if (!quota.allowed) {
      return apiError(429, 'ERR_SEARCH_PROFILE_QUOTA', 'Daily search profile quota reached', { retryAfter: quota.retryAfter })
    }

    const found = await searchService.profile(session.user.id, params.data.id)
    const authorPost = found ? await feedAuthorService.getLastPostOrNull(session.user.id, params.data.id) : null
    // Ses boutons sont ceux du feed (27/11) : l'état ♡ ↻ et signet de la personne.
    const lastPost = authorPost ? ((await withViewerStates(session.user.id, [authorPost]))[0] ?? authorPost) : null
    return NextResponse.json({ profile: found, lastPost } satisfies SearchProfileResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read search profile' })
    }
    return internalErrorResponse(error, 'Failed to read search profile')
  }
}

export const GET = withValidation(
  z.object({}),
  profile,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
