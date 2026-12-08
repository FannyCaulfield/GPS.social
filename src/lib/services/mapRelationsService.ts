import { ApiError } from '@/lib/api-errors'
import logger from '@/lib/log_utils'
import { redis } from '@/lib/redis'
import { pgGraphMapRepository } from '@/lib/repositories/graph/pg-graph-map-repository'
import { communityCatalogService } from '@/lib/services/communityCatalogService'
import {
  getOwnFollowerCommunityStats,
  getOwnFollowerSubCommunityStats,
  statsKey,
  subCommunityShare,
  type FollowerSubCommunityStats,
} from '@/lib/services/followerCommunityStats'
import { graphMapService } from '@/lib/services/graphMapService'
import { memberIdentitiesByIdentityOf } from '@/lib/services/memberIdentityService'
import { relationsFingerprint } from '@/lib/services/relationsCountsService'
import { shownIdentity } from '@/lib/v3/memberIdentity'
import type {
  GraphMapRelationName,
  GraphMapRelationPointsResponse,
  GraphMapRelationsResponse,
  GraphMapRelationTab,
  GraphMapRelationTabPointsResponse,
  GraphVersion,
} from '@/lib/types/graphMap'
import { MAP_RELATION_TAB_POINT_STRIDE } from '@/lib/types/graphMap'

/** Les onglets où un compte d'une communauté masquée reste : ceux que je suis (Fanny, 05/12). */
const HIDDEN_KEPT_TABS: ReadonlySet<GraphMapRelationTab> = new Set<GraphMapRelationTab>(['following', 'mutual'])

/**
 * Vous suit et À suivre sans les comptes d'une communauté masquée (159 ; Fanny, 05/12) : ni point ni
 * nom sur la carte de Relations ; Suivi et Lien mutuel les gardent (je les suis). Catalogue illisible :
 * rien n'est retiré.
 */
async function withoutHiddenUnfollowed(response: GraphMapRelationTabPointsResponse): Promise<GraphMapRelationTabPointsResponse> {
  if (HIDDEN_KEPT_TABS.has(response.tab)) return response
  const hidden = await communityCatalogService.hidden().catch(() => new Set<number>())
  if (hidden.size === 0) return response
  const points: number[] = []
  for (let i = 0; i + MAP_RELATION_TAB_POINT_STRIDE <= response.points.length; i += MAP_RELATION_TAB_POINT_STRIDE) {
    if (hidden.has(response.points[i + 2])) continue
    points.push(...response.points.slice(i, i + MAP_RELATION_TAB_POINT_STRIDE))
  }
  return {
    ...response,
    points,
    total: points.length / MAP_RELATION_TAB_POINT_STRIDE,
    names: response.names.filter((name) => !hidden.has(name.community)),
  }
}

/**
 * Desktop DK5 — Relations dans le panneau desktop (06/11) : la carte en pourcentages et les
 * points de mes abonnés d'une communauté (modale « Vos relations dans <nom> »).
 *
 * Fichier à part de graphMapService : followerCommunityStats lit déjà graphMapService (la version
 * dans la clé de cache), l'inverse ferait une boucle d'imports.
 *
 * Cache :
 * - les pourcentages : AUCUN cache de plus — ceux de 046 et 084 sont déjà dans Redis, 10 min, par
 *   version, personne et empreinte des jobs (followerCommunityStats.ts) : le même chiffre que les
 *   pastilles et la fiche, au même moment ;
 * - les points : PAS dans Redis (choix de la session, 06/11). Ils changent avec mes abonnés (une
 *   synchro qui finit, un compte retrouvé) ; une clé par personne, version, communauté,
 *   sous-communauté et empreinte des jobs garderait jusqu'à ≈ 1 Mo par modale ouverte pour un
 *   gain que la mesure (schema_db/explain/desktop_DK5_relations.explain.sql) doit d'abord
 *   justifier. Si elle dépasse la seconde à chaud sur le plus gros réseau : une clé comme 046,
 *   10 min.
 *
 * Les onglets (06/11, migration 123) — l'onglet ouvert de Relations allume ses personnes et
 * les pourcentages le suivent :
 * - les parts de Suivi / Lien mutuel : network.map_relation_counts, dans Redis 10 min par
 *   version, personne, onglet et empreinte des jobs (la clé de followerCommunityStats.statsKey) —
 *   le même rythme que les parts de Vous suit. Une synchro qui finit change l'empreinte ; un
 *   suivi fait par GPS.social ne change pas l'univers (map_me lit l'archive X et les arêtes des
 *   synchros, pas les jobs de follow), rien à invalider de plus ;
 * - les points d'un onglet : PAS dans Redis (choix de la session, 06/11), comme ceux d'une
 *   communauté : jusqu'à 20 000 points (≈ 600 Ko de JSON) par personne et par onglet pour un gain
 *   que la mesure (schema_db/explain/desktop_DK5_tabs.explain.sql) doit d'abord justifier ; l'écran
 *   garde ce qu'il a lu par onglet. Si Suivi dépasse la seconde à chaud sur le plus gros réseau :
 *   une clé comme `me` (graph:map:me, 30 min) ;
 * - les noms d'un onglet (124) : PAS dans Redis non plus (≤ 1 000 noms, lus avec les points) ; le
 *   nom d'un membre est relu à chaque appel (102).
 *
 * À suivre (09/11, migration 125) — l'onglet allume aussi ses personnes (la liste ET les
 * blocs des réseaux non liés) et ses noms servent à l'infobulle :
 * - ses parts : dans Redis 10 min, mais sous l'empreinte de « Mes relations (x/y) »
 *   (relationsFingerprint : jobs d'import et de synchro + dernier job de follow) — son univers
 *   bouge avec les suivis faits par GPS.social, que l'empreinte des jobs seule ne voit pas ;
 * - sans 125, les fonctions refusent l'onglet (22023) : points, noms et parts VIDES (avertissement
 *   écrit par le repository), jamais une erreur ; rien n'est mis en cache.
 */

