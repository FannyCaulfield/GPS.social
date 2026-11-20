import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { onboardingResultsService } from '@/lib/services/onboardingResultsService'

/**
 * GET /api/onboarding/results — écran Résultat de l'onboarding v3, et lui seul.
 *
 * 200 { sources: [{ provider, status, contacts, matched, jobFinishedAt }] } (OnboardingResultsResponse)
 * - une entrée par source dont le DERNIER job est terminal (success, partial, failed,
 *   needs_reauth) ; sans job ou job en cours → absente ; `cancelled` est ignoré ;
 * - contacts = abonnés + abonnements dédoublonnés ; matched = ceux dont l'identité a un compte
 *   bluesky ou mastodon sur un autre réseau (définition de matching_found). YouTube et LinkedIn :
 *   matched toujours 0. Le pourcentage se calcule côté front ;
 * - failed / needs_reauth : présents, contacts et matched à 0, pas d'erreur HTTP ;
 * - Eurosky sous `bluesky`, compte Fediverse sous `fediverse`.
 *
 * Calcul : network.get_onboarding_results (migration 039). Cache Redis 5 min, clé par personne
 * et par état de ses jobs (voir onboardingResultsService).
 */
const QuerySchema = z.object({}).strict()

async function getOnboardingResults(_request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    const results = await onboardingResultsService.getResults(session.user.id, session.user.social_accounts)
    return NextResponse.json(results)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/onboarding/results', err, session?.user?.id || 'unknown', {
      context: 'Failed to compute onboarding results',
    })
    return internalErrorResponse(error, 'Failed to fetch onboarding results')
  }
}

export const GET = withValidation(
  z.object({}),
  getOnboardingResults,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
