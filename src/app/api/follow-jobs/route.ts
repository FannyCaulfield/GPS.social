import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { followJobService } from '@/lib/services/followJobService'
import { AUTOMATIC_FOLLOW_MOMENTS, FOLLOW_NETWORKS } from '@/lib/types/followJob'
import { MAP_SCREEN_MAX } from '@/lib/types/graphMap'

/**
 * POST /api/follow-jobs — suivre depuis l'écran Relations v3 : une ligne, la sélection, ou tout
 * À suivre. Un seul chemin : un job worker, dans une file dédiée (décision du 23/09/2026).
 *
 * Corps : { identityIds: uuid[1..1000], networks?: ('bluesky'|'mastodon')[] }
 *      ou { all: true, networks?: […] }
 *      ou { feedAuthor: uuid, networks?: […] } — suivre l'auteur d'un post du feed (F8, 059) :
 *         `follow.identityId` de POST /api/contents/author. La base n'accepte qu'un auteur dont
 *         les posts sont partagés ; toute autre identité → { job: null }.
 *      ou { searchAccount: uuid, networks?: […] } — suivre un résultat de la recherche (064) :
 *         `identityId` de GET /api/search, ou `follow.identityId` de GET /api/search/profile (la clé de
 *         suivi d'une personne morale non membre, 209). La base n'accepte qu'une personne montrable à
 *         un inconnu ou une clé de suivi ; toute autre identité → { job: null }. Le job porte `triggered_by = search`.
 *      ou { automatic: 'onboarding' | 'sync_done' | 'catchup' } — « tout suivre » relancé sans clic pour
 *         un membre en reconnexion automatique (17/12) : fin de l'onboarding, fin d'une récupération,
 *         rattrapage à l'ouverture de Relations. Réglage à false, file fermée, ou rattrapage pas dû (un
 *         suivi en cours, un suivi automatique fini depuis moins de 24 h) → { job: null }, jamais 503.
 *         La question « on continue ? » pas encore répondue (18/12) → { job: null, confirm: true }.
 *         Le job porte `triggered_by = automatic_reconnect`.
 *      ou { mapAccounts: uuid[1..100], networks?: […] } — suivre la sélection du « @ » de la carte
 *         (075) : `identityId` des lignes de GET /api/graph/v3/map/screen. La base ne garde que
 *         les personnes montrables aux niveaux graph et legal, suivables ; les autres sont
 *         ignorées. Le job porte `triggered_by = map`.
 * `identityIds` = `follow.identityId` des lignes de GET /api/my_network?tab=to_follow (archive X et
 * syncs, migration 048). RIEN d'autre n'est accepté du navigateur : handles, DID et instance sont
 * résolus en base. Une identité qui n'est pas dans À suivre de la personne est ignorée.
 *
 * 200 { job: FollowJobView } — job créé, ou cibles ajoutées au job déjà en cours de la personne
 * 200 { job: null } — rien à suivre (déjà suivi, introuvable, ou aucun réseau lié)
 * 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 · 500
 * 503 ERR_SRV_UNAVAILABLE — base injoignable, ou file pas encore ouverte (FOLLOW_JOBS_ENABLED)
 *
 * La suite se lit sur le SSE `followJob` et sur GET /api/follow-jobs/status.
 * POST /api/migrate/send_follow reste tel quel pour /reconnect.
 */
const ROUTE = 'POST /api/follow-jobs'

const NetworksSchema = z.array(z.enum(FOLLOW_NETWORKS)).min(1).max(FOLLOW_NETWORKS.length).optional()

const BodySchema = z.union([
  z.object({
    identityIds: z.array(z.string().uuid()).min(1).max(1000),
    networks: NetworksSchema,
  }).strict(),
  z.object({
    all: z.literal(true),
    networks: NetworksSchema,
  }).strict(),
  z.object({
    feedAuthor: z.string().uuid(),
    networks: NetworksSchema,
  }).strict(),
  z.object({
    searchAccount: z.string().uuid(),
    networks: NetworksSchema,
  }).strict(),
  z.object({
    mapAccounts: z.array(z.string().uuid()).min(1).max(MAP_SCREEN_MAX),
    networks: NetworksSchema,
  }).strict(),
  z.object({
    automatic: z.enum(AUTOMATIC_FOLLOW_MOMENTS),
  }).strict(),
])

async function startFollowJob(_request: NextRequest, data: z.infer<typeof BodySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Relu ici aussi : rien de ce que la route transmet à la base ne dépend du seul middleware.
    const body = BodySchema.safeParse(data)
    if (!body.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'Request body validation failed')
    }

    if ('feedAuthor' in body.data) {
      const job = await followJobService.startFeedAuthor(session.user.id, body.data.feedAuthor, body.data.networks ?? null)
      return NextResponse.json({ job })
    }

    if ('searchAccount' in body.data) {
      const job = await followJobService.startSearchAccount(session.user.id, body.data.searchAccount, body.data.networks ?? null)
      return NextResponse.json({ job })
    }

    if ('automatic' in body.data) {
      const { job, confirm } = await followJobService.startAutomatic(session.user.id, body.data.automatic)
      return NextResponse.json(confirm ? { job, confirm: true } : { job })
    }

    if ('mapAccounts' in body.data) {
      const job = await followJobService.startMapAccounts(session.user.id, [...new Set(body.data.mapAccounts)], body.data.networks ?? null)
      return NextResponse.json({ job })
    }

    const identityIds = 'identityIds' in body.data ? [...new Set(body.data.identityIds)] : null
    const job = await followJobService.start(session.user.id, identityIds, body.data.networks ?? null, 'relations')
    return NextResponse.json({ job })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to start follow job' })
    }
    return internalErrorResponse(error, 'Failed to start follow job')
  }
}

export const POST = withValidation(
  BodySchema,
  startFollowJob,
  {
    requireAuth: true,
    applySecurityChecks: true,
    validateQueryParams: true,
    queryParamsSchema: z.object({}).strict(),
  }
)
