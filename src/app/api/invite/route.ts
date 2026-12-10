import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { inviteService } from '@/lib/services/inviteService'
import type { InviteData } from '@/lib/v3/invite'

/**
 * GET /api/invite — inviter son réseau (10/12/2026 ; `docs/etat/ETAT_invitation.md`) : de quoi écrire
 * le texte du post et choisir l'image (`InviteData`).
 * - `found` : la somme des `matched` de l'écran Résultat (même service, même cache) ; null si illisible ;
 * - `community`, `sub` : ceux de `map/me` (`sub` seulement en `source: node`) ; `community` null hors de la carte ;
 * - `subs` : les 6 plus grosses sous-communautés de ma communauté, plus la mienne ; `siblings` : les 5
 *   plus grosses autres que la mienne ; noms et teintes lus par le front (`useCommunities()`) ;
 * - `hasPhoto` : l'identité a une photo dessinable (son adresse ne sort jamais du serveur).
 *
 * Données personnelles : authentifiée, `no-store`.
 * 200 InviteData · 401 ERR_AUTH_REQUIRED · 429 (30 / 5 min) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/invite'
const QuerySchema = z.object({}).strict()

async function invite(_request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    const data = await inviteService.data(session.user.id, session.user.social_accounts)
    return NextResponse.json(data satisfies InviteData, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read invite data' })
    return internalErrorResponse(error, 'Failed to read invite data')
  }
}

export const GET = withValidation(z.object({}), invite, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
  queryParamsSchema: QuerySchema,
})
