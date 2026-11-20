import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { withValidation } from '@/lib/validation/middleware'
import { markIdentityNoticeSeen, saveMemberIdentityChoice } from '@/lib/services/memberIdentityService'

/**
 * POST /api/users/identity — Réglages › Mon nom et ma photo (29/10 ; migration 102).
 *
 * Corps : UN changement à la fois — `{ nameAccountId }` (le compte dont on montre le nom),
 * `{ photoAccountId }` (le compte Bluesky ou Mastodon dont on montre la photo), `{ separate }`
 * (« Montrer mes comptes séparément ») ou `{ noticeSeen: true }` (la sheet « Un seul nom pour vos
 * comptes » vue, 103 → 200 `{ ok: true }`, même si elle l'était déjà). Un compte désigne une ligne
 * de `identity.platform_accounts` : le choix n'est écrit que si c'est un compte lié de la personne
 * de la session (on ne peut jamais inventer un nom).
 *
 * 200 { settings: IdentitySettings } — l'identité relue après l'écriture (src/lib/v3/memberIdentity.ts)
 * 400 ERR_SRV_VALIDATION — corps refusé, ou compte qui n'est pas un choix possible (inconnu, d'autrui,
 *     délié entre-temps : la même réponse)
 * 401 ERR_AUTH_REQUIRED · 429 ERR_SRV_RATE_LIMITED (60 / 5 min) · 500 ERR_SRV_INTERNAL (sans 102 compris)
 */
const ROUTE = 'POST /api/users/identity'

const AccountId = z.string().uuid()
const IdentityChoiceSchema = z.union([
  z.object({ nameAccountId: AccountId }).strict(),
  z.object({ photoAccountId: AccountId }).strict(),
  z.object({ separate: z.boolean() }).strict(),
  z.object({ noticeSeen: z.literal(true) }).strict(),
])

async function handler(_request: NextRequest, data: z.infer<typeof IdentityChoiceSchema>, session: any) {
  const userId: string | undefined = session?.user?.id
  try {
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    if ('noticeSeen' in data) {
      await markIdentityNoticeSeen(userId)
      return NextResponse.json({ ok: true })
    }
    const settings = await saveMemberIdentityChoice(userId, data)
    if (!settings) return apiError(400, 'ERR_SRV_VALIDATION', 'Not a linked account of this member')
    logger.logInfo('API', ROUTE, 'Identity choice saved', userId, { field: Object.keys(data)[0] })
    return NextResponse.json({ settings })
  } catch (error) {
    logger.logError('API', ROUTE, error instanceof Error ? error : new Error(String(error)), userId || 'unknown', {
      context: 'Saving identity choice',
    })
    return internalErrorResponse(error, 'Failed to save identity choice')
  }
}

export const POST = withValidation(IdentityChoiceSchema, handler, {
  requireAuth: true,
  applySecurityChecks: true,
  validateQueryParams: true,
})
