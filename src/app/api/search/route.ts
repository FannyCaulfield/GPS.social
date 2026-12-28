import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { consumeSearchQuota } from '@/lib/services/searchQuota'
import { searchService } from '@/lib/services/searchService'
import { SEARCH_LISTS, SEARCH_MAX_LIMIT, type SearchResponse } from '@/lib/types/search'
import { parseSearchQuery } from '@/lib/v3/search'
import { decodeSearchCursor, SEARCH_CURSOR_PATTERN } from '@/lib/v3/searchCursor'

/**
 * GET /api/search?list=all|relevant|popular|linked&q=<vide ou 3..64>&cursor=<opaque>&limit=<1..20>[&positions=1]
 * — la recherche v3 (`/app/search`) : un membre de GPS.social ou une personne morale, et les
 * communautés dont le libellé matche.
 *
 * 200 { list, query, accounts: SearchAccount[], communities: SearchCommunity[], followingKnown, nextCursor } (SearchResponse)
 * - `accounts` : la forme d'une ligne de GET /api/my_network (`relation` peut être null), plus
 *   `identityId`, `handle`, `handleNetwork`, `level`. Au plus 20 par réponse.
 *   `all` : les comptes montrables, dans un ordre aléatoire que LE SERVEUR fixe pour la personne
 *   et pour la journée (minuit UTC ; S6 — il n'y a plus de `seed`), complétés par les personnes
 *   morales sans identité (`identityId` null : suivies depuis leur carte seulement, 209). Avec une saisie, moi aussi si je suis
 *   montrable (145) : en tête, `self: true`, ma carte sans bouton. À champ vide, la suite se lit avec
 *   `cursor` = le `nextCursor` reçu, jusqu'à 100 comptes par jour ; `nextCursor` null = pas de suite ;
 *   `linked` : mes relations, par relations en commun décroissant ;
 *   `popular` : les comptes les plus suivis par les membres, les mêmes pour tout le monde,
 *   personnes morales sans identité comprises ; sans ceux que je suis déjà à champ vide ;
 *   `relevant` : suivis par les comptes que je suis et pas par moi, par nombre de comptes que je
 *   suis qui les suivent ; jamais un compte de la tête de `popular`.
 * - `followingKnown` false : aucun suivi connu (`relevant` est vide pour cette raison).
 * - `q` vide ou absent : la liste de la chip. Sinon la même liste, filtrée sur les pseudos et le
 *   nom, sans casse ni accents ; un `@` initial est ignoré.
 * - `communities` : `[]` sans saisie ; `size` null si le comptage est indisponible.
 * - `positions=1` (desktop, DK7 : la Recherche dans le panneau, sur la carte) : la réponse porte
 *   aussi `positions`, la place sur la carte des comptes de CETTE page (121 / 126 : visibles sur le
 *   graphe, personnes morales, mes abonnements et mes abonnés, moi ; les autres absents). Jamais
 *   bloquant : `positions: null` si elle est illisible. Ne change ni le quota ni la limite.
 * - Suivre un résultat : POST /api/follow-jobs { searchAccount: <identityId> }.
 * 400 ERR_SRV_VALIDATION : `list` inconnue, saisie de 1 ou 2 caractères ou de plus de 64,
 *     caractère de contrôle, `limit` invalide, paramètre inconnu (`seed` compris), `cursor`
 *     illisible ou envoyé ailleurs que sur `all` à champ vide.
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (120 / 5 min) · 500 · 503 ERR_SRV_UNAVAILABLE
 *     (recherche trop longue)
 * 429 ERR_SEARCH_DAILY_QUOTA { retryAfter } : plus de 100 appels AVEC UNE SAISIE dans la journée
 *     (UTC), toutes chips confondues ; `retryAfter` = secondes jusqu'à minuit UTC. Un appel à champ
 *     vide ne compte pas, un appel refusé en 400 non plus. Compteur : searchQuota (Redis).
 *
 * Calcul : network.search_accounts_page (migrations 064, 066, 068), qui vérifie le consentement à
 * chaque appel (un compte modéré ne retire personne, 070). Les classements de `relevant` et
 * `popular` sont gardés 5 minutes dans Redis : l'ordre seulement, jamais le droit d'apparaître. `q` est exclu des filtres de sécurité des URL (un nom porte une apostrophe, un
 * hôte en punycode `--`) : il est validé ici et part en paramètre lié. La saisie est un nom de
 * personne : elle n'est jamais journalisée.
 */
const ROUTE = 'GET /api/search'

const QuerySchema = z.object({
  list: z.enum(SEARCH_LISTS),
  // Borne large : la vraie règle (3..64 après nettoyage) est celle de parseSearchQuery.
  q: z.string().max(200).optional(),
  cursor: z.string().regex(SEARCH_CURSOR_PATTERN).optional(),
  limit: z.coerce.number().int().min(1).max(SEARCH_MAX_LIMIT).optional(),
  positions: z.literal('1').optional(),
}).strict()

async function search(request: NextRequest, _data: {}, session: any) {
  let queryLength = 0
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const parsed = parseSearchQuery(params.data.q)
    if (!parsed.ok) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    queryLength = parsed.query?.length ?? 0

    // La suite n'existe que pour « Tous » à champ vide.
    let after: string | null = null
    if (params.data.cursor !== undefined) {
      after = params.data.list === 'all' && parsed.query === null ? decodeSearchCursor(params.data.cursor) : null
      if (after === null) {
        return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
      }
    }

    // Une recherche = un appel avec une saisie (13/10), compté une fois la requête valide.
    if (parsed.query !== null) {
      const quota = await consumeSearchQuota(session.user.id)
      if (!quota.allowed) {
        return apiError(429, 'ERR_SEARCH_DAILY_QUOTA', 'Daily search quota reached', { retryAfter: quota.retryAfter })
      }
    }

    const response = await searchService.search(session.user.id, {
      list: params.data.list,
      query: parsed.query,
      limit: params.data.limit ?? SEARCH_MAX_LIMIT,
      after,
    })
    if (params.data.positions === '1') {
      response.positions = await searchService.positions(session.user.id, response.accounts)
    }
    return NextResponse.json(response satisfies SearchResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to search', queryLength })
    }
    return internalErrorResponse(error, 'Failed to search')
  }
}

export const GET = withValidation(
  z.object({}),
  search,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    excludeQueryParamsFromSecurity: ['q', 'cursor'],
  }
)
