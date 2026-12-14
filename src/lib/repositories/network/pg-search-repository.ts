import type { PoolClient } from 'pg'
import { queryGraph, queryNetwork, transactionNetwork } from '../../database'
import logger from '../../log_utils'
import type { SearchList } from '../../types/search'
import type { SearchAccountRow } from '../../v3/search'

/** Les deux listes qui ont un classement (network.search_ranking, 066). */
export type SearchRankedList = Extract<SearchList, 'relevant' | 'popular'>

/**
 * Plafond de network.search_accounts et de network.search_ranking. Mesuré sur nexus, cache
 * chaud : 49 à 164 ms pour « Tous », 0,4 à 1 s pour « Lié » sur le géant (12/10) ; 30 à 180 ms
 * pour le classement de « Pertinent » (13/10). Au-delà, la requête est annulée (57014, rien n'est
 * écrit) et la route répond 503.
 */
export const SEARCH_ACCOUNTS_TIMEOUT_MS = 5_000

/**
 * Plafond de « Lié » (14/10/2026, décision à surveiller) : sur un très gros compte, la
 * première lecture à froid lit l'index de ses abonnés X page par page — 30,2 s mesurées sur le
 * géant le 13/10, une page à 200–400 ms sur le disque de nexus. Plutôt qu'une erreur au bout de
 * 5 s, il attend. Un compte ordinaire n'approche jamais ce plafond (0,4 s à froid).
 */
export const SEARCH_LINKED_TIMEOUT_MS = 30_000

/** Le plafond d'une liste : « Lié » a le sien. */
export function searchTimeoutMs(list: SearchList): number {
  return list === 'linked' ? SEARCH_LINKED_TIMEOUT_MS : SEARCH_ACCOUNTS_TIMEOUT_MS
}

/** Plafond du calcul de la liste commune des comptes influents d'une communauté (189), une fois par heure. */
export const COMMUNITY_CANDIDATES_TIMEOUT_MS = 15_000

/** Une ligne de la liste commune des comptes influents d'une communauté (189). */
export type CommunityCandidate = { identityId: string; followers: number }

export type SearchAccountsResult = {
  rows: SearchAccountRow[]
  /** false : aucun suivi connu de la personne (network.search_following_known). */
  followingKnown: boolean
}

/** Une ligne de network.search_accounts ou de network.community_top_accounts, telle que pg la rend. */
function toRow(row: any): SearchAccountRow {
  return {
    person_key: row.person_key,
    identity_id: row.identity_id ?? null,
    name: row.name ?? null,
    avatar_url: row.avatar_url ?? null,
    community: row.community == null ? null : Number(row.community),
    relation: row.relation ?? null,
    accounts: Array.isArray(row.accounts) ? row.accounts : [],
    follow: row.follow ?? null,
    handle: row.handle ?? null,
    handle_network: row.handle_network,
    level: row.level ?? null,
    common_relations: row.common_relations == null ? null : Number(row.common_relations),
    sort_key: row.sort_key ?? null,
    handle_avatar_url: row.handle_avatar_url ?? null,
    // 145 : ma propre ligne (« Tous » avec une saisie, ma carte). Le drapeau ne sort pas de `follow`.
    ...(row.follow?.self === true ? { self: true } : {}),
  }
}

async function capped<T>(run: (client: PoolClient) => Promise<T>, timeoutMs: number = SEARCH_ACCOUNTS_TIMEOUT_MS): Promise<T> {
  return transactionNetwork(async (client) => {
    await client.query(`SET LOCAL statement_timeout = ${timeoutMs}`)
    return run(client)
  })
}

/**
 * Recherche v3 (S3, S4, S6). L'application ne lit aucune table de personnes ici : des fonctions
 * SECURITY DEFINER des migrations 064, 066 et 068, qui vérifient le consentement à chaque appel
 * (un compte modéré ne retire personne, 070).
 */
