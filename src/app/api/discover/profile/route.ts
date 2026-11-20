import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse, type ApiErrorBody } from '@/lib/api-errors'
import { discoverService } from '@/lib/services/discoverService'
import type { DiscoverProfileResponse } from '@/lib/types/discover'
import { SEARCH_PERSON_KEY_PATTERN } from '@/lib/types/search'
import { DISCOVER_NO_STORE, withNoindex } from '@/lib/v3/discoverRoute'

/**
 * GET /api/discover/profile?key=<i:… | x:…> — la carte de profil sans compte (« Explorer incognito »,
 * 16/11) : un nom de la carte, un compte influent d'une fiche, une organisation trouvée.
 * network.public_profile (144) : les personnes de la carte (118), leur nom, leur photo (personne morale ;
 * membre : son identité, 102), leur communauté et sous-communauté, **leurs réseaux sans pseudo ni
 * identifiant**. Rien d'autre : ni relations en commun, ni suivi, ni dernier post.
 *
 * 200 { profile: { key, name, avatarUrl, community, sub, networks } } (DiscoverProfileResponse)
 * 404 ERR_GRAPH_NODE_NOT_FOUND, **identique** pour tout ce que la carte ne nomme pas (inconnu, non
 *   consentant, sans nœud, 144 absente).
 * 400 ERR_SRV_VALIDATION · 429 ERR_SRV_RATE_LIMITED (120 / 5 min par IP) · 503 · 500
 * `private, no-store` (le consentement relu à chaque appel), `X-Robots-Tag: noindex`.
 */
const ROUTE = 'GET /api/discover/profile'

const QuerySchema = z.object({ key: z.string().regex(SEARCH_PERSON_KEY_PATTERN) }).strict()

async function profile(request: NextRequest) {
  try {
    const params = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    const read = await discoverService.profile(params.data.key)
    if (!read) {
      return NextResponse.json(
        { error: 'No public profile for this account', code: 'ERR_GRAPH_NODE_NOT_FOUND' } satisfies ApiErrorBody,
        { status: 404, headers: { 'Cache-Control': DISCOVER_NO_STORE } },
      )
    }
    return NextResponse.json({ profile: read } satisfies DiscoverProfileResponse, {
      headers: { 'Cache-Control': DISCOVER_NO_STORE },
    })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, 'anonymous', { context: 'Failed to read public profile' })
    }
    return internalErrorResponse(error, 'Failed to read public profile')
  }
}

export const GET = withNoindex(withPublicValidation(
  z.object({}),
  profile,
  {
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { identifier: 'ip', skipAuth: true },
  }
))
