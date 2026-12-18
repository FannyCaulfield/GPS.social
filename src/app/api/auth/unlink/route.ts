 import { NextResponse } from "next/server"
import logger from '@/lib/log_utils'
import { withValidation } from "@/lib/validation/middleware"
import { z } from "zod"
import { pgAccountRepository } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import {
  cancelQueuedNetworkSyncJobs,
  deleteNetworkEdgesByUserId,
} from '@/lib/repositories/jobs/networkCleanupRepository'
import { apiError, internalErrorResponse, type ApiErrorCode } from '@/lib/api-errors'
import { notifyFeedConsentChange, toFeedConsentAccount } from '@/lib/consent/feed-consent-notifier'
import { recordMemberHistory } from '@/lib/services/memberHistoryService'
import { linkedAccountLabel } from '@/lib/v3/memberHistory'
import { clearMemberPlaceCaches } from '@/lib/services/memberPlaceCache'
import { deleteBlueskySession } from '@/lib/services/blueskyOAuthClient'
import { pgFollowJobsRepository } from '@/lib/repositories/jobs/pg-follow-jobs-repository'

// Classe d'erreur pour la déliaison de compte (interne au module)
class UnlinkError extends Error {
  constructor(
    message: string,
    public code: ApiErrorCode,
    public status: number = 400
  ) {
    super(message)
    this.name = 'UnlinkError'
  }
}

// Schéma de validation pour la requête de déliaison de compte
const UnlinkSchema = z.object({
  provider: z.string().refine(
    (val) => ['twitter', 'bluesky', 'mastodon', 'youtube', 'linkedin'].includes(val),
    { message: "Provider must be one of: twitter, bluesky, mastodon, youtube, linkedin" }
  )
}).strict()

// Type pour les données validées
type UnlinkRequest = z.infer<typeof UnlinkSchema>

type UnlinkProvider = 'twitter' | 'bluesky' | 'mastodon' | 'youtube' | 'linkedin'

