import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { FeedApiError } from '@/lib/repositories/content/feed-api-repository'
import { feedAuthorService } from '@/lib/services/feedAuthorService'
import { searchService } from '@/lib/services/searchService'
import type { FeedAuthorPostResponse } from '@/lib/types/feedAuthor'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'
import { withViewerStates } from '@/lib/services/feedService'

/**
 * GET /api/contents/author-post?id=<i:identité | x:id X> — le dernier post d'un contact, pour la carte
 * de profil ouverte depuis Relations (F8, décidé le 07/10/2026).
 *
 * `id` : la clé du contact dans GET /api/my_network. `identity=<uuid>` (sans le préfixe) reste acceptée à
 * sa place, pour une page chargée avant le 28/12 ; l'une ou l'autre, jamais les deux. Une clé `x:`, ou une
 * identité sans membre : les posts d'une personne morale non inscrite (28/12), sinon rien. Pour une identité, la
 * route retrouve la personne derrière cette identité — seulement si elle partage ses posts
 * et qu'aucun de ses comptes n'est modéré (network.last_post_owner, 070) — et demande au service feed son post le plus récent
 * (`GET /feed/author`, F8-b), sans limite d'âge. La personne n'est jamais rendue.
 *
 * Réservée à MES RELATIONS (13/10/2026, Recherche S8) : un post désigne un compte (DID dans
 * l'`uri` Bluesky, pseudo et instance Mastodon), et l'identité d'une personne est portée par
 * chaque ligne de la recherche. La relation est relue en base (liste `card` de
 * network.search_accounts_page, migration 069) ; pour toute autre personne, `{ post: null }` —
 * son dernier post passe par GET /api/search/profile, sous le quota des cartes.
 *
 * 200 { post } — un post dans la forme de GET /api/contents/feed (texte nettoyé, `actions` à faux)
 * 200 { post: null } — pas une de mes relations, pas un membre qui partage ses posts, aucun post,
 *     ou service feed qui ne connaît pas encore la route (avant le déploiement de F8-b)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (120 / 5 min)
 * 503 ERR_FEED_SERVICE_UNAVAILABLE · 500 ERR_SRV_INTERNAL · 503 ERR_SRV_UNAVAILABLE
 */
const ROUTE = 'GET /api/contents/author-post'

const QuerySchema = z
  .object({ identity: z.string().uuid().optional(), id: z.string().regex(SEARCH_PERSON_KEY_PATTERN).optional() })
  .strict()
  .refine((query) => (query.identity === undefined) !== (query.id === undefined))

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

    const key = query.data.id ?? `i:${query.data.identity}`
    const card = await searchService.profile(session.user.id, key)
    if (!card?.relation) {
      return NextResponse.json({ post: null } satisfies FeedAuthorPostResponse)
    }

    const found = await feedAuthorService.getLastPost(key)
    // Ses boutons sont ceux du feed (27/11) : l'état ♡ ↻ et signet de la personne.
    const post = found ? ((await withViewerStates(session.user.id, [found]))[0] ?? found) : null
    return NextResponse.json({ post } satisfies FeedAuthorPostResponse)
  } catch (error) {
    if (error instanceof FeedApiError) {
      if (error.kind === 'unavailable') {
        return apiError(503, 'ERR_FEED_SERVICE_UNAVAILABLE', 'Feed service unavailable')
      }
      logger.logError('API', ROUTE, error, session?.user?.id || 'unknown', { kind: error.kind })
      return apiError(500, 'ERR_SRV_INTERNAL', 'Feed service misconfigured')
    }
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read author last post' })
    }
    return internalErrorResponse(error, 'Failed to read author last post')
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
