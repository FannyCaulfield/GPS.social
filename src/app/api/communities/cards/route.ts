import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { communityService } from '@/lib/services/communityService'
import type { CommunityCardsResponse } from '@/lib/types/community'

/**
 * GET /api/communities/cards — la vue Liste de la carte des communautés (C4, Figma 93:10157) :
 * TOUTES les cartes de communauté en un seul appel, déjà triées (15/10 : préchargée en
 * arrière-plan dès que la carte est prête ; pas un appel par carte, pas de lecture au fil du
 * défilement — le tri par part de mon réseau demande toutes les parts d'abord).
 *
 * 200 { version: { id }, cards: [{ community, rank, size, share, post, influencers }] }
 * (CommunityCardsResponse) :
 * - une carte par communauté de la version en cours du graphe, quel que soit leur nombre ;
 * - chaque carte a le contenu de GET /api/communities/card (`size` : celle de la carte) ;
 * - triées par part de mon réseau puis par taille, `rank` 1, 2… ; sans aucune part connue, par
 *   taille, `rank` null (15/10).
 * Personnelle : `private, no-store` ; la part et les comptes influents gardés 5 minutes dans Redis
 * par personne et par version, le post dans son cache commun.
 * 400 ERR_SRV_VALIDATION : paramètre inconnu · 401 ERR_AUTH_REQUIRED · 429 (30 / 5 min) ·
 * 503 ERR_SRV_UNAVAILABLE (aucune version en cours, GROUP BY au-delà de son plafond) · 500
 */
const ROUTE = 'GET /api/communities/cards'

const QuerySchema = z.object({}).strict()

async function cards(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const response = await communityService.cards(session.user.id)
    return NextResponse.json(response satisfies CommunityCardsResponse, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read community cards' })
    }
    return internalErrorResponse(error, 'Failed to read community cards')
  }
}

export const GET = withValidation(
  z.object({}),
  cards,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
