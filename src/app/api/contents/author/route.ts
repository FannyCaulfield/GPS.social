import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { feedAuthorService } from '@/lib/services/feedAuthorService'
import { verifyFeedAuthorProof } from '@/lib/services/feedAuthorProof'
import type { FeedAuthorProfileResponse } from '@/lib/types/feedAuthor'
import { FeedAuthorBodySchema, feedAuthorLookup } from '@/lib/v3/feedAuthor'

/**
 * POST /api/contents/author — la carte de profil de l'auteur d'un post du feed (F8).
 *
 * Corps : { platform: 'bluesky' | 'mastodon', uri, handle, proof } — ceux du post, tels que
 * GET /api/contents/feed les sert. Ils ne servent qu'à DÉSIGNER l'auteur (Bluesky : le DID de
 * l'`uri` ; Mastodon : `nom@instance`) : l'identité, ses comptes, la relation avec moi et les
 * cibles à suivre viennent de la base (network.feed_author_profile, migration 059).
 * `proof` : la preuve que cet auteur a été servi à CETTE personne
 * (`feedAuthorProof.ts`). Absente, d'une autre personne, d'un autre compte ou expirée :
 * `{ profile: null }`, comme un inconnu, sans lire la base — la route ne dit rien d'un
 * compte qu'on ne lui a pas montré.
 * Une lecture en POST : une adresse de statut ou un hôte en punycode (`--`) ne passe pas les
 * filtres de sécurité des paramètres d'URL.
 *
 * 200 { profile } — la forme d'une ligne de GET /api/my_network, `relation` pouvant être null,
 *     plus `self`. `follow.identityId` est ce que POST /api/follow-jobs attend (`feedAuthor`).
 * 200 { profile: null } — preuve manquante ou refusée, auteur absent du dictionnaire, ou qui ne
 *     partage plus ses posts (un compte modéré a sa carte comme les autres, migration 093)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (120 / 5 min) · 500 · 503
 */
const ROUTE = 'POST /api/contents/author'

async function handler(_request: NextRequest, data: z.infer<typeof FeedAuthorBodySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : `uri` et `handle` sont exclus des filtres du middleware.
    const body = FeedAuthorBodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    const lookup = feedAuthorLookup(body.data.platform, body.data.uri, body.data.handle)
    const served = lookup !== null && verifyFeedAuthorProof(body.data.proof, session.user.id, lookup)
    const profile = served ? await feedAuthorService.getProfile(session.user.id, lookup) : null
    return NextResponse.json({ profile } satisfies FeedAuthorProfileResponse)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read feed author' })
    }
    return internalErrorResponse(error, 'Failed to read feed author')
  }
}

export const POST = withValidation(
  FeedAuthorBodySchema,
  handler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    excludeFromSecurityChecks: ['uri', 'handle'],
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