export const pgSearchRepository = {
  /**
   * Les comptes d'une liste, filtrés par la saisie (null = champ vide). `keys` : le classement de
   * « Pertinent pour vous » ou de « Populaire » (null pour les autres listes) — la base n'en
   * retient que les personnes encore montrables. Pour « Populaire » elle peut rendre jusqu'à
   * 2 × `limit` lignes, à remettre dans l'ordre des clés (`orderByKeys`).
   * `after` (068) : la clé de tri de la dernière ligne déjà reçue, pour « Tous » à champ vide
   * seulement (22023 sinon) ; la base choisit la graine du jour et ne rend rien au-delà du rang 100.
   * La fonction ÉCRIT (elle rafraîchit mes suivis par identité, 062) : une transaction, jamais en
   * lecture seule, plafonnée. La saisie n'est jamais journalisée : sa longueur seulement.
   */
  async searchAccounts(
    userId: string,
    list: SearchList,
    query: string | null,
    limit: number,
    keys: string[] | null,
    after: string | null,
  ): Promise<SearchAccountsResult> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, sort_key, handle_avatar_url
           FROM network.search_accounts_page($1::uuid, $2::text, $3::text, $4::integer, $5::text[], $6::text)`,
          [userId, list, query, limit, keys, after]
        )
        // Après search_accounts, qui vient de rafraîchir mes suivis.
        const known = await client.query(`SELECT network.search_following_known($1::uuid) AS known`, [userId])
        const rows = res.rows.map(toRow)
        return { rows, followingKnown: known.rows[0]?.known === true }
      }, searchTimeoutMs(list))
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.searchAccounts',
        error instanceof Error ? error.message : String(error), userId, { list, queryLength: query?.length ?? 0 })
      throw error
    }
  },

  /**
   * La carte d'UNE personne (liste `card` de network.search_accounts_page, 069) : sa ligne
   * complète, ou null — plus montrable et pas une de mes relations, sans compte Bluesky ni
   * Mastodon, clé inconnue. Le droit est relu à chaque appel. ÉCRIT (062) : une transaction.
   */
  async searchAccountCard(userId: string, key: string): Promise<SearchAccountRow | null> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, sort_key, handle_avatar_url
           FROM network.search_accounts_page($1::uuid, 'card', NULL, 1, $2::text[], NULL)`,
          [userId, [key]]
        )
        return res.rows[0] ? toRow(res.rows[0]) : null
      })
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.searchAccountCard',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * La liste des relations en commun entre moi et la personne d'une carte (network.common_relations_list,
   * 143) : une page de lignes complètes, et les deux comptes de l'en-tête. null : pas de liste (pas
   * un membre, moi, suivis inconnus, carte que je ne peux pas ouvrir) — ou 143 absente (42883,
   * avertissement). `served` : la preuve de la carte d'un auteur du feed, déjà vérifiée par la route.
   * ÉCRIT (062) : une transaction, plafonnée.
   */
  async commonRelationsList(
    userId: string,
    identityId: string,
    after: string | null,
    limit: number,
    served: boolean,
  ): Promise<{ rows: SearchAccountRow[]; shownTotal: number; hiddenTotal: number } | null> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, sort_key, handle_avatar_url,
                  shown_total, hidden_total
           FROM network.common_relations_list($1::uuid, $2::uuid, $3::text, $4::integer, $5::boolean)`,
          [userId, identityId, after, limit, served]
        )
        const header = res.rows.find((row) => row.person_key == null)
        if (!header) return null
        return {
          rows: res.rows.filter((row) => row.person_key != null).map(toRow),
          shownTotal: Number(header.shown_total) || 0,
          hiddenTotal: Number(header.hidden_total) || 0,
        }
      })
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === '42883') {
        logger.logWarning('Repository', 'pgSearchRepository.commonRelationsList',
          'network.common_relations_list missing (143 not applied)', userId)
        return null
      }
      logger.logError('Repository', 'pgSearchRepository.commonRelationsList',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Un classement : des clés (`i:<identité>`, `x:<id X>`) dans l'ordre. `popular` : la tête, la
   * même pour tout le monde (`userId` n'est pas lu). `relevant` : le deuxième degré de la
   * personne, tête de « Populaire » non retirée ; ÉCRIT (062), donc une transaction.
   * Un classement ne donne aucun droit : `searchAccounts` revérifie tout.
   */
  async searchRanking(userId: string, list: SearchRankedList): Promise<string[]> {
    try {
      return await capped(async (client) => {
        const res = await client.query<{ key: string }>(
          `SELECT key FROM network.search_ranking($1::uuid, $2::text)`,
          [userId, list]
        )
        return res.rows.map(row => row.key)
      })
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.searchRanking',
        error instanceof Error ? error.message : String(error), userId, { list })
      throw error
    }
  },

  /**
   * Les comptes influents d'une communauté (network.community_top_accounts, 067) : ses comptes
   * montrables les plus suivis par les membres, ceux que je suis compris, avec `followers`. Le
   * droit d'apparaître est relu à chaque appel. ÉCRIT (062), donc une transaction, plafonnée.
   */
  async communityTopAccounts(userId: string, community: number, limit: number): Promise<Array<SearchAccountRow & { followers: number }>> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, followers, handle_avatar_url
           FROM network.community_top_accounts($1::uuid, $2::integer, $3::integer)`,
          [userId, community, limit]
        )
        return res.rows.map((row) => ({ ...toRow(row), followers: Number(row.followers) }))
      })
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.communityTopAccounts',
        error instanceof Error ? error.message : String(error), userId, { community })
      throw error
    }
  },

  /**
   * La liste commune des comptes influents d'une communauté (network.community_top_candidates, 189) :
   * des identités et leur nombre de membres qui les suivent, sans lectrice — jamais montrée telle
   * quelle (communityTopAccountsAmong). Lecture seule ; calculée au plus une fois par heure pour toute
   * la plateforme, d'où un plafond plus large (à froid, après un redémarrage de Postgres, l'ancien
   * calcul a dépassé 5 s en prod).
   */
  async communityTopCandidates(community: number, limit: number): Promise<CommunityCandidate[]> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT identity_id, followers FROM network.community_top_candidates($1::integer, $2::integer)`,
          [community, limit]
        )
        return res.rows.map((row) => ({ identityId: String(row.identity_id), followers: Number(row.followers) }))
      }, COMMUNITY_CANDIDATES_TIMEOUT_MS)
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.communityTopCandidates',
        error instanceof Error ? error.message : String(error), 'system', { community })
      throw error
    }
  },

  /**
   * Les comptes influents de plusieurs communautés pour une lectrice (network.community_top_accounts_among,
   * 189), à partir de leurs listes communes : les lignes de community_top_accounts, droit d'apparaître et
   * pseudo relus, la lectrice retirée, `limit` par communauté au plus, dans l'ordre reçu. ÉCRIT (062) une
   * fois, donc une transaction, plafonnée.
   */
  async communityTopAccountsAmong(
    userId: string,
    candidates: ReadonlyArray<CommunityCandidate & { community: number }>,
    limit: number,
  ): Promise<Array<SearchAccountRow & { followers: number }>> {
    if (candidates.length === 0) return []
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, followers, handle_avatar_url
           FROM network.community_top_accounts_among($1::uuid, $2::integer[], $3::uuid[], $4::integer[], $5::integer)`,
          [
            userId,
            candidates.map((c) => c.community),
            candidates.map((c) => c.identityId),
            candidates.map((c) => c.followers),
            limit,
          ]
        )
        return res.rows.map((row) => ({ ...toRow(row), followers: Number(row.followers) }))
      })
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.communityTopAccountsAmong',
        error instanceof Error ? error.message : String(error), userId, { candidates: candidates.length })
      throw error
    }
  },

  /**
   * Les comptes influents d'une sous-communauté `C.k` (network.sub_community_top_accounts, 084 : le
   * corps de community_top_accounts restreint à la sous-communauté). ÉCRIT (062), comme elle.
   */
  async subCommunityTopAccounts(userId: string, sub: string, limit: number): Promise<Array<SearchAccountRow & { followers: number }>> {
    try {
      return await capped(async (client) => {
        const res = await client.query(
          `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow,
                  handle, handle_network, level, common_relations, followers, handle_avatar_url
           FROM network.sub_community_top_accounts($1::uuid, $2::text, $3::integer)`,
          [userId, sub, limit]
        )
        return res.rows.map((row) => ({ ...toRow(row), followers: Number(row.followers) }))
      })
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.subCommunityTopAccounts',
        error instanceof Error ? error.message : String(error), userId, { sub })
      throw error
    }
  },

  /**
   * La sous-communauté (`C.k`) d'une personne de la carte de profil (network.person_sub_community,
   * 086, 153) : null si sa communauté ne se voit pas (ni accord, ni personne morale, ni relation
   * mutuelle), ou si elle n'en a pas.
   * Sans 086 (42883) ou sur une version sans sous-communautés (42703) : null, un avertissement.
   */
  async personSubCommunity(userId: string, key: string): Promise<string | null> {
    try {
      const res = await queryNetwork<{ sub: string | null }>(
        `SELECT network.person_sub_community($1::uuid, $2::text) AS sub`,
        [userId, key]
      )
      const sub = res.rows[0]?.sub ?? null
      return sub && /^\d{1,4}\.\d{1,4}$/.test(sub) ? sub : null
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === '42883' || code === '42703') {
        logger.logWarning('Repository', 'pgSearchRepository.personSubCommunity',
          code === '42883' ? 'network.person_sub_community missing (086 not applied)' : 'No sub_community in the current graph version', userId)
        return null
      }
      logger.logError('Repository', 'pgSearchRepository.personSubCommunity',
        error instanceof Error ? error.message : String(error), userId)
      throw error
    }
  },

  /**
   * Nœuds de la version en cours du graphe par communauté (vue `graph.graph_current`, 071). Un
   * parcours de la table : le service le garde en cache, par version.
   */
  async communitySizes(): Promise<Map<number, number>> {
    try {
      const res = await queryGraph<{ community: number | string; size: number | string }>(
        `SELECT community, count(*) AS size
         FROM graph.graph_current
         WHERE community IS NOT NULL
         GROUP BY community`,
      )
      const sizes = new Map<number, number>()
      for (const row of res.rows) {
        // bigint → string avec pg
        const community = Number(row.community)
        if (Number.isInteger(community)) sizes.set(community, Number(row.size))
      }
      return sizes
    } catch (error) {
      logger.logError('Repository', 'pgSearchRepository.communitySizes',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },
}
