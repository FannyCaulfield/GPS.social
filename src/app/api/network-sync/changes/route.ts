import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { pgSyncChangesRepository } from '@/lib/repositories/network/pg-sync-changes-repository'
import type { SyncChangesResponse } from '@/lib/types/syncChanges'

/**
 * GET /api/network-sync/changes?jobs=<id>,<id> — ce que des syncs Bluesky / Mastodon ont changé
 * depuis le précédent (bandeau de fin de récupération de l'app, 05/11/2026).
 *
 * 200 { changes: [{ provider, firstImport, followings: { added, removed }, followers: { added, removed } }] }
 * - une entrée par réseau des jobs reçus, s'ils appartiennent à la personne de la session (ni
 *   annulés ni en échec) ; un job inconnu, d'autrui, YouTube : rien pour lui. Un job en cours :
 *   `firstImport` est juste, les comptes ne le sont qu'à la fin ;
 * - `firstImport` : aucune relation de ce réseau avant ces jobs (le bandeau garde alors les totaux) ;
 * - `removed` null : le sens a été lu jusqu'au plafond de pages du worker, le compte serait faux.
 *
 * Calcul : network.get_sync_changes (migration 120). Ids : ceux de GET /api/network-sync/status,
 * 10 au plus, chiffres séparés par des virgules.
 */
const QuerySchema = z
  .object({
    jobs: z.string().regex(/^\d{1,19}(,\d{1,19}){0,9}$/),
  })
  .strict()

async function getSyncChanges(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    const jobs = [...new Set((request.nextUrl.searchParams.get('jobs') ?? '').split(','))]
    const changes = await pgSyncChangesRepository.getChanges(session.user.id, jobs)
    return NextResponse.json({ changes } satisfies SyncChangesResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/network-sync/changes', err, session?.user?.id || 'unknown', {
      context: 'Failed to compute sync changes',
    })
    return internalErrorResponse(error, 'Failed to fetch sync changes')
  }
}

export const GET = withValidation(
  z.object({}),
  getSyncChanges,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
  }
)