/** SQLSTATE : délai dépassé, fonction absente (122), colonne absente (version sans sous-communautés), paramètre refusé. */
const PG_QUERY_CANCELED = '57014'
const PG_UNDEFINED_FUNCTION = '42883'
const PG_UNDEFINED_COLUMN = '42703'
const PG_INVALID_PARAMETER_VALUE = '22023'

/** À suivre refusé par le SQL (22023) : 125 pas appliquée (les autres onglets n'y passent pas). */
function toFollowRefused(tab: GraphMapRelationTab, error: unknown): boolean {
  return tab === 'to_follow' && (error as { code?: unknown } | null)?.code === PG_INVALID_PARAMETER_VALUE
}

export const mapRelationsService = {
  /**
   * La part de mes abonnés par communauté (046) et par sous-communauté (084), en pour cent. null :
   * aucune version en cours. 046 en échec : 503 ERR_SRV_UNAVAILABLE ; 084 en échec : `subs: []`
   * et un avertissement, les communautés sortent quand même.
   * `tab` following / mutual (123) : la part de mes abonnements / liens mutuels
   * (map_relation_counts, en cache 10 min) ; délai dépassé ou 123 absente → 503. `to_follow` (125) :
   * la part de mes contacts À suivre, de même ; sans 125 (22023) : listes vides.
   */
  async relations(userId: string, tab: GraphMapRelationTab = 'followers'): Promise<GraphMapRelationsResponse | null> {
    const [response, hidden] = await Promise.all([this.allRelations(userId, tab), communityCatalogService.hidden()])
    if (!response || hidden.size === 0) return response
    // Les communautés masquées (159) et leurs sous-communautés ne sortent pas (pas de bulle à colorer).
    return {
      ...response,
      communities: response.communities.filter((c) => !hidden.has(c.community)),
      subs: response.subs.filter((s) => !hidden.has(Number(s.key.split('.')[0]))),
    }
  },

  /** `relations`, masquées comprises. */
  async allRelations(userId: string, tab: GraphMapRelationTab = 'followers'): Promise<GraphMapRelationsResponse | null> {
    const version = await graphMapService.currentVersion()
    if (!version) return null
    if (tab !== 'followers') return relationsOfTab(userId, tab, version)

    const [communityStats, subStats] = await Promise.all([
      getOwnFollowerCommunityStats(userId).catch((error) => ({ data: null, error })),
      getOwnFollowerSubCommunityStats(userId).catch((error): FollowerSubCommunityStats | null => {
        logger.logWarning('Service', 'mapRelationsService.relations',
          'Follower sub-community stats unavailable (084), communities only', userId,
          { reason: error instanceof Error ? error.message : String(error) })
        return null
      }),
    ])
    if (communityStats.error || !communityStats.data) {
      throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Follower community stats unavailable')
    }

    const communities = communityStats.data.communities.map(({ community, percentage }) => ({ community, share: percentage }))
    const subs: GraphMapRelationsResponse['subs'] = []
    for (const { sub } of subStats?.subs ?? []) {
      // Le calcul de la fiche d'une sous-communauté, au chiffre près.
      const share = subCommunityShare(subStats, sub)
      if (share !== null) subs.push({ key: sub, share })
    }
    return { version, tab: 'followers', communities, subs }
  },

  /**
   * Tous mes abonnés de la communauté (ou de la sous-communauté) en points (122) ; un autre onglet
   * (129, 10/11) : toutes les personnes de l'onglet dans la bulle. La communauté
   * doit être dans le catalogue de la version en cours ; la sous-communauté, une de ses
   * sous-communautés dans la version (graphMapService.clusters : toutes, nommées ou non). Hors
   * catalogue / hors version → 400 ; catalogue ou sous-communautés illisibles → 503. null : aucune
   * version en cours. Délai dépassé, 122 absente, version sans sous-communautés → 503.
   */
  async points(userId: string, community: number, sub: string | null, tab: GraphMapRelationTab = 'followers'): Promise<GraphMapRelationPointsResponse | null> {
    const catalog = await communityCatalogService.current()
    if (!catalog) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Community catalog unavailable')
    if (!catalog.communities.some((c) => c.id === community)) {
      throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown community')
    }
    if (sub !== null) {
      if (sub.split('.')[0] !== String(community)) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
      const clusters = await graphMapService.clusters().catch(() => null)
      if (!clusters) throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Sub-communities unavailable')
      if (!clusters.clusters.some((c) => c.key === sub && c.community === community)) {
        throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
      }
    }

    let read: Awaited<ReturnType<typeof pgGraphMapRepository.followerPoints>>
    try {
      read = await pgGraphMapRepository.followerPoints(userId, community, sub, tab)
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_QUERY_CANCELED || code === PG_UNDEFINED_FUNCTION || code === PG_UNDEFINED_COLUMN) {
        throw new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Follower points unavailable')
      }
      if (code === PG_INVALID_PARAMETER_VALUE) throw new ApiError(400, 'ERR_SRV_VALIDATION', 'Unknown sub-community')
      throw error
    }
    if (!read) return null
    return { version: read.version, tab, community, sub, total: read.total, found: read.found, points: read.points }
  },

  /**
   * Les personnes de l'onglet en points (123) : MAP_RELATION_TAB_POINTS_MAX au plus, les plus gros
   * degrés d'abord ; et leurs noms (124, 06/11) : MAP_RELATION_NAMES_MAX au plus, lus EN
   * PARALLÈLE, chacun dans sa transaction plafonnée à 10 s. null : aucune version en cours. Points :
   * délai dépassé, 123 absente → 503. Noms : JAMAIS bloquants — 124 absente, délai dépassé ou autre
   * panne → `names: []` (avertissement ou erreur au journal, écrits par le repository), les points
   * sortent quand même. À suivre sans 125 (22023) : l'onglet vide (`points: []`, `names: []`) dans
   * la version en cours, pas une erreur. Vous suit et À suivre : sans les comptes d'une communauté
   * masquée (159 ; Fanny, 05/12), ni point ni nom — ils ne restent que dans Suivi et Lien mutuel.
   */
  async tabPoints(userId: string, tab: GraphMapRelationTab): Promise<GraphMapRelationTabPointsResponse | null> {
    const [pointsRead, names] = await Promise.all([
      pgGraphMapRepository.relationTabPoints(userId, tab).then(
        (read) => ({ read, error: null as unknown }),
        (error: unknown) => ({ read: null, error }),
      ),
      relationTabNames(userId, tab),
    ])
    if (pointsRead.error !== null) {
      if (toFollowRefused(tab, pointsRead.error)) {
        // 125 absente : À suivre n'allume rien (l'avertissement est écrit par le repository).
        const version = await graphMapService.currentVersion()
        if (!version) return null
        return withoutHiddenUnfollowed({ version, tab, total: 0, truncated: false, points: [], names })
      }
      throw toUnavailable(pointsRead.error, 'Relation points unavailable')
    }
    const read = pointsRead.read
    if (!read) return null
    return withoutHiddenUnfollowed({ version: read.version, tab, total: read.total, truncated: read.truncated, points: read.points, names })
  },
}

