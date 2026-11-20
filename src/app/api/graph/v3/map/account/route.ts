import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse, type ApiErrorBody } from '@/lib/api-errors'
import { graphMapService } from '@/lib/services/graphMapService'
import type { GraphMapAccountResponse } from '@/lib/types/graphMap'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'

/**
 * GET /api/graph/v3/map/account?v=<version>&key=<i:identité | x:id X>[&mine=1] — la position d'UN compte,
 * pour « Voir sur la carte → » de sa carte de profil (04/11). `key` = la clé de la carte
 * (recherche, Relations, Feeds, comptes influents d'une fiche).
 *
 * La règle se décide ici, jamais dans l'écran : seulement une personne visible sur le graphe ou
 * une personne morale (les mêmes que les noms de la carte, network.map_account, 118 ;
 * 15/10 : jamais un compte anonyme sur le graphe) qui a un nœud dans la version en cours.
 * Tout le reste — inconnu, consentement feed seul, relation non visible, sans nœud, 118 absente,
 * aucune version — : 404 identique, que la carte de profil lit « pas de bouton ».
 *
 * `mine=1` (desktop, la carte de profil du panneau : sa balise, la carte qui glisse sur lui ;
 * 09/11) : si 118 dit non, une de MES relations MUTUELLES, même non visible sur le graphe (128,
 * 10/11 : un abonné seul ou un abonnement seul non consentant n'a pas de balise ;
 * `graphMapService.accountForViewer`), jamais les relations de relations ; une lecture en échec compte
 * comme un non. Le bouton « Voir sur la carte → » (mobile, et
 * `?account=`) ne l'envoie pas : il reste aux comptes de 118.
 *
 * `v` : la version que la page a en main ; la réponse porte la version en cours (comme les noms) :
 * une page restée sur une autre ne place pas le compte.
 *
 * Authentifiée (la carte est dans l'app). `no-store`, jamais dans Redis : le consentement est
 * relu à chaque appel.
 *
 * 200 GraphMapAccountResponse · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED
 * 404 ERR_GRAPH_NODE_NOT_FOUND · 429 (120 / 5 min) · 503 ERR_SRV_UNAVAILABLE · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/graph/v3/map/account'

const QuerySchema = z
  .object({
    v: z.string().regex(/^[1-9][0-9]{0,8}$/),
    key: z.string().regex(SEARCH_PERSON_KEY_PATTERN),
    mine: z.literal('1').optional(),
  })
  .strict()

const NO_STORE = 'private, no-store'

async function account(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    let response = await graphMapService.account(params.data.key)
    if (!response && params.data.mine === '1') {
      try {
        response = await graphMapService.accountForViewer(session.user.id, params.data.key)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.logWarning('API', ROUTE, `Viewer relation position unavailable: ${message}`, session.user.id)
      }
    }
    if (!response) {
      // Le 404 non plus ne va dans aucun cache (nginx garde `/api/graph/v3/`).
      return NextResponse.json(
        { error: 'No map position for this account', code: 'ERR_GRAPH_NODE_NOT_FOUND' } satisfies ApiErrorBody,
        { status: 404, headers: { 'Cache-Control': NO_STORE } },
      )
    }
    return NextResponse.json(response satisfies GraphMapAccountResponse, {
      headers: { 'Cache-Control': NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read graph map account' })
    }
    return internalErrorResponse(error, 'Failed to read graph map account')
  }
}

export const GET = withValidation(
  z.object({}),
  account,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
