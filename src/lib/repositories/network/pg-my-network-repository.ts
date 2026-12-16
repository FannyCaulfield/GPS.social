import { queryNetwork, transactionNetwork } from '../../database'
import logger from '../../log_utils'
import type { MyNetworkAccount, MyNetworkFollow, MyNetworkRelation } from '../../types/myNetwork'
import type { RelationsCounts } from '../../types/stats'
import type { MyNetworkSegment } from '../../v3/myNetworkCursor'

/** Réseaux liés de la personne, lus dans la session : paramètres des fonctions d'À suivre (045). */
export type MyNetworkLinked = { bluesky: boolean; mastodon: boolean }

/** Une ligne de network.my_network_row (migration 041). `accounts` et `follow` sont du jsonb déjà typé. */
export type MyNetworkRow = {
  person_key: string
  segment: MyNetworkSegment
  seg_key: string
  /** to_follow seulement (ISO). */
  sort_at: string | null
  identity_id: string | null
  node_id: string | null
  name: string | null
  avatar_url: string | null
  community: number | null
  relation: MyNetworkRelation
  accounts: MyNetworkAccount[]
  follow: MyNetworkFollow | null
}

/** Une ligne de network.my_network_unlinked_row (migration 045) : une ligne d'aperçu d'un bloc. */
export type MyNetworkUnlinkedRow = {
  network: 'bluesky' | 'mastodon'
  /** Contacts du bloc, répété sur chaque ligne d'aperçu. */
  total: number
  row: MyNetworkRow
}

export type MyNetworkPageTab = 'followers' | 'following' | 'mutual'

/**
 * Plafond de network.common_relations (062). La lecture courante est une intersection indexée ;
 * ce qui peut durer est le rafraîchissement de l'ensemble d'une personne quand son empreinte de
 * jobs a changé. Au-delà, la requête est annulée (rien n'est écrit) et la page part sans chiffre.
 */
export const COMMON_RELATIONS_TIMEOUT_MS = 3_000

/**
 * Plafond d'une page de Vous suit filtrée par communauté (090). Sans filtre, une page coûte 5 à
 * 30 ms ; filtrée, le segment x saute les abonnés d'une autre communauté et peut lire beaucoup de
 * lignes pour une petite communauté sur un gros compte (mesure :
 * schema_db/explain/relations_followers_community.explain.sql). Au-delà : 57014, la route rend 503.
 */
export const MY_NETWORK_FILTER_TIMEOUT_MS = 8_000

/** Code SQLSTATE levé par les fonctions 041 sur un curseur, un onglet ou une limite invalides. */
export const PG_INVALID_PARAMETER_VALUE = '22023'

const COLUMNS = `person_key, segment, seg_key, sort_at, identity_id, node_id, name, avatar_url, community, relation, accounts, follow`

function toIso(value: unknown): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toRow(row: any): MyNetworkRow {
  return {
    person_key: row.person_key,
    segment: row.segment,
    seg_key: String(row.seg_key),
    sort_at: toIso(row.sort_at),
    identity_id: row.identity_id ?? null,
    // bigint → string avec pg : on la garde en texte, c'est un identifiant.
    node_id: row.node_id == null ? null : String(row.node_id),
    name: row.name ?? null,
    avatar_url: row.avatar_url ?? null,
    community: row.community == null ? null : Number(row.community),
    relation: row.relation,
    accounts: Array.isArray(row.accounts) ? row.accounts : [],
    follow: row.follow ?? null,
  }
}

/** Une page d'À suivre (052) : les lignes, et le nombre de « nouveaux » depuis la visite précédente. */
export type ToFollowPage = { rows: MyNetworkRow[]; newCount: number }

/** Fonction absente (la migration qui la crée n'est pas appliquée). */
const PG_UNDEFINED_FUNCTION_CODE = '42883'

/** 193 vue absente : on ne la redemande qu'après 10 min (un avertissement, pas un par page). */
let toFollowFirstMissingUntil = 0

/** La première page d'À suivre, ses blocs et les chiffres « Mes relations », d'un seul calcul (193). */
export type ToFollowFirst = {
  page: ToFollowPage
  unlinked: MyNetworkUnlinkedRow[]
  /** Toujours là quand la fonction répond ; null ne se voit que si la ligne `counts` manquait. */
  counts: RelationsCounts | null
}

