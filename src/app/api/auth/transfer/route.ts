import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { ApiError, internalErrorResponse } from '@/lib/api-errors'
import { ACCOUNT_TRANSFER_COOKIE } from '@/lib/auth/accountTransferProof'
import { confirmTransfer, getTransferOffer } from '@/lib/services/accountTransferService'

/**
 * Rattacher ici un compte déjà pris par un autre profil (docs/etat/ETAT_transfert_compte.md).
 * GET : la proposition (le compte, ce qui part avec lui) ; POST : « Rattacher ici ».
 * Rien n'est lu dans l'URL ni dans le corps : la preuve de la connexion est côté serveur, sa clé
 * dans un cookie httpOnly signé, et la session doit être le profil d'où l'on a demandé.
 * Erreurs : 410 ERR_AUTH_TRANSFER_EXPIRED (plus de preuve valable), 409 ERR_AUTH_TRANSFER_JOB_RUNNING
 * (un job de l'autre profil attend ou tourne), 500 ERR_SRV_INTERNAL.
 */

const EmptySchema = z.object({}).strict()

async function transferCookie(): Promise<string | undefined> {
  return (await cookies()).get(ACCOUNT_TRANSFER_COOKIE)?.value
}

function failure(error: unknown, action: string, userId: string | undefined): NextResponse {
  if (error instanceof ApiError) return error.toResponse()
  logger.logError('API', action, error instanceof Error ? error : new Error(String(error)), userId)
  return internalErrorResponse(error, 'Account transfer failed')
}

async function offerHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  const userId = session?.user?.id as string | undefined
  try {
    const offer = await getTransferOffer(await transferCookie(), userId!)
    return NextResponse.json({ offer }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return failure(error, 'GET /api/auth/transfer', userId)
  }
}

async function confirmHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  const userId = session?.user?.id as string | undefined
  try {
    const done = await confirmTransfer(await transferCookie(), userId!)
    const response = NextResponse.json(done)
    // La preuve est consommée : son cookie part avec elle.
    response.cookies.delete(ACCOUNT_TRANSFER_COOKIE)
    return response
  } catch (error) {
    return failure(error, 'POST /api/auth/transfer', userId)
  }
}

export const GET = withValidation(EmptySchema, offerHandler, {
  requireAuth: true,
  applySecurityChecks: false,
  validateQueryParams: true,
  customRateLimit: { windowMs: 5 * 60_000, maxRequests: 60 },
})

export const POST = withValidation(EmptySchema, confirmHandler, {
  requireAuth: true,
  applySecurityChecks: true,
  customRateLimit: { windowMs: 5 * 60_000, maxRequests: 20 },
})
