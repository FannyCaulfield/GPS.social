import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { commonRelationsService } from '@/lib/services/commonRelationsService'
import { verifyCommonRelationsProof } from '@/lib/services/commonRelationsProof'
import { consumeSearchProfileQuota } from '@/lib/services/searchQuota'
import {
  COMMON_RELATIONS_IDENTITY_PATTERN,
  COMMON_RELATIONS_PROOF_PATTERN,
  type CommonRelationsResponse,
} from '@/lib/types/commonRelations'
import { COMMON_RELATIONS_CURSOR_PATTERN, decodeCommonRelationsCursor } from '@/lib/v3/commonRelationsCursor'

/**
 * GET /api/my_network/common?identity=<uuid>&cursor=<opaque>&proof=<preuve> — la liste des
 * relations en commun entre moi et la personne d'une carte de profil (16/11/2026) : la case
 * « Communs » devient un bouton. Toujours entre la personne de la SESSION et `identity` : « moi » ne
 * vient jamais d'un paramètre.
 *
 * 200 { items, nextCursor, shownTotal, hiddenTotal } (CommonRelationsResponse) — pages de 50, des
 *     cartes complètes ; `hiddenTotal` : « et N autres » (relations en commun non montrables).
 * 404 ERR_PROFILE_COMMON_NOT_FOUND : pas de liste — la même réponse pour une identité inconnue, la
 *     mienne, une personne dont on ne connaît pas les suivis (la case est alors masquée), et une
 *     personne dont je ne peux pas ouvrir la carte (ni montrable, ni une de mes relations, ni un
 *     auteur servi dans mon feed avec sa preuve : la règle de V3-10).
 * 400 ERR_SRV_VALIDATION : `identity` absent ou mal formé, curseur ou preuve illisibles, paramètre
 *     inconnu — sans compter dans le quota.
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (60 / 5 min) · 500 · 503 ERR_SRV_UNAVAILABLE (5 s)
 * 429 ERR_SEARCH_PROFILE_QUOTA { retryAfter } : la liste dit qui suit qui, donc pas de lecture en
 *     masse (choix de la session, 16/11) — chaque PREMIÈRE page compte dans le quota des cartes de
 *     profil (100 par jour, partagé avec GET /api/search/profile) ; la suite au défilement non.
 *
 * `proof` : la preuve que POST /api/contents/author pose sur la carte d'un auteur du feed
 * (`commonProof`) ; seule elle ouvre la liste d'une personne qui n'est ni montrable ni une de mes
 * relations. Calcul : network.common_relations_list (migration 143), qui relit droit, consentement
 * et relation à chaque appel. `cursor` et `proof` sont exclus des filtres de sécurité des URL et
 * validés ici par motif, puis par schéma (curseur) ou par signature (preuve).
 */
const ROUTE = 'GET /api/my_network/common'

const QuerySchema = z.object({
  identity: z.string().regex(COMMON_RELATIONS_IDENTITY_PATTERN),
  cursor: z.string().regex(COMMON_RELATIONS_CURSOR_PATTERN).optional(),
  proof: z.string().regex(COMMON_RELATIONS_PROOF_PATTERN).optional(),
}).strict()

async function common(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const after = params.data.cursor ? decodeCommonRelationsCursor(params.data.cursor) : null
    if (params.data.cursor && after === null) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Invalid cursor')
    }

    if (after === null) {
      const quota = await consumeSearchProfileQuota(session.user.id)
      if (!quota.allowed) {
        return apiError(429, 'ERR_SEARCH_PROFILE_QUOTA', 'Daily search profile quota reached', { retryAfter: quota.retryAfter })
      }
    }

    const served = verifyCommonRelationsProof(params.data.proof, session.user.id, params.data.identity)
    const page = await commonRelationsService.list(session.user.id, params.data.identity, after, served)
    if (!page) {
      return apiError(404, 'ERR_PROFILE_COMMON_NOT_FOUND', 'No common relations list')
    }
    return NextResponse.json(page satisfies CommonRelationsResponse, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read common relations' })
    }
    return internalErrorResponse(error, 'Failed to read common relations')
  }
}

export const GET = withValidation(
  z.object({}),
  common,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    excludeQueryParamsFromSecurity: ['cursor', 'proof'],
  }
)
