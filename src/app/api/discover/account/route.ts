import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse, type ApiErrorBody } from '@/lib/api-errors'
import { discoverService } from '@/lib/services/discoverService'
import type { GraphMapAccountResponse } from '@/lib/types/graphMap'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'
import { DISCOVER_NO_STORE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/account?v=<version>&key=<i:… | x:…> — la position d'une personne que la carte
 * nomme (« Explorer incognito ») : une organisation trouvée par la recherche, un compte influent d'une
 * fiche (16/11) — la carte centrée sur elle, sa balise. network.map_account (118), le filtre des
 * noms de la carte : visible sur le graphe ou personne morale, placée dans la version en cours.
 *
 * 200 { version, account: { key, name, x, y, community } } (GraphMapAccountResponse) — la version
 * en cours : l'écran compare avec la sienne.
 * 404 ERR_GRAPH_NODE_NOT_FOUND, **identique** pour tout ce que la carte ne nomme pas (inconnu, non
 *   consentant, sans nœud, 118 absente, aucune version).
 * 400 ERR_SRV_VALIDATION · 429 ERR_SRV_RATE_LIMITED (60 / 5 min par IP) · 503 · 500
 * `private, no-store`, `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/account'

const QuerySchema = z
  .object({
    v: z.string().regex(/^[1-9][0-9]{0,8}$/),
    key: z.string().regex(SEARCH_PERSON_KEY_PATTERN),
  })
  .strict()

async function account(request: NextRequest) {
  try {
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const response = await discoverService.account(params.data.key)
    if (!response) {
      return NextResponse.json(
        { error: 'No map position for this account', code: 'ERR_GRAPH_NODE_NOT_FOUND' } satisfies ApiErrorBody,
        { status: 404, headers: { 'Cache-Control': DISCOVER_NO_STORE } },
      )
    }
    return NextResponse.json(response satisfies GraphMapAccountResponse, {
      headers: { 'Cache-Control': DISCOVER_NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read public account position' })
    }
    return internalErrorResponse(error, 'Failed to read public account position')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  account,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
