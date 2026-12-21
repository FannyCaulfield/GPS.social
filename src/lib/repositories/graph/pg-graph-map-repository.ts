/**
 * La carte v3 : la version en cours du graphe et ses communautés (C1) ; le fond, les tuiles, les
 * noms, ma position et mes relations (C2).
 *
 * LE seul endroit qui nomme la version en cours pour la carte : la vue `graph.graph_current` et la
 * ligne `is_current` de `graph.versions` (migration 071), et le catalogue des communautés
 * `graph.communities` (076). Un recalcul du graphe passe par `graph.set_current_version` : rien à
 * changer ici. L'ancien front (en prod) lit encore `graph_nodes_03_11_25` par son nom.
 *
 * Jamais d'id ni de label de nœud ici : les nœuds sortent en (x, y, community, degree) ; les noms
 * viennent de network.map_names (074 : consentement relu à chaque appel) ; ma position et mes
 * relations de network.map_me (074, SECURITY DEFINER), sans id ni nom ; les points et les comptes
 * des onglets de Relations de network.map_relation_points / map_relation_counts (123), idem ; les
 * noms de ces onglets de network.map_relation_names (124), par identité (jamais d'id X).
 */
import { queryGraph, transactionGraph } from '@/lib/database'
import logger from '@/lib/log_utils'
import type {
  GraphMapCluster,
  GraphMapClustersResponse,
  GraphMapCommunitiesResponse,
  GraphMapCommunity,
  GraphMapName,
  GraphMapPosition,
  GraphMapRelationTab,
  GraphMapScreenAccount,
  GraphVersion,
  MapDegreeSource,
} from '@/lib/types/graphMap'
import {
  MAP_RELATION_NAMES_MAX,
  MAP_RELATION_TAB_POINT_STRIDE,
  MAP_RELATION_TAB_POINTS_MAX,
  MAP_SCREEN_MAX,
  MAP_SCREEN_RANDOM,
  MAP_SCREEN_TOP,
} from '@/lib/types/graphMap'
import type { CatalogCommunity, CatalogSubCommunity, CommunityCatalog } from '@/lib/v3/communities'
import { clusterRadii, compareClusterKeys } from '@/lib/v3/map/clusters'
import type { FeedPositionRequest, FeedPositionRow } from '@/lib/v3/feedAuthorPositions'

/** La vue des nœuds de la version en cours (071). */
export const GRAPH_CURRENT_RELATION = 'graph.graph_current'

/**
 * Plafond du GROUP BY sur toute la table (658 069 nœuds, 614 ms à chaud au relevé C0 ; froid non
 * mesuré : schema_db/explain/carte_C1_communities.explain.sql). Au-delà : 57014, la route rend 503.
 */
export const COMMUNITIES_TIMEOUT_MS = 10_000

/** Plafond des autres lectures de la carte (C2 : fond, tuile, noms, ma position). 57014 → 503. */
export const MAP_READ_TIMEOUT_MS = 10_000
/** La place des auteurs du feed (DK4) : le feed est servi sans elle au-delà (il n'attend pas la carte). */
export const FEED_POSITIONS_TIMEOUT_MS = 3_000

/** Le fond : les plus gros degrés de toute la version (prompt C2 : ≈ 8 000). */
export const MAP_BASE_LIMIT = 8_000
/** Une tuile : ses plus gros degrés, 8 000 au plus. */
export const MAP_TILE_LIMIT = 8_000
/** Les noms : les plus gros degrés, 4 000 au plus. */
export const MAP_NAMES_LIMIT = 4_000
/** Mes relations : les plus gros degrés, 20 000 au plus (une archive X suit rarement plus). */
export const MAP_RELATIONS_LIMIT = 20_000

/** Colonne absente (42703) : la version en cours n'a pas de sous-communautés (le 03/11). */
const PG_UNDEFINED_COLUMN = '42703'
/** Relation absente (42P01) : 081 pas appliquée, pas de noms de sous-communautés. */
const PG_UNDEFINED_TABLE = '42P01'
/** Fonction absente (42883) : 118 pas appliquée, aucune position par compte. */
const PG_UNDEFINED_FUNCTION = '42883'
/**
 * Paramètre refusé (22023) pour l'onglet À suivre : 125 pas appliquée (les corps de 123 / 124 ne
 * connaissent pas 'to_follow'). Un avertissement, pas une erreur ; le service rend un onglet vide.
 */
const PG_INVALID_PARAMETER_VALUE = '22023'