export const pgMyNetworkRepository = {
  /**
   * Une page de Vous suit / Suivi / Lien mutuel : network.my_network_page (041), keyset par
   * segment de source, une ligne par personne, lignes sans nom masquées. Mesuré sur nexus le
   * 24/09 : 5 à 30 ms par page, y compris au milieu des 2,5 M abonnés du plus gros compte.
   */
  async getPage(
    userId: string,
    tab: MyNetworkPageTab,
    segment: MyNetworkSegment | null,
    after: string | null,
    limit: number,
  ): Promise<MyNetworkRow[]> {
    try {
      const res = await queryNetwork(
        `SELECT ${COLUMNS}
         FROM network.my_network_page($1::uuid, $2::text, $3::text, $4::text, $5::integer)`,
        [userId, tab, segment, after, limit]
      )
      return res.rows.map(toRow)
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getPage',
        error instanceof Error ? error.message : String(error), userId, { tab, segment })
      throw error
    }
  },

  /**
   * Une page de Vous suit réduite à une communauté de la version en cours :
   * network.my_network_page à 6 paramètres (090), même keyset par segment (x, bsky, masto) que
   * getPage. Une transaction plafonnée (MY_NETWORK_FILTER_TIMEOUT_MS).
   */
  async getFollowersInCommunityPage(
    userId: string,
    community: number,
    segment: MyNetworkSegment | null,
    after: string | null,
    limit: number,
  ): Promise<MyNetworkRow[]> {
    try {
      return await transactionNetwork(async (client) => {
        // SET LOCAL : le plafond ne vaut que pour cette transaction. Une valeur entière, pas de
        // paramètre possible dans un SET.
        await client.query(`SET LOCAL statement_timeout = ${MY_NETWORK_FILTER_TIMEOUT_MS}`)
        const res = await client.query(
          `SELECT ${COLUMNS}
           FROM network.my_network_page($1::uuid, 'followers'::text, $2::text, $3::text, $4::integer, $5::integer)`,
          [userId, segment, after, limit, community]
        )
        return res.rows.map(toRow)
      })
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getFollowersInCommunityPage',
        error instanceof Error ? error.message : String(error), userId, { community, segment })
      throw error
    }
  },

  /**
   * Une page de Vous suit réduite à une SOUS-communauté (`C.k`) d'une communauté de la version en
   * cours : network.my_network_followers_sub_page (122, desktop DK5) — un nom à part, pas une
   * surcharge de my_network_page ; même keyset par segment (x, bsky, masto), même plafond
   * (MY_NETWORK_FILTER_TIMEOUT_MS) que getFollowersInCommunityPage.
   */
  async getFollowersInSubCommunityPage(
    userId: string,
    community: number,
    sub: string,
    segment: MyNetworkSegment | null,
    after: string | null,
    limit: number,
  ): Promise<MyNetworkRow[]> {
    try {
      return await transactionNetwork(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MY_NETWORK_FILTER_TIMEOUT_MS}`)
        const res = await client.query(
          `SELECT ${COLUMNS}
           FROM network.my_network_followers_sub_page($1::uuid, $2::text, $3::text, $4::integer, $5::integer, $6::text)`,
          [userId, segment, after, limit, community, sub]
        )
        return res.rows.map(toRow)
      })
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getFollowersInSubCommunityPage',
        error instanceof Error ? error.message : String(error), userId, { community, sub, segment })
      throw error
    }
  },

  /**
   * Les premières lignes de la modale « Vos relations dans <nom> » de la carte de Relations :
   * network.map_relation_bubble_rows (129) — les personnes de l'onglet `tab` dans la communauté ou la
   * sous-communauté, consentantes et mutuelles seulement, plus gros degrés d'abord, `limit` (1..20)
   * au plus. Une transaction plafonnée (MY_NETWORK_FILTER_TIMEOUT_MS), comme les pages filtrées.
   */
  async getMapModalRows(userId: string, tab: string, community: number, sub: string | null, limit: number): Promise<MyNetworkRow[]> {
    try {
      return await transactionNetwork(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MY_NETWORK_FILTER_TIMEOUT_MS}`)
        const res = await client.query(
          `SELECT ${COLUMNS}
           FROM network.map_relation_bubble_rows($1::uuid, $2::text, $3::integer, $4::text, $5::integer)`,
          [userId, tab, community, sub, limit]
        )
        return res.rows.map(toRow)
      })
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getMapModalRows',
        error instanceof Error ? error.message : String(error), userId, { tab, community, sub })
      throw error
    }
  },

  /**
   * Une page de la liste principale d'À suivre : network.my_network_to_follow (045, 6
   * paramètres, 048 : archive X et syncs), plus récents en haut, keyset (became_followable_at,
   * identity_id). Les contacts
   * qu'on ne peut suivre que sur un réseau non lié n'y sont pas (voir getToFollowUnlinked).
   * Mesuré sur nexus le 29/09 : ≈ 30 ms la page pour 4 989 suivis X.
   */
  async getToFollow(
    userId: string,
    afterAt: string | null,
    afterIdentity: string | null,
    limit: number,
    linked: MyNetworkLinked,
  ): Promise<MyNetworkRow[]> {
    try {
      const res = await queryNetwork(
        `SELECT ${COLUMNS}
         FROM network.my_network_to_follow($1::uuid, $2::timestamptz, $3::uuid, $4::integer, $5::boolean, $6::boolean)`,
        [userId, afterAt, afterIdentity, limit, linked.bluesky, linked.mastodon]
      )
      return res.rows.map(toRow)
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getToFollow',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Une page de la liste principale d'À suivre, triée par PREMIÈRE APPARITION dans la liste :
   * network.my_network_to_follow_page (052). Sans curseur, elle note les contacts jamais vus (elle
   * écrit : VOLATILE) et renvoie `new_count`, le nombre de contacts apparus depuis la visite
   * précédente (les new_count premières lignes). Un seul calcul des candidats par page — mesuré
   * sur nexus le 30/09 : ≈ 65 ms pour 251 candidats, ≈ 730 ms pour le plus gros compte (4 317).
   */
  async getToFollowPage(
    userId: string,
    afterAt: string | null,
    afterIdentity: string | null,
    limit: number,
    linked: MyNetworkLinked,
  ): Promise<ToFollowPage> {
    try {
      const res = await queryNetwork(
        `SELECT ${COLUMNS}, new_count
         FROM network.my_network_to_follow_page($1::uuid, $2::timestamptz, $3::uuid, $4::integer, $5::boolean, $6::boolean)`,
        [userId, afterAt, afterIdentity, limit, linked.bluesky, linked.mastodon]
      )
      return { rows: res.rows.map(toRow), newCount: Number(res.rows[0]?.new_count ?? 0) }
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getToFollowPage',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Une page du bloc « Suivis ces 7 derniers jours » de Suivi : network.my_network_recent_follows
   * (052), plus récents en haut, keyset (sort_at = date du suivi, seg_key = clé de personne).
   */
  async getRecentFollows(
    userId: string,
    afterAt: string | null,
    afterPerson: string | null,
    limit: number,
  ): Promise<MyNetworkRow[]> {
    try {
      const res = await queryNetwork(
        `SELECT ${COLUMNS}
         FROM network.my_network_recent_follows($1::uuid, $2::timestamptz, $3::text, $4::integer)`,
        [userId, afterAt, afterPerson, limit]
      )
      return res.rows.map(toRow)
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getRecentFollows',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /** Nombre de personnes suivies ces 7 derniers jours (052) : titre du bloc, « Voir les N autres ». */
  async getRecentFollowsCount(userId: string): Promise<number> {
    try {
      const res = await queryNetwork<{ count: number }>(
        `SELECT network.my_network_recent_follows_count($1::uuid) AS count`,
        [userId]
      )
      return Number(res.rows[0]?.count ?? 0)
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getRecentFollowsCount',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Les blocs des réseaux non liés d'À suivre : network.my_network_to_follow_unlinked (045).
   * Une ligne par ligne d'aperçu, le réseau et son total répétés dessus ; Bluesky avant
   * Mastodon, plus récents en haut. ≈ 25 ms pour 4 989 suivis X ; rien n'est parcouru quand les
   * deux réseaux sont liés.
   */
  async getToFollowUnlinked(
    userId: string,
    linked: MyNetworkLinked,
    preview: number,
  ): Promise<MyNetworkUnlinkedRow[]> {
    try {
      const res = await queryNetwork(
        `SELECT unlinked_network, unlinked_total, ${COLUMNS}
         FROM network.my_network_to_follow_unlinked($1::uuid, $2::boolean, $3::boolean, $4::integer)`,
        [userId, linked.bluesky, linked.mastodon, preview]
      )
      return res.rows.map(row => ({
        network: row.unlinked_network,
        // bigint → string avec pg
        total: Number(row.unlinked_total),
        row: toRow(row),
      }))
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getToFollowUnlinked',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * La première page d'À suivre, ses blocs des réseaux non liés et les chiffres « Mes relations (x/y) », en un
   * seul calcul des candidats : network.my_network_to_follow_first (193). Même résultat que
   * getToFollowPage sans curseur (prise en note comprise) + getToFollowUnlinked + les chiffres de
   * pgRelationsCountsRepository (my_relations_counts) ; aucun bloc quand les deux réseaux sont liés.
   * null : 193 absente (42883), l'appelant passe par les deux appels d'avant.
   */
  async getToFollowFirst(
    userId: string,
    limit: number,
    linked: MyNetworkLinked,
    preview: number,
  ): Promise<ToFollowFirst | null> {
    if (Date.now() < toFollowFirstMissingUntil) return null
    try {
      const res = await queryNetwork(
        `SELECT part, unlinked_network, unlinked_total, ${COLUMNS}, new_count, reconnectable, reconnected
         FROM network.my_network_to_follow_first($1::uuid, $2::integer, $3::boolean, $4::boolean, $5::integer)`,
        [userId, limit, linked.bluesky, linked.mastodon, preview]
      )
      const main = res.rows.filter(row => row.part === 'main')
      const counts = res.rows.find(row => row.part === 'counts')
      return {
        page: { rows: main.map(toRow), newCount: Number(main[0]?.new_count ?? 0) },
        unlinked: res.rows.filter(row => row.part === 'unlinked').map(row => ({
          network: row.unlinked_network,
          // bigint → string avec pg
          total: Number(row.unlinked_total),
          row: toRow(row),
        })),
        counts: counts
          ? { reconnected: Number(counts.reconnected ?? 0), reconnectable: Number(counts.reconnectable ?? 0) }
          : null,
      }
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === PG_UNDEFINED_FUNCTION_CODE) {
        toFollowFirstMissingUntil = Date.now() + 10 * 60_000
        logger.logWarning('Repository', 'pgMyNetworkRepository.getToFollowFirst',
          'network.my_network_to_follow_first missing (193 not applied), three calls instead', userId)
        return null
      }
      logger.logError('Repository', 'pgMyNetworkRepository.getToFollowFirst',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * « N relations en commun » pour les identités d'une page : network.common_relations (062,
   * SECURITY DEFINER). Rend une entrée par identité demandée ; null = suivis inconnus de l'un des
   * deux. La fonction ÉCRIT (elle rafraîchit mon ensemble si mon empreinte de jobs a changé) :
   * une transaction, plafonnée.
   */
  async getCommonRelations(userId: string, identityIds: string[]): Promise<Map<string, number | null>> {
    const counts = new Map<string, number | null>()
    if (identityIds.length === 0) return counts
    try {
      return await transactionNetwork(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${COMMON_RELATIONS_TIMEOUT_MS}`)
        const res = await client.query(
          `SELECT identity_id, common_relations FROM network.common_relations($1::uuid, $2::uuid[])`,
          [userId, identityIds]
        )
        for (const row of res.rows) {
          counts.set(String(row.identity_id), row.common_relations == null ? null : Number(row.common_relations))
        }
        return counts
      })
    } catch (error) {
      logger.logError('Repository', 'pgMyNetworkRepository.getCommonRelations',
        error instanceof Error ? error.message : String(error), userId, { identities: identityIds.length })
      throw error
    }
  },
}
