import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { myNetworkService } from '@/lib/services/myNetworkService'
import { MY_NETWORK_DEFAULT_LIMIT, MY_NETWORK_MAX_LIMIT, MY_NETWORK_SECTIONS, MY_NETWORK_TABS } from '@/lib/types/myNetwork'
import { MY_NETWORK_CURSOR_PATTERN } from '@/lib/v3/myNetworkCursor'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'
import { NETWORKS_PARAM_PATTERN, RELATIONS_FILTER_NETWORKS, parseNetworksParam } from '@/lib/v3/networkFilter'

/**
 * GET /api/my_network?tab=to_follow|followers|following|mutual&cursor=<opaque>&limit=<1..100>
 * — les quatre onglets de l'écran Relations v3, et eux seuls.
 *
 * 200 { tab, items: MyNetworkItem[], nextCursor, linked: { bluesky, mastodon }, unlinked? } (MyNetworkResponse)
 * - chargement au scroll, curseur keyset, jamais d'OFFSET ni de total ; `limit` par défaut 50 ;
 * - une ligne par personne (dédoublonnage par identité), toutes sources, lignes sans nom masquées ;
 * - `to_follow` : suivis de l'archive X retrouvés sur Bluesky / Mastodon et pas encore suivis,
 *   plus récents en haut, avec ce que le job de follow attend (`follow`). Les contacts qu'on ne
 *   peut suivre que sur un réseau NON LIÉ ne sont pas dans `items` : la première page les renvoie
 *   dans `unlinked` (par réseau : le nombre et 3 lignes d'aperçu) ;
 * - `followers` / `following` / `mutual` : ordre stable du curseur (segment de source, puis clé) ;
 * - 052 : `to_follow` trié par PREMIÈRE APPARITION dans la liste, `newCount` sur la première page
 *   (« Nouveaux depuis votre dernière visite ») ; `following`, première page : `recent` (bloc
 *   « Suivis ces 7 derniers jours », 20 lignes) ; sa suite : `tab=following&section=recent&cursor=…`.
 * - 090 : `community=<n>` (entier ≥ 0), avec `tab=followers` seulement : Vous suit réduit aux
 *   personnes de cette communauté de la version en cours (un clic sur une pastille du bloc
 *   « Communautés de vos followers ») ; le curseur porte le filtre et la version du graphe.
 * - 122 (desktop DK5) : `sub=<C.k>` en plus de `community`, Vous suit réduit à cette
 *   sous-communauté (de `community`, dans la version en cours) ; le curseur porte aussi `sc`.
 *   Sans `sub`, rien ne change (ancienne fonction, ancien curseur).
 * - Filtrer par plateforme (Fanny, 18/12) : `networks=twitter,mastodon` (parmi twitter, bluesky, mastodon ; les
 *   trois = pas de filtre), sur les quatre onglets et avec `community` : les personnes qui ont un compte sur
 *   une plateforme cochée (À suivre : une cible Bluesky ou Mastodon cochée ; X seul = pas de filtre). La page
 *   se remplit en relisant la suite, 4 lectures au plus : elle peut sortir courte, voire vide, avec un
 *   `nextCursor`. Blocs « Connectez-vous » des seules plateformes cochées ; « Suivis ces 7 derniers jours »
 *   réduit à ses lignes gardées, sans suite. Aucune migration.
 * 400 ERR_SRV_VALIDATION : tab, limit ou curseur invalides (dont un curseur d'un autre onglet, d'un
 * autre filtre ou d'une autre version du graphe) ; `community` sur un autre onglet, ou hors du
 * catalogue de la version en cours ; `sub` sans `community`, d'une autre communauté ou absente de la
 * version. 503 ERR_SRV_UNAVAILABLE : page filtrée trop longue (plafond), catalogue ou
 * sous-communautés illisibles, 122 absente (filtre par sous-communauté).
 *
 * Calcul : network.my_network_page (migration 041), network.my_network_to_follow et
 * network.my_network_to_follow_unlinked (migration 045) ; filtrée par communauté, my_network_page à
 * 6 paramètres (090). Le
 * paramètre `cursor` (base64url) est exclu des filtres de sécurité des URL et validé par motif
 * ici, puis par schéma au décodage.
 */
const QuerySchema = z.object({
  tab: z.enum(MY_NETWORK_TABS),
  section: z.enum(MY_NETWORK_SECTIONS).optional(),
  cursor: z.string().regex(MY_NETWORK_CURSOR_PATTERN).optional(),
  limit: z.coerce.number().int().min(1).max(MY_NETWORK_MAX_LIMIT).optional(),
  // 090 : chiffres seulement (pas de « 1e1 » ni de « » vide que z.coerce accepterait).
  community: z.string().regex(/^\d{1,4}$/).transform(Number).optional(),
  // 122 : une sous-communauté `C.k` de `community`.
  sub: z.string().regex(SUB_COMMUNITY_KEY_PATTERN).optional(),
  // Filtrer par plateforme (18/12) : les plateformes cochées, séparées par des virgules.
  networks: z.string().regex(NETWORKS_PARAM_PATTERN).optional(),
}).strict()

async function getMyNetwork(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }

    // Le middleware valide les paramètres d'URL mais ne les transmet pas : on les relit.
    const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    // Le filtre par communauté n'existe que sur Vous suit (090).
    if (query.data.community !== undefined && query.data.tab !== 'followers') {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    // 122 : la sous-communauté seulement avec sa communauté (donc sur Vous suit seulement).
    if (query.data.sub !== undefined && query.data.community === undefined) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    const networks = parseNetworksParam(query.data.networks, RELATIONS_FILTER_NETWORKS)
    if (networks === 'invalid') {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }

    // Le bloc « Suivis ces 7 derniers jours » n'existe que sur Suivi.
    if (query.data.section === 'recent') {
      if (query.data.tab !== 'following') {
        return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
      }
      const recentPage = await myNetworkService.getRecentPage(
        session.user.id,
        { cursor: query.data.cursor ?? null, limit: query.data.limit ?? MY_NETWORK_DEFAULT_LIMIT },
        session.user.social_accounts,
      )
      return NextResponse.json(recentPage)
    }

    const page = await myNetworkService.getPage(
      session.user.id,
      {
        tab: query.data.tab,
        cursor: query.data.cursor ?? null,
        limit: query.data.limit ?? MY_NETWORK_DEFAULT_LIMIT,
        community: query.data.community ?? null,
        sub: query.data.sub ?? null,
        networks,
      },
      session.user.social_accounts,
    )
    return NextResponse.json(page)
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (!(err.name === 'ApiError')) {
      logger.logError('API', 'GET /api/my_network', err, session?.user?.id || 'unknown', {
        context: 'Failed to load my network page',
      })
    }
    return internalErrorResponse(error, 'Failed to fetch my network')
  }
}

export const GET = withValidation(
  z.object({}),
  getMyNetwork,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    excludeQueryParamsFromSecurity: ['cursor'],
  }
)