/** Une identité (uuid, en minuscules) : la seule clé d'un nom des onglets de Relations (124). */
const IDENTITY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Niveaux de tuiles : 2^z tuiles par côté du carré [0, 1]². Le niveau 2 (17/12, réunion : les comptes
 * dès l'échelle des sous-communautés, et le mode expert) : 16 tuiles qui couvrent tout l'écran de loin ;
 * l'échelle Réseau seule part toujours du niveau 3.
 */
export const MAP_TILE_MIN_Z = 2
export const MAP_TILE_MAX_Z = 8

type VersionRow = { id: number | string; calculated_at: Date | string }
type CatalogRow = {
  version: number | string
  community: number | string
  name_fr: string | null
  name_en: string | null
  short_fr: string | null
  short_en: string | null
  hue: number | string | null
  hidden?: boolean | null
}
type ClusterRow = VersionRow & {
  key: string | null
  disc_cx: number | string | null
  disc_cy: number | string | null
  disc_r: number | string | null
  community: number | string | null
  size: number | string
  noise: number | string | null
  cx: number | string | null
  cy: number | string | null
  median: number | string | null
}
type SubCatalogRow = { key: string | null; community: number | string | null; name_fr: string | null; name_en: string | null }
type CommunityRow = VersionRow & {
  community: number | string
  size: number | string
  cx: number | string | null
  cy: number | string | null
  spread: number | string | null
}

/** `Number(null)` vaut 0 : une valeur absente doit rester illisible, pas devenir une coordonnée. */
function toNumber(value: number | string | null | undefined): number {
  return value === null || value === undefined ? Number.NaN : Number(value)
}

/** Six décimales : 1e-6 de l'étendue du graphe, sous le pixel au zoom le plus fort. */
function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/** Cinq décimales : les points de mes abonnés (DK5), jusqu'à ≈ 41 000 — une réponse plus légère. */
function round5(value: number): number {
  return Math.round(value * 1e5) / 1e5
}

type NodeRow = VersionRow & {
  x: number | string | null
  y: number | string | null
  community: number | string | null
  degree: number | string | null
}

/** Les nœuds à plat (x, y, community, degree), une ligne illisible sautée. */
function toFlatNodes(rows: NodeRow[]): number[] {
  const nodes: number[] = []
  for (const row of rows) {
    const x = toNumber(row.x)
    const y = toNumber(row.y)
    const community = toNumber(row.community)
    const degree = toNumber(row.degree ?? 0)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(community)) continue
    nodes.push(round6(x), round6(y), community, Number.isFinite(degree) ? Math.round(degree * 100) / 100 : 0)
  }
  return nodes
}

/**
 * Les nœuds d'une fenêtre (ou de tout le graphe) et la version, dans la MÊME requête. Sans les comptes
 * d'une communauté masquée (159, `hidden` lu par to_jsonb : sans 159, rien n'est retiré ; Fanny, 05/12) :
 * ils ne sont plus des points de la carte, la place libérée va aux degrés suivants. Un masquage changé
 * en base : monter MAP_NODES_REVISION (nginx garde ces réponses 7 jours, Redis le fond 24 h).
 */
/** Les nœuds lus : `degree` présent (`bm`) seulement quand le degré Bluesky + Mastodon est servi. */
type MapNodesRead = { version: GraphVersion; nodes: number[]; degree?: 'bm' }

async function readNodes(
  where: string,
  params: number[],
  limit: number,
  degree: MapDegreeSource = 'twitter',
): Promise<MapNodesRead | null> {
  try {
    return await readNodesWith(where, params, limit, degree)
  } catch (error) {
    // 199 pas appliquée : le degré Twitter, un avertissement (la route ne le garde pas en cache).
    if (degree === 'bm' && (error as { code?: unknown } | null)?.code === PG_UNDEFINED_TABLE) {
      logger.logWarning('Repository', 'pgGraphMapRepository.readNodes', 'graph.node_degrees_bm missing (199 not applied)', 'system')
      return readNodesWith(where, params, limit, 'twitter')
    }
    throw error
  }
}

async function readNodesWith(
  where: string,
  params: number[],
  limit: number,
  degree: MapDegreeSource,
): Promise<MapNodesRead | null> {
  // Le degré Bluesky + Mastodon (199) : lu à côté, la coupe reste sur le degré Twitter.
  const bm = degree === 'bm'
  return transactionGraph(async (client) => {
    await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
    const res = await client.query<NodeRow>(
      `WITH v AS (SELECT id, calculated_at, nodes_table FROM graph.versions WHERE is_current),
       h AS (
         SELECT COALESCE(array_agg(c.community), '{}') AS ids
         FROM graph.communities c
         JOIN v ON c.nodes_table = v.nodes_table
         WHERE (to_jsonb(c) ->> 'hidden')::boolean IS TRUE
       )
       SELECT v.id, v.calculated_at, n.x, n.y, n.community, ${bm ? 'COALESCE(d.degree, 0)' : 'n.degree'} AS degree
       FROM v
       CROSS JOIN h
       LEFT JOIN LATERAL (
         SELECT ${bm ? 'g.id, ' : ''}g.x, g.y, g.community, g.degree
         FROM ${GRAPH_CURRENT_RELATION} g
         WHERE g.x IS NOT NULL AND g.y IS NOT NULL AND g.community IS NOT NULL
           AND g.community <> ALL (h.ids) ${where}
         ORDER BY g.degree DESC NULLS LAST, g.x, g.y
         LIMIT ${limit}
       ) n ON true${bm ? `
       LEFT JOIN graph.node_degrees_bm d ON d.nodes_table = v.nodes_table AND d.id = n.id` : ''}`,
      params,
    )
    if (res.rows.length === 0) return null
    const read = { version: toVersion(res.rows[0]), nodes: toFlatNodes(res.rows.filter((r) => r.x !== null)) }
    // `degree` seulement quand le degré Bluesky + Mastodon est servi : sans lui, le degré Twitter.
    return bm ? { ...read, degree: 'bm' } : read
  })
}

/** Une clé `x:<id X>` (les comptes X de test ont un id négatif ; un bigint, comme 114). */
const X_PERSON_KEY = /^x:-?([0-9]{1,18}|[1-8][0-9]{18})$/

/**
 * La clé d'une ligne du « @ » (181) : une identité (`i:<uuid>`, suivable), sinon une personne morale
 * sans identité (`x:<id X>`, `identityId` null). null : ligne illisible, écartée.
 */
export function mapScreenKey(identityId: string | null, personKey: string | null): { key: string; identityId: string | null } | null {
  if (identityId && IDENTITY_UUID.test(identityId)) return { key: `i:${identityId}`, identityId }
  if (!identityId && personKey && X_PERSON_KEY.test(personKey)) return { key: personKey, identityId: null }
  return null
}

