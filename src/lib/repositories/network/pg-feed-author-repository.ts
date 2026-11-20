import { queryNetwork } from '../../database'
import logger from '../../log_utils'
import type { MyNetworkAccount, MyNetworkFollow, MyNetworkRelation } from '../../types/myNetwork'
import type { FeedAuthorLookup } from '../../v3/feedAuthor'

/** Une ligne de network.feed_author_profile (migration 059). */
export type FeedAuthorRow = {
  person_key: string
  identity_id: string
  name: string | null
  avatar_url: string | null
  community: number | null
  relation: MyNetworkRelation | null
  accounts: MyNetworkAccount[]
  follow: MyNetworkFollow
  is_self: boolean
}

/**
 * Auteur d'un post du feed (F8) : son profil et la personne derrière son identité. L'application
 * ne lit aucune table ici : deux fonctions SECURITY DEFINER de la migration 059.
 */
export const pgFeedAuthorRepository = {
  /**
   * La carte de profil. null : auteur absent du dictionnaire, ou dont les posts ne sont pas
   * partagés (consentement `feed`) ; un compte modéré a sa carte comme les autres (093). Les
   * cibles et leur statut sont résolus en base.
   */
  async getProfile(userId: string, lookup: FeedAuthorLookup): Promise<FeedAuthorRow | null> {
    try {
      const res = await queryNetwork(
        `SELECT person_key, identity_id, name, avatar_url, community, relation, accounts, follow, is_self
         FROM network.feed_author_profile($1::uuid, $2::text, $3::text, $4::text, $5::text)`,
        [userId, lookup.platform, lookup.accountId, lookup.username, lookup.instance]
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        person_key: row.person_key,
        identity_id: row.identity_id,
        name: row.name ?? null,
        avatar_url: row.avatar_url ?? null,
        community: row.community == null ? null : Number(row.community),
        relation: row.relation ?? null,
        accounts: Array.isArray(row.accounts) ? row.accounts : [],
        follow: row.follow,
        is_self: row.is_self === true,
      }
    } catch (error) {
      logger.logError('Repository', 'pgFeedAuthorRepository.getProfile',
        error instanceof Error ? error.message : String(error), userId, { platform: lookup.platform })
      throw error
    }
  },

  /**
   * La personne inscrite derrière une identité, SEULEMENT si elle partage ses posts et qu'aucun de
   * ses comptes n'est modéré (network.last_post_owner, 070 : la modération retire les posts, pas
   * la personne) ; null sinon. Sert au dernier post d'une carte. C'est la clé du service feed
   * (`members.owner_user_id`) : elle ne sort jamais du serveur.
   */
  async getConsentingOwner(identityId: string): Promise<string | null> {
    try {
      const res = await queryNetwork<{ owner: string | null }>(
        `SELECT network.last_post_owner($1::uuid) AS owner`,
        [identityId]
      )
      return res.rows[0]?.owner ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFeedAuthorRepository.getConsentingOwner',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },
}