/**
 * Les noms de l'onglet (124), clé `i:<identité>` ; le nom et la photo d'un membre = son identité
 * (102, sauf « séparément » ; la photo suit l'identité, même absente), comme les noms de la carte
 * (graphMapService.names) et les lignes de Relations. Une lecture pour tous les noms, jamais
 * bloquante (sans 102 : la règle de la liste, celle de 124). Toute panne de 124 → [].
 */
async function relationTabNames(userId: string, tab: GraphMapRelationTab): Promise<GraphMapRelationName[]> {
  let rows: Awaited<ReturnType<typeof pgGraphMapRepository.relationTabNames>>
  try {
    rows = await pgGraphMapRepository.relationTabNames(userId, tab)
  } catch {
    return []
  }
  if (rows.length === 0) return []
  const identities = await memberIdentitiesByIdentityOf(userId, rows.map((row) => row.identityId), 'mapRelationsService.tabPoints', { badges: false })
  return rows.map(({ identityId, name, avatarUrl, x, y, community }) => {
    const member = shownIdentity(identities.get(identityId))
    return member
      ? { key: `i:${identityId}`, name: member.name, avatarUrl: member.avatarUrl, x, y, community }
      : { key: `i:${identityId}`, name, avatarUrl, x, y, community }
  })
}