function toVersion(row: VersionRow): GraphVersion {
  const date = row.calculated_at instanceof Date ? row.calculated_at : new Date(row.calculated_at)
  return { id: Number(row.id), calculatedAt: date.toISOString() }
}

/**
 * Les noms des sous-communautés de la version en cours (081 : `graph.sub_communities`, noms fr et
 * en). Une sous-communauté sans ligne n'a pas de nom (19/10 : elle s'affiche quand même).
 * Sans 081 : aucune (la carte montre les sous-communautés sans nom), avec un avertissement.
 */
async function subCommunityCatalog(): Promise<CatalogSubCommunity[]> {
  try {
    const res = await queryGraph<SubCatalogRow>(
      `SELECT s.sub_community AS key, s.community, s.name_fr, s.name_en
       FROM graph.versions v
       JOIN graph.sub_communities s ON s.nodes_table = v.nodes_table
       WHERE v.is_current`,
    )
    const subs: CatalogSubCommunity[] = []
    for (const row of res.rows) {
      const community = toNumber(row.community)
      if (row.key && /^\d{1,4}\.\d{1,4}$/.test(row.key) && Number.isInteger(community) && row.name_fr && row.name_en) {
        subs.push({ key: row.key, community, name: { fr: row.name_fr, en: row.name_en } })
      }
    }
    return subs.sort((a, b) => compareClusterKeys(a.key, b.key))
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== PG_UNDEFINED_TABLE) throw error
    logger.logWarning('Repository', 'pgGraphMapRepository.subCommunityCatalog', 'graph.sub_communities missing (081 not applied)', 'system')
    return []
  }
}

