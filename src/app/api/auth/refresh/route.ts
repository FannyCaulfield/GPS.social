import { NextResponse } from "next/server"
import { auth } from "@/app/auth"
import { AccountService } from "@/lib/services/accountService"
import logger from '@/lib/log_utils'
import { withValidation } from "@/lib/validation/middleware"
import { z } from "zod"
import { apiError, internalErrorResponse } from '@/lib/api-errors'

// Schéma vide car cet endpoint n'a pas besoin de données d'entrée
const EmptySchema = z.object({}).strict()

async function refreshHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      logger.logWarning('API', 'POST /api/auth/refresh', 'Unauthorized access attempt')
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized')
    }

    const accountService = new AccountService()
    const results: { bluesky?: any; mastodon?: any } = {}
    const invalidProviders: string[] = []
    let blueskyErrorCode: string | undefined;
    
    // Vérifier Bluesky si l'utilisateur a un compte
    if (session.user.bluesky_username) {
      results.bluesky = await accountService.verifyAndRefreshBlueskyToken(session.user.id)
      if (results.bluesky.requiresReauth) {
        invalidProviders.push('bluesky')
        blueskyErrorCode = results.bluesky.errorCode
      }
    }

    // Vérifier Mastodon si l'utilisateur a un compte
    let mastodonErrorCode: string | undefined;
    if (session.user.mastodon_username) {
      results.mastodon = await accountService.verifyAndRefreshMastodonToken(session.user.id)
      if (results.mastodon.requiresReauth) {
        invalidProviders.push('mastodon')
        mastodonErrorCode = results.mastodon.errorCode
      }
    }

    // Si aucun compte n'est configuré
    if (!session.user.bluesky_username && !session.user.mastodon_username) {
      return NextResponse.json({ 
        success: false,
        error: 'No social accounts configured',
        code: 'ERR_AUTH_PROVIDER_MISSING',
      })
    }

    // Si des providers nécessitent une réauthentification
    if (invalidProviders.length > 0) {
      logger.logWarning('API', 'POST /api/auth/refresh', 'Reauth required for providers', session.user.id, { 
        providers: invalidProviders,
        blueskyErrorCode,
        mastodonErrorCode 
      })
      return apiError(401, 'ERR_AUTH_REAUTH_REQUIRED', 'Token refresh failed', {
        success: false,
        requiresReauth: true,
        providers: invalidProviders,
        errorCode: blueskyErrorCode ?? mastodonErrorCode,
      })
    }

    // Tout s'est bien passé
    logger.logInfo('API', 'POST /api/auth/refresh', 'Tokens refreshed successfully', session.user.id)
    return NextResponse.json({ 
      success: true,
      results
    })
  } catch (error) {
    const userId = session?.user?.id || 'unknown'
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'POST /api/auth/refresh', err, userId)
    
    return internalErrorResponse(error, 'Failed to refresh tokens')
  }
}

// Configuration du middleware de validation
export const POST = withValidation(
  EmptySchema,
  refreshHandler,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de données à valider
    skipRateLimit: false
  }
)