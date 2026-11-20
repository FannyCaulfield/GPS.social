import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { discoverService } from '@/lib/services/discoverService'
import type { DiscoverSearchResponse } from '@/lib/types/discover'
import { parseSearchQuery } from '@/lib/v3/search'
import { DISCOVER_NO_STORE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/search?q=<saisie> — la recherche de la carte sans compte (« Explorer
 * incognito ») : les PERSONNES MORALES seulement (consent.public_accounts, par nom et pseudos X,
 * Bluesky, Mastodon ; 142), avec une place dans la version en cours. **Jamais un membre par son
 * nom** (16/11). Communautés et sous-communautés : cherchées par l'écran dans le catalogue
 * déjà chargé, sans appel.
 *
 * `q` : 3 à 64 caractères (un `@` initial retiré, comme la recherche des membres), sinon 400 ; 10
 * résultats au plus.
 * 200 { accounts: [{ key, name, handle, handleNetwork, avatarUrl, community }] } (DiscoverSearchResponse)
 * 400 ERR_SRV_VALIDATION · 429 ERR_SRV_RATE_LIMITED (60 / 5 min par IP)
 * 503 ERR_SRV_UNAVAILABLE (délai dépassé, 142 absente) · 500 ERR_SRV_INTERNAL
 * `private, no-store` (relue à chaque appel), `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/search'

// Borne large : la vraie règle (3..64 après nettoyage) est celle de parseSearchQuery.
const QuerySchema = z.object({ q: z.string().max(200) }).strict()

async function search(request: NextRequest) {
  try {
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    const parsed = params.success ? parseSearchQuery(params.data.q) : { ok: false as const }
    if (!parsed.ok || !parsed.query) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const accounts = await discoverService.search(parsed.query)
    return NextResponse.json({ accounts } satisfies DiscoverSearchResponse, {
      headers: { 'Cache-Control': DISCOVER_NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to search public accounts' })
    }
    return internalErrorResponse(error, 'Failed to search public accounts')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  search,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    // La saisie est un paramètre lié, cherchée par strpos : apostrophes et tirets passent.
    excludeQueryParamsFromSecurity: ['q'],
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
