import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { communityService } from '@/lib/services/communityService'
import type { CommunityCardResponse } from '@/lib/types/community'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import { graphMapService } from '@/lib/services/graphMapService'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'

/**
 * GET /api/communities/card?community=<numéro> — la fiche d'une communauté de la version en cours
 * du graphe
 * (`/app/communaute?community=<id>`, Figma Cluster_Sheet 93:11255).
 *
 * 200 { community, size, share, post, influencers } (CommunityCardResponse)
 * - `size` : comptes du graphe dans la communauté (le comptage de la recherche, cache Redis 1 h) ;
 * - `share` : part de MES abonnés dans la communauté, en pour cent (le calcul de
 *   GET /api/graph/followers-community-stats, même cache) ;
 * - `post` : le post le plus populaire (♡ + ↻) du feed de la communauté sur 48 h que personne n'a
 *   signalé, à défaut le plus populaire du feed servi ; le même pour tout le monde, gardé 5
 *   minutes dans Redis (clé `community:top_post:<version>:<id>`), revérifié contre les signalements à
 *   chaque lecture ;
 * - `influencers` : 8 comptes au plus (COMMUNITY_INFLUENCERS_LIMIT ; le mobile en montre 3), gardés 5
 *   minutes par personne, version et communauté — les montrables de la communauté les plus suivis par les
 *   membres, ceux que je suis compris (network.community_top_accounts, migration 067) — des
 *   lignes de GET /api/search + `followers`. Suivre : POST /api/follow-jobs { searchAccount }.
 * `size`, `share` et `post` valent null, `influencers` `[]`, quand la lecture échoue ou qu'il n'y
 * a rien (067 pas appliquée comprise) : jamais d'erreur pour un bloc manquant.
 *
 * `&sub=<C.k>` (C5) : la fiche d'une SOUS-communauté de `community` — `sub` en plus, ses chiffres
 * (taille de la route des sous-communautés, part de mes abonnés et comptes influents par 084),
 * `post` toujours null (un prochain chantier, 19/10).
 *
 * 400 ERR_SRV_VALIDATION : `community` absente, hors des communautés de la version en cours (le
 *   catalogue, C6 ; illisible : 400 aussi), `sub` hors des sous-communautés de cette communauté
 *   dans la version en cours (illisibles : 400 aussi), paramètre inconnu.
 * 401 ERR_AUTH_REQUIRED · 429 (60 / 5 min) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/communities/card'

const QuerySchema = z.object({ community: z.string().regex(/^[0-9]{1,4}$/), sub: z.string().regex(SUB_COMMUNITY_KEY_PATTERN).optional() }).strict()

async function card(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const community = params.success ? Number(params.data.community) : null
    if (community === null || !(await communityCatalogService.has(community))) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const sub = params.success ? params.data.sub : undefined
    if (sub !== undefined) {
      const cluster = sub.split('.')[0] === String(community)
        ? (await graphMapService.clusters().catch(() => null))?.clusters.find((c) => c.key === sub && c.community === community)
        : undefined
      if (!cluster) return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
      const response = await communityService.subCard(session.user.id, community, sub, cluster.size)
      return NextResponse.json(response satisfies CommunityCardResponse)
    }

    const response = await communityService.card(session.user.id, community)
    return NextResponse.json(response satisfies CommunityCardResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read community card' })
    }
    return internalErrorResponse(error, 'Failed to read community card')
  }
}

export const GET = withValidation(
  z.object({}),
  card,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