async function unlinkHandler(_req: Request, data: UnlinkRequest, session: any) {
  try {
    if (!session?.user?.id) {
      logger.logWarning('API', 'POST /api/auth/unlink', 'Unauthorized access attempt')
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized')
    }
    
    const userId = session.user.id
    const provider = data.provider as UnlinkProvider

    const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId)
    const matchingSocialAccount = socialAccounts.find((account) => account.provider === provider)
    
    // Vérifier si le compte est lié (type-safe)
    if (!matchingSocialAccount?.provider_account_id) {
      logger.logWarning('API', 'POST /api/auth/unlink', 'Account not found for provider', userId, { provider })
      return apiError(400, 'ERR_AUTH_NOT_LINKED', 'Account not found')
    }
    
    // Vérifier si c'est le dernier compte lié
    const linkedProviders = socialAccounts.length
    
    if (linkedProviders <= 1) {
      logger.logWarning('API', 'POST /api/auth/unlink', 'Cannot unlink last account', userId, { provider })
      throw new UnlinkError('Cannot unlink last account', 'ERR_AUTH_LAST_ACCOUNT', 400)
    }

    // F13, règle 6 : un compte Bluesky / Mastodon qui part ne doit plus être servi dans les feeds.
    // Le service est prévenu AVANT l'effacement, pour ce seul compte (les autres comptes de la
    // personne gardent leur consentement ; la réconciliation du worker réaligne ensuite). Jamais
    // bloquant : le notifier ne lève pas, et une lecture en échec ne bloque pas la déliaison.
    if (provider === 'bluesky' || provider === 'mastodon') {
      try {
        // Le compte qui part est celui que la route efface plus bas (matchingSocialAccount), pas
        // tous les comptes du réseau : avec deux comptes Mastodon liés, l'autre reste consentant
        // (29/10/2026 ; avant, les posts des deux étaient supprimés côté service).
        const leavingAccount = toFeedConsentAccount(matchingSocialAccount)
        const leaving = leavingAccount ? [leavingAccount] : []
        if (leaving.length > 0) await notifyFeedConsentChange(userId, false, undefined, { accounts: leaving })
      } catch (feedErr) {
        logger.logWarning('API', 'POST /api/auth/unlink', 'Feed service not notified of the unlink (non-blocking)', userId, {
          provider,
          error: feedErr instanceof Error ? feedErr.message : String(feedErr),
        })
      }
    }

    try {
      if (provider === 'bluesky') {
        await cancelQueuedNetworkSyncJobs(userId, 'bluesky')
        await deleteNetworkEdgesByUserId(userId, 'bluesky')
      }

      if (provider === 'mastodon') {
        await cancelQueuedNetworkSyncJobs(userId, 'mastodon')
        await deleteNetworkEdgesByUserId(userId, 'mastodon')
      }

      if (provider === 'youtube') {
        await cancelQueuedNetworkSyncJobs(userId, 'youtube')
        await deleteNetworkEdgesByUserId(userId, 'youtube')
      }
    } catch (cleanupErr) {
      logger.logError('API', 'POST /api/auth/unlink', 'Error cleaning network sync data during unlink', userId, {
        provider,
        error: cleanupErr,
      })
      throw new UnlinkError('Database error', 'ERR_SRV_INTERNAL', 500)
    }
    
    // Vérifier si c'est une instance Piaille pour Mastodon
    const isPiaille = provider === 'mastodon' && matchingSocialAccount.instance === 'piaille.fr'
    
    // Supprimer les jetons (accounts) puis le compte lié (social_accounts). Une ligne absente de
    // `accounts` n'est pas une erreur (getProviderAccount rend null) ; une suppression qui échoue en
    // est une : répondre « délié » laisserait en base des jetons que la personne croit retirés.
    try {
      // Bluesky : la session OAuth (jetons DPoP, "next-auth".bluesky_oauth_sessions) part aussi. Avant,
      // elle restait en base après la déliaison (18/12/2026).
      if (provider === 'bluesky') {
        await deleteBlueskySession(matchingSocialAccount.provider_account_id)
      }
      const providerForAccounts = isPiaille ? 'piaille' : provider
      const account = await pgAccountRepository.getProviderAccount(providerForAccounts, userId)
      if (account) {
        await pgAccountRepository.deleteAccount(providerForAccounts, account.provider_account_id, userId)
      }
      await pgSocialAccountRepository.deleteSocialAccount(
        userId,
        provider,
        matchingSocialAccount.provider_account_id,
        matchingSocialAccount.instance
      )
    } catch (deleteErr) {
      logger.logError('API', 'POST /api/auth/unlink', 'Error deleting account', userId, { provider, error: deleteErr })
      throw new UnlinkError('Database error', 'ERR_SRV_INTERNAL', 500)
    }

    // Un suivi en cours ne vise plus le réseau délié (198) : ses lignes en attente sont retirées, un job
    // en pause reprend pour suivre le reste ou se clore. Sans ça, le worker finissait le job en « Reconnectez
    // Bluesky » (18/12/2026). Après la suppression du compte : la fonction ne fait rien tant qu'un compte du
    // réseau reste lié. Jamais bloquant (migration absente : la déliaison est faite quand même).
    if (provider === 'bluesky' || provider === 'mastodon') {
      try {
        const removed = await pgFollowJobsRepository.dropUnlinkedNetwork(userId, provider)
        if (removed > 0) {
          logger.logInfo('API', 'POST /api/auth/unlink', 'Pending follows on the unlinked network removed from the active follow job', userId, { provider, removed })
        }
      } catch (jobErr) {
        logger.logWarning('API', 'POST /api/auth/unlink', 'Active follow job not updated after the unlink (non-blocking)', userId, {
          provider,
          error: jobErr instanceof Error ? jobErr.message : String(jobErr),
        })
      }
    }

    // « Ma communauté » (185) : délier X (ou un réseau dont les abonnements comptaient) change ma
    // place ; la carte et les pastilles du feed la relisent. Jamais bloquant.
    await clearMemberPlaceCaches(userId, 'unlink')

    // Journal de « Votre historique » (136), après la suppression réussie ; jamais bloquant.
    // Pas d'équivalent dans DELETE /api/delete : la cascade du compte efface le journal.
    await recordMemberHistory({
      userId,
      kind: 'account_unlink',
      platform: provider,
      detail: { account: linkedAccountLabel(matchingSocialAccount) },
    }).catch((historyErr) => {
      logger.logWarning('API', 'POST /api/auth/unlink', 'Member history not recorded (non-blocking)', userId, {
        provider,
        error: historyErr instanceof Error ? historyErr.message : String(historyErr),
      })
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    const userId = session?.user?.id || 'unknown'
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'POST /api/auth/unlink', err, userId, {
      name: err.name,
      message: err.message
    })
    if (error instanceof UnlinkError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      )
    }
    
    return internalErrorResponse(error, 'Failed to unlink account')
  }
}

// Configuration du middleware de validation
export const POST = withValidation(
  UnlinkSchema,
  unlinkHandler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    skipRateLimit: false
  }
)