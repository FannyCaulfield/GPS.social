import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { mapRelationsService } from '@/lib/services/mapRelationsService'
import { GRAPH_MAP_RELATION_TABS, type GraphMapRelationsResponse } from '@/lib/types/graphMap'

/**
 * GET /api/graph/v3/map/relations?v=<version>[&tab=followers|following|mutual|to_follow] — Desktop DK5 : la carte de Relations en
 * pourcentages (06/11). La part de mes abonnés dans chaque communauté et chaque
 * sous-communauté de la version en cours, en pour cent (0..100, une décimale) :
 * - communautés : `percentage` de « Communautés de vos followers » (046), le chiffre des pastilles
 *   et de la fiche ;
 * - sous-communautés : la part de la fiche d'une sous-communauté (084, même dénominateur).
 * Les deux en cache Redis 10 min par version, personne et empreinte des jobs (followerCommunityStats).
 * Sans abonné dans le graphe : listes vides. 084 en échec : `subs: []` (avertissement au journal).
 *
 * `tab` (06/11 : les pourcentages sous les bulles suivent l'onglet ouvert ; migration 123) :
 * absent ou `followers` = ce qui précède, inchangé ; `following` (Suivi : mes abonnements, ceux de
 * « Vous ») et `mutual` (Lien mutuel : les nœuds des deux) = les parts depuis
 * network.map_relation_counts, même forme, dénominateur = tous les nœuds de l'onglet présents dans
 * le graphe (bruit compris, comme 084), en cache Redis 10 min par version, personne, onglet et
 * empreinte des jobs. La réponse dit son onglet (`tab`). `to_follow` (À suivre, 09/11,
 * migration 125) : de même, mais sous la clé Redis de « Mes relations (x/y) » (le dernier job de
 * follow en plus : un suivi fait par GPS.social fait sortir un contact d'À suivre) ; sans 125
 * (22023) : listes vides, un avertissement au journal, rien en cache.
 *
 * `v` : la version que la page a en main ; la réponse porte la version EN COURS (l'écran compare),
 * comme les autres routes de la carte.
 *
 * Données personnelles : authentifiée, `private, no-store`, jamais dans un cache partagé.
 *
 * 200 GraphMapRelationsResponse · 400 ERR_SRV_VALIDATION (dont `tab` inconnu) · 401 ERR_AUTH_REQUIRED
 * 429 (60 / 5 min) · 503 ERR_SRV_UNAVAILABLE (046 en échec, aucune version ; following / mutual :
 * plafond de 10 s, 123 absente) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/relations'

const QuerySchema = z
  .object({
    v: z.string().regex(/^[1-9][0-9]{0,8}$/),
    tab: z.enum(GRAPH_MAP_RELATION_TABS).optional(),
  })
  .strict()

const NO_STORE = 'private, no-store'

async function relations(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await mapRelationsService.relations(session.user.id, params.data.tab ?? 'followers')
    if (!response) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(response satisfies GraphMapRelationsResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read my relations shares' })
    }
    return internalErrorResponse(error, 'Failed to read my relations shares')
  }
}

export const GET = withValidation(
  z.object({}),
  relations,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
