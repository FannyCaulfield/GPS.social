import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { pgSearchRepository } from '@/lib/repositories/network/pg-search-repository'
import { pgSupporterRepository } from '@/lib/repositories/network/pg-supporter-repository'
import { SEARCH_PERSON_KEY_PATTERN, type SearchSubCommunityResponse } from '@/lib/types/search'

/**
 * GET /api/search/sub-community?id=<i:identité | x:id X> — la sous-communauté d'une personne, pour
 * sa carte de profil, seulement avec son accord, pour une personne morale ou pour une relation
 * mutuelle (153). `id` = la clé de la carte (ligne de la recherche, de Relations, compte influent,
 * nom de la carte, auteur d'un post).
 *
 * 200 { sub: 'C.k' | null, supporter: boolean } — sub null : pas de sous-communauté (bruit, hors graphe), ou une personne
 *     dont la communauté ne se voit pas (ni montrable `graph` / `legal`, ni personne morale, ni une
 *     relation mutuelle : network.person_sub_community, 153) — la même réponse.
 *     Le nom vient du catalogue (`useCommunities().subName`). Sans 086 : null.
 *     `supporter` (le badge « Soutien », 133, 10/11 et 13/11) : la personne est dans la liste des
 *     membres qui ont donné et demandé le badge — lu ici pour ne pas ajouter une requête par carte.
 *     Sans 133 : faux. Les deux lectures sont indépendantes : l'une en échec n'empêche pas l'autre.
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (120 / 5 min) · 500
 * private, no-store : la réponse dépend de mes relations.
 */
const ROUTE = 'GET /api/search/sub-community'

const QuerySchema = z.object({ id: z.string().regex(SEARCH_PERSON_KEY_PATTERN) }).strict()

async function subCommunity(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const [sub, supporter] = await Promise.all([
      pgSearchRepository.personSubCommunity(session.user.id, params.data.id),
      pgSupporterRepository.personSupporter(params.data.id),
    ])
    return NextResponse.json({ sub, supporter } satisfies SearchSubCommunityResponse, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read person sub-community' })
    }
    return internalErrorResponse(error, 'Failed to read person sub-community')
  }
}

export const GET = withValidation(
  z.object({}),
  subCommunity,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
