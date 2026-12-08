import { NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { internalErrorResponse } from '@/lib/api-errors'
import { dropTransferChoices, readTransferChoices } from '@/lib/services/accountTransferChoices'

/**
 * L'écran « reprendre vos choix » d'un rattachement de compte (docs/etat/ETAT_transfert_compte.md).
 * GET : les choix de l'ancien profil qui diffèrent d'ici (gardés une heure côté serveur, sous la
 * session) ; `{ choices: [] }` s'il n'y en a pas. DELETE : « Plus tard », ou après la validation —
 * rien ne change, ils sont oubliés. Chaque valeur approuvée passe par la route des Réglages qui la
 * gère (origine `transfer`).
 */

const EmptySchema = z.object({}).strict()

async function readHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  const userId = session?.user?.id as string
  try {
    const stored = await readTransferChoices(userId)
    return NextResponse.json(stored ?? { choices: [], email: null }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    logger.logError('API', 'GET /api/auth/transfer/choices', error instanceof Error ? error : new Error(String(error)), userId)
    return internalErrorResponse(error, 'Failed to read transfer choices')
  }
}

async function dropHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  await dropTransferChoices(session?.user?.id as string)
  return NextResponse.json({ success: true })
}

export const GET = withValidation(EmptySchema, readHandler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  customRateLimit: { windowMs: 5 * 60_000, maxRequests: 60 },
})

export const DELETE = withValidation(EmptySchema, dropHandler, {
  requireAuth: true,
  applySecurityChecks: false,
  customRateLimit: { windowMs: 5 * 60_000, maxRequests: 60 },
})