export const pgGraphMapRepository = {
  /** La version en cours, ou null si aucune (071 pas appliquée : la relation manque, l'erreur remonte). */
  async currentVersion(): Promise<GraphVersion | null> {
    try {
      const res = await queryGraph<VersionRow>(
        `SELECT id, calculated_at FROM graph.versions WHERE is_current LIMIT 1`,
      )
      return res.rows[0] ? toVersion(res.rows[0]) : null
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.currentVersion',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * Le catalogue des communautés de la version en cours (076 : `graph.communities`, noms fr et en,
   * teinte ; 083 : noms courts), et cette version, dans la même requête. Le nom court s'affiche, le
   * long devient la description ; lus par `to_jsonb(c)`, la requête marche aussi sans les colonnes
   * de 083 (les noms longs seulement). null : aucune version en cours, ou aucune
   * communauté nommée pour elle (set_current_version le refuse : ne devrait pas arriver).
   * Une communauté masquée (159 : `hidden`, lue elle aussi par `to_jsonb` : sans 159, aucune) n'est
   * pas dans `communities`, ses sous-communautés pas dans `subCommunities` ; son numéro va dans `hidden`.
   */
  async communityCatalog(): Promise<CommunityCatalog | null> {
    try {
      const res = await queryGraph<CatalogRow>(
        `SELECT v.id AS version, c.community, c.name_fr, c.name_en, c.hue,
                to_jsonb(c) ->> 'short_fr' AS short_fr, to_jsonb(c) ->> 'short_en' AS short_en,
                COALESCE((to_jsonb(c) ->> 'hidden')::boolean, false) AS hidden
         FROM graph.versions v
         JOIN graph.communities c ON c.nodes_table = v.nodes_table
         WHERE v.is_current
         ORDER BY c.community`,
      )
      if (res.rows.length === 0) return null
      const communities: CatalogCommunity[] = []
      const hidden: number[] = []
      for (const row of res.rows) {
        const id = toNumber(row.community)
        const hue = row.hue === null ? null : toNumber(row.hue)
        if (Number.isInteger(id) && row.hidden === true) {
          hidden.push(id)
        } else if (Number.isInteger(id) && row.name_fr && row.name_en) {
          const long = { fr: row.name_fr, en: row.name_en }
          const short = row.short_fr?.trim() && row.short_en?.trim() ? { fr: row.short_fr, en: row.short_en } : null
          communities.push({
            id,
            name: short ?? long,
            description: short ? long : null,
            hue: hue !== null && Number.isInteger(hue) ? hue : null,
          })
        }
      }
      const subCommunities = (await subCommunityCatalog()).filter((s) => !hidden.includes(s.community))
      return { version: toNumber(res.rows[0].version), communities, subCommunities, hidden }
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.communityCatalog',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * Les communautés de la version en cours, et cette version, lues dans la MÊME requête : un
   * changement de version entre deux lectures ne peut pas ranger les communautés d'une version
   * sous le numéro de l'autre. null : aucune version en cours.
   *
   * Le centre (`cx`, `cy`) = le barycentre des centres de ses sous-communautés, pondéré par leur
   * nombre de comptes, bruit exclu (03/11 : la bulle au milieu des bulles de ses
   * sous-communautés quand on zoome). Le centre d'une sous-communauté = son disque du calcul (085,
   * le même que l'échelle Clusters), sinon la moyenne de ses comptes. Une communauté sans
   * sous-communauté, ou une version sans la colonne `sub_community` (le 03/11, 42703) ou sans 081
   * (42P01) : la moyenne de tous ses comptes, comme avant. Taille et étalement : tous ses comptes.
   * Deux parcours de la vue (235 ms sur nexus pour la mesure, 03/11), puis Redis 24 h par version.
   */
  async communities(): Promise<GraphMapCommunitiesResponse | null> {
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${COMMUNITIES_TIMEOUT_MS}`)
        await client.query('SAVEPOINT communities_barycentre')
        let res: { rows: CommunityRow[] }
        try {
          res = await client.query<CommunityRow>(
            `WITH v AS (SELECT id, calculated_at, nodes_table FROM graph.versions WHERE is_current),
             c AS (
               SELECT community, count(*) AS size, avg(x) AS cx, avg(y) AS cy,
                      sqrt(var_pop(x) + var_pop(y)) AS spread
               FROM ${GRAPH_CURRENT_RELATION}
               WHERE community IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL
               GROUP BY community
             ),
             s AS (
               SELECT sub_community AS key, min(community) AS community, count(*) AS size, avg(x) AS cx, avg(y) AS cy
               FROM ${GRAPH_CURRENT_RELATION}
               WHERE sub_community IS NOT NULL AND community IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL
               GROUP BY sub_community
             ),
             disc AS (
               SELECT sc.sub_community AS key,
                      (to_jsonb(sc) ->> 'cx')::double precision AS cx,
                      (to_jsonb(sc) ->> 'cy')::double precision AS cy
               FROM v
               JOIN graph.sub_communities sc ON sc.nodes_table = v.nodes_table
             ),
             b AS (
               SELECT s.community,
                      sum(s.size * CASE WHEN disc.cx IS NOT NULL AND disc.cy IS NOT NULL THEN disc.cx ELSE s.cx END) / sum(s.size) AS cx,
                      sum(s.size * CASE WHEN disc.cx IS NOT NULL AND disc.cy IS NOT NULL THEN disc.cy ELSE s.cy END) / sum(s.size) AS cy
               FROM s
               LEFT JOIN disc ON disc.key = s.key
               GROUP BY s.community
             )
             SELECT v.id, v.calculated_at, c.community, c.size,
                    COALESCE(b.cx, c.cx) AS cx, COALESCE(b.cy, c.cy) AS cy, c.spread
             FROM v
             CROSS JOIN c
             LEFT JOIN b ON b.community = c.community
             ORDER BY c.community`,
          )
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code
          if (code !== PG_UNDEFINED_COLUMN && code !== PG_UNDEFINED_TABLE) throw error
          // Pas de sous-communautés : la moyenne de tous les comptes (C1).
          await client.query('ROLLBACK TO SAVEPOINT communities_barycentre')
          res = await client.query<CommunityRow>(
            `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
             SELECT v.id, v.calculated_at, c.community, c.size, c.cx, c.cy, c.spread
             FROM v
             CROSS JOIN LATERAL (
               SELECT community, count(*) AS size, avg(x) AS cx, avg(y) AS cy,
                      sqrt(var_pop(x) + var_pop(y)) AS spread
               FROM ${GRAPH_CURRENT_RELATION}
               WHERE community IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL
               GROUP BY community
             ) c
             ORDER BY c.community`,
          )
        }
        if (res.rows.length === 0) return null
        const communities: GraphMapCommunity[] = []
        for (const row of res.rows) {
          const community: GraphMapCommunity = {
            id: toNumber(row.community),
            size: toNumber(row.size),
            cx: toNumber(row.cx),
            cy: toNumber(row.cy),
            spread: toNumber(row.spread ?? 0),
          }
          if (Number.isInteger(community.id) && [community.size, community.cx, community.cy, community.spread].every(Number.isFinite)) {
            communities.push(community)
          }
        }
        return { version: toVersion(res.rows[0]), communities }
      })
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.communities',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * L'échelle Clusters (C5) : les sous-communautés de la version en cours (taille, centre, rayon,
   * bruit dessiné chez elles), avec la version, dans la MÊME transaction.
   * Trois parcours de la table (≈ 634 000 nœuds ; 851 ms à chaud sur nexus, 19/10) : une fois par
   * version, puis Redis 24 h. Le disque = celui du calcul, lu dans `graph.sub_communities` (085,
   * par to_jsonb : la requête marche avant 085) ; sans lui, estimé (clusters.ts).
   * null : aucune version en cours. Version sans la colonne `sub_community` (le 03/11) : aucune
   * sous-communauté.
   */
  async clusters(): Promise<GraphMapClustersResponse | null> {
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${COMMUNITIES_TIMEOUT_MS}`)
        const versionRes = await client.query<VersionRow>(`SELECT id, calculated_at FROM graph.versions WHERE is_current LIMIT 1`)
        if (versionRes.rows.length === 0) return null
        const version = toVersion(versionRes.rows[0])
        // Les disques du calcul sont à côté des noms (081, 085) ; sans 081, aucun (tout est estimé).
        const catalog = await client.query<{ ok: boolean }>(`SELECT to_regclass('graph.sub_communities') IS NOT NULL AS ok`)
        const discs = catalog.rows[0]?.ok
          ? `SELECT sc.sub_community AS key,
                    (to_jsonb(sc) ->> 'cx')::double precision AS disc_cx,
                    (to_jsonb(sc) ->> 'cy')::double precision AS disc_cy,
                    (to_jsonb(sc) ->> 'r')::double precision AS disc_r
             FROM graph.versions v
             JOIN graph.sub_communities sc ON sc.nodes_table = v.nodes_table
             WHERE v.is_current`
          : `SELECT NULL::text AS key, NULL::double precision AS disc_cx, NULL::double precision AS disc_cy, NULL::double precision AS disc_r WHERE false`
        let rows: ClusterRow[]
        try {
          // Taille ; le disque du calcul (085) ; pour l'estimer sans lui, la moyenne des positions des
          // comptes (bruit exclu) et leur distance médiane à elle ; le bruit dessiné chez elle (`sub_host`).
          rows = (
            await client.query<ClusterRow>(
              `WITH s AS MATERIALIZED (
                 SELECT sub_community AS key, min(community) AS community, count(*) AS size, avg(x) AS cx, avg(y) AS cy
                 FROM ${GRAPH_CURRENT_RELATION}
                 WHERE sub_community IS NOT NULL AND community IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL
                 GROUP BY sub_community
               ),
               d AS (
                 SELECT g.sub_community AS key,
                        percentile_cont(0.5) WITHIN GROUP (ORDER BY (g.x - s.cx) ^ 2 + (g.y - s.cy) ^ 2) AS median2
                 FROM ${GRAPH_CURRENT_RELATION} g
                 JOIN s ON s.key = g.sub_community
                 WHERE g.x IS NOT NULL AND g.y IS NOT NULL
                 GROUP BY g.sub_community
               ),
               n AS (
                 SELECT sub_host AS key, count(*) AS noise
                 FROM ${GRAPH_CURRENT_RELATION}
                 WHERE sub_community IS NULL AND sub_host IS NOT NULL
                 GROUP BY sub_host
               ),
               disc AS (${discs})
               SELECT s.key, s.community, s.size, s.cx, s.cy, sqrt(d.median2) AS median, COALESCE(n.noise, 0) AS noise,
                      disc.disc_cx, disc.disc_cy, disc.disc_r
               FROM s
               JOIN d ON d.key = s.key
               LEFT JOIN n ON n.key = s.key
               LEFT JOIN disc ON disc.key = s.key`,
            )
          ).rows
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code !== PG_UNDEFINED_COLUMN) throw error
          return { version, clusters: [], estimated: 0 }
        }

        const readable = rows
          .map((row) => ({
            key: row.key ?? '',
            community: toNumber(row.community),
            size: toNumber(row.size),
            noise: toNumber(row.noise ?? 0),
            cx: toNumber(row.cx),
            cy: toNumber(row.cy),
            median: toNumber(row.median),
            disc: [toNumber(row.disc_cx), toNumber(row.disc_cy), toNumber(row.disc_r)] as const,
          }))
          .filter((row) => /^\d{1,4}\.\d{1,4}$/.test(row.key) && Number.isInteger(row.community) && [row.size, row.noise, row.cx, row.cy, row.median].every(Number.isFinite))
        const radii = clusterRadii(readable)
        let estimated = 0
        const clusters: GraphMapCluster[] = readable
          .map((row, index) => {
            const [dcx, dcy, dr] = row.disc
            const hasDisc = [dcx, dcy, dr].every(Number.isFinite) && dr > 0
            if (!hasDisc) estimated += 1
            return {
              key: row.key,
              community: row.community,
              size: row.size,
              noise: row.noise,
              cx: round6(hasDisc ? dcx : row.cx),
              cy: round6(hasDisc ? dcy : row.cy),
              r: round6(hasDisc ? dr : radii[index]),
            }
          })
          .filter((c) => c.r > 0)
          .sort((a, b) => compareClusterKeys(a.key, b.key))

        return { version, clusters, estimated }
      })
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.clusters',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /** Le fond : les MAP_BASE_LIMIT plus gros degrés de la version en cours. null : aucune version. */
  async base(degree: MapDegreeSource = 'twitter'): Promise<MapNodesRead | null> {
    try {
      return await readNodes('', [], MAP_BASE_LIMIT, degree)
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.base',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * Une tuile : x dans [tx, tx + 1) / 2^z, y dans [ty, ty + 1) / 2^z (coordonnées du graphe, avant
   * la rotation de la carte), ses MAP_TILE_LIMIT plus gros degrés. Index (x, y) : migration 073.
   */
  async tile(z: number, tx: number, ty: number, degree: MapDegreeSource = 'twitter'): Promise<MapNodesRead | null> {
    const size = 1 / 2 ** z
    try {
      return await readNodes(
        'AND g.x >= $1 AND g.x < $2 AND g.y >= $3 AND g.y < $4',
        [tx * size, (tx + 1) * size, ty * size, (ty + 1) * size],
        MAP_TILE_LIMIT,
        degree,
      )
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.tile',
        error instanceof Error ? error.message : String(error), 'system', { z, tx, ty })
      throw error
    }
  },

  /** Les noms de la carte (network.map_names, 074). null : aucune version. */
  async names(): Promise<{ version: GraphVersion; names: GraphMapName[] } | null> {
    type Row = VersionRow & {
      person_key: string | null
      name: string | null
      x: number | string | null
      y: number | string | null
      community: number | string | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, n.person_key, n.name, n.x, n.y, n.community
           FROM v
           LEFT JOIN LATERAL network.map_names($1::integer) n ON true`,
          [MAP_NAMES_LIMIT],
        )
        if (res.rows.length === 0) return null
        const names: GraphMapName[] = []
        for (const row of res.rows) {
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          const community = toNumber(row.community)
          const name = row.name?.trim()
          if (!row.person_key || !/^(i:[0-9a-f-]{36}|x:-?[0-9]{1,19})$/.test(row.person_key)) continue
          if (!name || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(community)) continue
          names.push({ key: row.person_key, name, x: round6(x), y: round6(y), community })
        }
        return { version: toVersion(res.rows[0]), names }
      })
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.names',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * La position d'UN compte de la carte de profil (network.map_account, 118 : même filtre que les
   * noms). null : aucune version ; `account` null : compte inconnu, non montrable `graph` /
   * `legal`, sans nœud ou sans nom — la même réponse. Sans 118 (42883) : null, un avertissement.
   */
  async account(key: string): Promise<{ version: GraphVersion; account: GraphMapName | null } | null> {
    type Row = VersionRow & {
      person_key: string | null
      name: string | null
      x: number | string | null
      y: number | string | null
      community: number | string | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, a.person_key, a.name, a.x, a.y, a.community
           FROM v
           LEFT JOIN LATERAL network.map_account($1::text) a ON true`,
          [key],
        )
        if (res.rows.length === 0) return null
        const row = res.rows[0]
        const x = toNumber(row.x)
        const y = toNumber(row.y)
        const community = toNumber(row.community)
        const name = row.name?.trim()
        // La base rend la clé demandée ; une autre (ou rien de lisible) : pas de position.
        const readable = row.person_key === key && Boolean(name) && Number.isFinite(x) && Number.isFinite(y) && Number.isInteger(community)
        return {
          version: toVersion(row),
          account: readable ? { key, name: name as string, x: round6(x), y: round6(y), community } : null,
        }
      })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgGraphMapRepository.account', 'network.map_account missing (118 not applied)', 'system')
        return null
      }
      logger.logError('Repository', 'pgGraphMapRepository.account',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },

  /**
   * Desktop DK4 : la place des auteurs d'une page du feed (network.map_feed_authors, 121) — visibles
   * sur le graphe, personnes morales, mes abonnements, moi ; les autres n'ont pas de ligne. null :
   * aucune version, ou 121 absente (42883, un avertissement). Plafonnée à FEED_POSITIONS_TIMEOUT_MS :
   * le feed n'attend pas la carte (au-delà, 57014 : l'appelant sert le feed sans positions).
   */
  async feedAuthors(userId: string, requests: readonly FeedPositionRequest[]): Promise<{ version: GraphVersion; rows: FeedPositionRow[] } | null> {
    type Row = VersionRow & FeedPositionRow
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${FEED_POSITIONS_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, a.author_key, a.x, a.y, a.community, a.sub_community
           FROM v
           LEFT JOIN LATERAL network.map_feed_authors($1::uuid, $2::jsonb) a ON true`,
          [userId, JSON.stringify(requests)],
        )
        if (res.rows.length === 0) return null
        return { version: toVersion(res.rows[0]), rows: res.rows }
      })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgGraphMapRepository.feedAuthors', 'network.map_feed_authors missing (121 not applied)', 'system')
        return null
      }
      throw error
    }
  },

  /**
   * Ma position et mes relations (network.map_me, 074). null : aucune version. Lit
   * MAP_RELATIONS_LIMIT + 1 relations pour savoir si la liste est coupée.
   */
  async me(userId: string): Promise<{
    version: GraphVersion
    position: GraphMapPosition | null
    relations: number[]
    truncated: boolean
  } | null> {
    type Row = VersionRow & {
      kind: string | null
      x: number | string | null
      y: number | string | null
      community: number | string | null
      found: boolean | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, m.kind, m.x, m.y, m.community, m.found
           FROM v
           LEFT JOIN LATERAL network.map_me($1::uuid, $2::integer) m ON true`,
          [userId, MAP_RELATIONS_LIMIT + 1],
        )
        if (res.rows.length === 0) return null
        let position: GraphMapPosition | null = null
        const relations: number[] = []
        let count = 0
        for (const row of res.rows) {
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          const community = toNumber(row.community)
          if (row.kind === 'node' || row.kind === 'median') {
            position = {
              x: round6(x),
              y: round6(y),
              community: Number.isInteger(community) ? community : null,
              source: row.kind,
            }
          } else if (row.kind === 'relation' && Number.isInteger(community)) {
            count += 1
            if (count > MAP_RELATIONS_LIMIT) continue
            relations.push(round6(x), round6(y), community, row.found ? 1 : 0)
          }
        }
        return { version: toVersion(res.rows[0]), position, relations, truncated: count > MAP_RELATIONS_LIMIT }
      })
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.me',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Desktop DK5 : mes abonnés d'une communauté (et d'une sous-communauté `C.k` si `sub`) en
   * points (network.map_follower_points, 122) — TOUS, sans plafond de lignes : un nœud = un
   * point, le même univers que la part de 046 / 084. À plat [x, y, found 0 | 1, …], coordonnées
   * arrondies à 1e-5 ; ni id ni nom (la fonction n'en rend pas). null : aucune version en cours.
   * Plafonnée à MAP_READ_TIMEOUT_MS (57014). Sans 122 (42883) ou sur une version sans
   * sous-communautés (42703) : un avertissement, l'erreur remonte (le service rend 503).
   * `tab` autre que Vous suit (129, 10/11 : la modale suit l'onglet ouvert) : les personnes de
   * l'onglet dans la bulle, network.map_relation_bubble_points — même forme ; sans 129 (42883), idem.
   */
  async followerPoints(userId: string, community: number, sub: string | null, tab: GraphMapRelationTab = 'followers'): Promise<{
    version: GraphVersion
    points: number[]
    total: number
    found: number
  } | null> {
    type Row = VersionRow & {
      x: number | string | null
      y: number | string | null
      is_found: boolean | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, p.x, p.y, p.is_found
           FROM v
           LEFT JOIN LATERAL ${tab === 'followers'
             ? 'network.map_follower_points($1::uuid, $2::integer, $3::text)'
             : 'network.map_relation_bubble_points($1::uuid, $4::text, $2::integer, $3::text)'} p ON true`,
          tab === 'followers' ? [userId, community, sub] : [userId, community, sub, tab],
        )
        if (res.rows.length === 0) return null
        const points: number[] = []
        let found = 0
        for (const row of res.rows) {
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          // La ligne de la version seule (aucun abonné) : x et y NULL.
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          const f = row.is_found === true ? 1 : 0
          found += f
          points.push(round5(x), round5(y), f)
        }
        return { version: toVersion(res.rows[0]), points, total: points.length / 3, found }
      })
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_UNDEFINED_FUNCTION || code === PG_UNDEFINED_COLUMN) {
        logger.logWarning('Repository', 'pgGraphMapRepository.followerPoints',
          code === PG_UNDEFINED_FUNCTION
            ? (tab === 'followers'
              ? 'network.map_follower_points missing (122 not applied)'
              : 'network.map_relation_bubble_points missing (129 not applied)')
            : 'The current graph version has no sub-communities', userId, { community, sub, tab })
      } else {
        logger.logError('Repository', 'pgGraphMapRepository.followerPoints',
          error instanceof Error ? error.message : String(error), userId, { community, sub, tab })
      }
      throw error
    }
  },

  /**
   * Desktop DK5 : les personnes de l'onglet ouvert de Relations en points
   * (network.map_relation_points, 123) — un nœud = un point, les plus gros degrés d'abord,
   * MAP_RELATION_TAB_POINTS_MAX au plus (passé au SQL). À plat [x, y, community, found 0 | 1, …],
   * coordonnées arrondies à 1e-5 ; ni id ni nom (la fonction n'en rend pas). `truncated` : autant
   * de lignes que le plafond. null : aucune version en cours. Plafonnée à MAP_READ_TIMEOUT_MS
   * (57014). Sans 123 (42883) : un avertissement, l'erreur remonte (le service rend 503). À suivre
   * sans 125 (22023) : un avertissement, l'erreur remonte (le service rend un onglet vide).
   */
  async relationTabPoints(userId: string, tab: GraphMapRelationTab): Promise<{
    version: GraphVersion
    points: number[]
    total: number
    truncated: boolean
  } | null> {
    type Row = VersionRow & {
      x: number | string | null
      y: number | string | null
      community: number | string | null
      is_found: boolean | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, p.x, p.y, p.community, p.is_found
           FROM v
           LEFT JOIN LATERAL network.map_relation_points($1::uuid, $2::text, $3::integer) p ON true`,
          [userId, tab, MAP_RELATION_TAB_POINTS_MAX],
        )
        if (res.rows.length === 0) return null
        const points: number[] = []
        let rows = 0
        for (const row of res.rows) {
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          // La ligne de la version seule (onglet vide) : x et y NULL.
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          rows += 1
          const community = toNumber(row.community)
          if (!Number.isInteger(community)) continue
          points.push(round5(x), round5(y), community, row.is_found === true ? 1 : 0)
        }
        return {
          version: toVersion(res.rows[0]),
          points,
          total: points.length / MAP_RELATION_TAB_POINT_STRIDE,
          truncated: rows >= MAP_RELATION_TAB_POINTS_MAX,
        }
      })
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationTabPoints',
          'network.map_relation_points missing (123 not applied)', userId, { tab })
      } else if (tab === 'to_follow' && code === PG_INVALID_PARAMETER_VALUE) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationTabPoints',
          'network.map_relation_points refuses to_follow (125 not applied)', userId, { tab })
      } else {
        logger.logError('Repository', 'pgGraphMapRepository.relationTabPoints',
          error instanceof Error ? error.message : String(error), userId, { tab })
      }
      throw error
    }
  },

  /**
   * Desktop DK5 : les noms des relations de l'onglet (network.map_relation_names, 124) — une ligne
   * par identité, à son nœud de plus gros degré dans l'onglet, MAP_RELATION_NAMES_MAX au plus (passé
   * au SQL), les plus gros degrés d'abord. Rend l'identité (la clé `i:` se fait au service), jamais
   * d'id X ; une ligne illisible (identité qui n'est pas un uuid, nom vide, position illisible) est
   * sautée. Plafonnée à MAP_READ_TIMEOUT_MS (57014). Sans 124 (42883), ou À suivre sans 125
   * (22023) : un avertissement, l'erreur remonte (le service rend `names: []`, les points sortent
   * quand même).
   */
  async relationTabNames(userId: string, tab: GraphMapRelationTab): Promise<Array<{
    identityId: string
    name: string
    avatarUrl: string | null
    x: number
    y: number
    community: number
  }>> {
    type Row = {
      identity_id: string | null
      name: string | null
      avatar_url: string | null
      x: number | string | null
      y: number | string | null
      community: number | string | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `SELECT n.identity_id, n.name, n.avatar_url, n.x, n.y, n.community
           FROM network.map_relation_names($1::uuid, $2::text, $3::integer) n`,
          [userId, tab, MAP_RELATION_NAMES_MAX],
        )
        const names: Array<{ identityId: string; name: string; avatarUrl: string | null; x: number; y: number; community: number }> = []
        for (const row of res.rows) {
          const identityId = typeof row.identity_id === 'string' ? row.identity_id.toLowerCase() : ''
          const name = typeof row.name === 'string' ? row.name.trim() : ''
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          const community = toNumber(row.community)
          if (!IDENTITY_UUID.test(identityId) || !name) continue
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(community)) continue
          const avatarUrl = typeof row.avatar_url === 'string' && row.avatar_url.trim() ? row.avatar_url.trim() : null
          names.push({ identityId, name, avatarUrl, x: round5(x), y: round5(y), community })
          if (names.length >= MAP_RELATION_NAMES_MAX) break
        }
        return names
      })
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationTabNames',
          'network.map_relation_names missing (124 not applied)', userId, { tab })
      } else if (tab === 'to_follow' && code === PG_INVALID_PARAMETER_VALUE) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationTabNames',
          'network.map_relation_names refuses to_follow (125 not applied)', userId, { tab })
      } else {
        logger.logError('Repository', 'pgGraphMapRepository.relationTabNames',
          error instanceof Error ? error.message : String(error), userId, { tab })
      }
      throw error
    }
  },

  /**
   * Desktop DK5 : TOUS les nœuds de l'onglet (Suivi, Lien mutuel ; Vous suit aussi, mais l'app lit
   * 046 / 084 pour lui), comptés par communauté et sous-communauté (network.map_relation_counts,
   * 123) — `sub` null = le bruit (ou une version sans sous-communautés). Des nombres seulement.
   * Plafonnée à MAP_READ_TIMEOUT_MS (57014). Sans 123 (42883), ou À suivre sans 125 (22023) : un
   * avertissement, l'erreur remonte.
   */
  async relationCounts(userId: string, tab: GraphMapRelationTab): Promise<Array<{ community: number; sub: string | null; n: number }>> {
    type Row = { community: number | string | null; sub_community: string | null; n: number | string | null }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `SELECT c.community, c.sub_community, c.n FROM network.map_relation_counts($1::uuid, $2::text) c`,
          [userId, tab],
        )
        const counts: Array<{ community: number; sub: string | null; n: number }> = []
        for (const row of res.rows) {
          const community = toNumber(row.community)
          const n = toNumber(row.n)
          if (!Number.isInteger(community) || !(n > 0)) continue
          counts.push({ community, sub: typeof row.sub_community === 'string' ? row.sub_community : null, n })
        }
        return counts
      })
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_UNDEFINED_FUNCTION) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationCounts',
          'network.map_relation_counts missing (123 not applied)', userId, { tab })
      } else if (tab === 'to_follow' && code === PG_INVALID_PARAMETER_VALUE) {
        logger.logWarning('Repository', 'pgGraphMapRepository.relationCounts',
          'network.map_relation_counts refuses to_follow (125 not applied)', userId, { tab })
      } else {
        logger.logError('Repository', 'pgGraphMapRepository.relationCounts',
          error instanceof Error ? error.message : String(error), userId, { tab })
      }
      throw error
    }
  },

  /**
   * Le « @ » (C3) : les personnes suivables par moi dont le nœud est dans la fenêtre, et les
   * personnes morales sans identité qui y sont (network.map_screen_accounts, 075 ; 181, 08/12 : clé
   * `x:`, `identityId` null, jamais suivies) — MAP_SCREEN_TOP plus gros degrés + MAP_SCREEN_RANDOM au
   * hasard parmi les autres. null : aucune version. Sans 181, la colonne `person_key` manque : l'erreur
   * remonte (500).
   */
  async screenAccounts(userId: string, window: { minX: number; maxX: number; minY: number; maxY: number }): Promise<{
    version: GraphVersion
    accounts: GraphMapScreenAccount[]
    total: number
  } | null> {
    type Row = VersionRow & {
      identity_id: string | null
      name: string | null
      handle: string | null
      handle_network: string | null
      avatar_url: string | null
      community: number | string | null
      x: number | string | null
      y: number | string | null
      picked: string | null
      followable_total: number | string | null
      person_key: string | null
      level: string | null
    }
    try {
      return await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
        const res = await client.query<Row>(
          `WITH v AS (SELECT id, calculated_at FROM graph.versions WHERE is_current)
           SELECT v.id, v.calculated_at, s.identity_id, s.name, s.handle, s.handle_network, s.avatar_url,
                  s.community, s.x, s.y, s.picked, s.followable_total, s.person_key, s.level
           FROM v
           LEFT JOIN LATERAL network.map_screen_accounts($1::uuid, $2::double precision, $3::double precision,
             $4::double precision, $5::double precision, $6::integer, $7::integer) s ON true`,
          [userId, window.minX, window.maxX, window.minY, window.maxY, MAP_SCREEN_TOP, MAP_SCREEN_RANDOM],
        )
        if (res.rows.length === 0) return null
        const accounts: GraphMapScreenAccount[] = []
        let total = 0
        for (const row of res.rows) {
          const x = toNumber(row.x)
          const y = toNumber(row.y)
          const community = toNumber(row.community)
          const handle = row.handle?.trim()
          const screenKey = mapScreenKey(row.identity_id, row.person_key)
          if (!screenKey) continue
          if (!handle || (row.handle_network !== 'bluesky' && row.handle_network !== 'mastodon')) continue
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          total = Math.max(total, toNumber(row.followable_total) || 0)
          accounts.push({
            key: screenKey.key,
            identityId: screenKey.identityId,
            // Une ligne sans identité est toujours une personne morale.
            level: row.level === 'legal' || screenKey.identityId === null ? 'legal' : 'graph',
            name: row.name?.trim() || handle,
            handle,
            handleNetwork: row.handle_network,
            avatarUrl: row.avatar_url || null,
            community: Number.isInteger(community) ? community : null,
            x: round6(x),
            y: round6(y),
            picked: row.picked === 'random' ? 'random' : 'top',
          })
          if (accounts.length >= MAP_SCREEN_MAX) break
        }
        return { version: toVersion(res.rows[0]), accounts, total: Math.max(total, accounts.length) }
      })
    } catch (error) {
      logger.logError('Repository', 'pgGraphMapRepository.screenAccounts',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },
}
