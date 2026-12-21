import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { withValidation } from '@/lib/validation/middleware'
import { certifiersFor, setCertifierChoice } from '@/lib/services/certifierService'

/**
 * GET / PUT /api/users/certifiers — choisir ses certificateurs (Fanny, 17/12 et 21/12 ; migration 200 ;
 * `docs/etat/ETAT_identite.md` §1). La page des Réglages attend la remise à plat des Réglages : la route
 * est là pour elle.
 *
 * GET : 200 `{ certifiers: CertifierItem[] }` — tous les émetteurs qui certifient au moins un de nos
 *   comptes, les reconnus par Bluesky d'abord, puis par nombre de comptes certifiés ; `checked` selon le
 *   choix de la personne (défaut : reconnus cochés, les autres non). `did` : l'identifiant public de
 *   l'émetteur (un compte d'organisation ou de communauté), jamais celui d'un membre.
 * PUT `{ did, checked }` : 200 `{ ok: true }` — garde le choix (revenir au défaut efface la ligne) ;
 *   400 ERR_SRV_VALIDATION pour un corps refusé ou un émetteur inconnu.
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (120 / 5 min, partagé) · 500 ERR_SRV_INTERNAL (sans 200
 * compris).
 */
const DID = z.string().regex(/^did:(?:plc|web):[a-zA-Z0-9._:%-]{1,200}$/)
const ChoiceSchema = z.object({ did: DID, checked: z.boolean() }).strict()

async function getHandler(_request: NextRequest, _data: unknown, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    return NextResponse.json({ certifiers: await certifiersFor(userId) })
  } catch (error) {
    logger.logError('API', 'GET /api/users/certifiers', error instanceof Error ? error : new Error(String(error)), userId || 'unknown', {
      context: 'Reading certifiers',
    })
    return internalErrorResponse(error, 'Failed to read certifiers')
  }
}

async function putHandler(_request: NextRequest, data: z.infer<typeof ChoiceSchema>, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    if (!(await setCertifierChoice(userId, data.did, data.checked))) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Unknown certifier')
    }
    logger.logInfo('API', 'PUT /api/users/certifiers', 'Certifier choice saved', userId, { checked: data.checked })
    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.logError('API', 'PUT /api/users/certifiers', error instanceof Error ? error : new Error(String(error)), userId || 'unknown', {
      context: 'Saving certifier choice',
    })
    return internalErrorResponse(error, 'Failed to save certifier choice')
  }
}

export const GET = withValidation(z.object({}), getHandler, {
  requireAuth: true,
  applySecurityChecks: false, // Pas de corps sur un GET
  validateQueryParams: true,
})

export const PUT = withValidation(ChoiceSchema, putHandler, {
  requireAuth: true,
  applySecurityChecks: true,
  validateQueryParams: true,
})