/** 10 min, comme les parts de Vous suit (followerCommunityStats). */
const TAB_SHARES_TTL_SECONDS = 600

type TabShares = Pick<GraphMapRelationsResponse, 'communities' | 'subs'>

/** Une part en pour cent, une décimale, dans [0, 100] — le calcul de 046 et de subCommunityShare. */
function share(n: number, total: number): number {
  return Math.min(100, Math.max(0, parseFloat(((n / total) * 100).toFixed(1))))
}

/**
 * Les parts de Suivi / Lien mutuel (123) depuis les comptes par (communauté, sous-communauté) : le
 * dénominateur = la somme des n (tous les nœuds de l'onglet présents dans le graphe, bruit compris,
 * comme 084) ; le bruit (sous-communauté NULL) compte dans sa communauté et dans le dénominateur,
 * jamais dans `subs`. Les plus grosses parts d'abord.
 */
export function tabShares(rows: ReadonlyArray<{ community: number; sub: string | null; n: number }>): TabShares {
  const total = rows.reduce((sum, row) => sum + row.n, 0)
  if (!(total > 0)) return { communities: [], subs: [] }
  const byCommunity = new Map<number, number>()
  const bySub = new Map<string, number>()
  for (const row of rows) {
    byCommunity.set(row.community, (byCommunity.get(row.community) ?? 0) + row.n)
    if (row.sub !== null) bySub.set(row.sub, (bySub.get(row.sub) ?? 0) + row.n)
  }
  const communities = [...byCommunity.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([community, n]) => ({ community, share: share(n, total) }))
  const subs = [...bySub.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, n]) => ({ key, share: share(n, total) }))
  return { communities, subs }
}

async function relationsOfTab(
  userId: string,
  tab: Exclude<GraphMapRelationTab, 'followers'>,
  version: GraphVersion,
): Promise<GraphMapRelationsResponse> {
  // À suivre (125) : l'empreinte de « Mes relations (x/y) », qui voit aussi le dernier job de follow.
  const key = tab === 'to_follow'
    ? await relationsFingerprint(userId).then((fp) => fp ? `graph:map:relations:to_follow:${version.id}:${userId}:${fp}` : null)
    : await statsKey(`graph:map:relations:${tab}`, userId)
  if (key) {
    const cached = await redis.get(key).catch(() => null)
    if (cached) {
      try {
        const value = JSON.parse(cached) as TabShares
        if (Array.isArray(value?.communities) && Array.isArray(value?.subs)) {
          return { version, tab, communities: value.communities, subs: value.subs }
        }
      } catch {
        // Entrée illisible : on recalcule.
      }
    }
  }
  let rows: Awaited<ReturnType<typeof pgGraphMapRepository.relationCounts>>
  try {
    rows = await pgGraphMapRepository.relationCounts(userId, tab)
  } catch (error) {
    // 125 absente : À suivre sans parts (avertissement écrit par le repository), rien en cache.
    if (toFollowRefused(tab, error)) return { version, tab, communities: [], subs: [] }
    throw toUnavailable(error, 'Relation shares unavailable')
  }
  const value = tabShares(rows)
  if (key) await redis.set(key, JSON.stringify(value), TAB_SHARES_TTL_SECONDS).catch(() => undefined)
  return { version, tab, ...value }
}

/** Délai dépassé (57014) ou 123 absente (42883, avertissement écrit par le repository) → 503 ; le reste remonte (500). */
function toUnavailable(error: unknown, message: string): unknown {
  const code = (error as { code?: unknown } | null)?.code
  if (code === PG_QUERY_CANCELED || code === PG_UNDEFINED_FUNCTION) {
    return new ApiError(503, 'ERR_SRV_UNAVAILABLE', message)
  }
  return error
}
