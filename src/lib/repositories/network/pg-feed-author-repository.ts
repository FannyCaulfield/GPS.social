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

  /**
   * La fiche de personne morale d'une carte de profil (28/12), SEULEMENT s'il n'y a pas de membre
   * derrière : `consent.public_accounts.id`, la clé de ses posts côté service feed, ou null. `key` : la
   * clé de la carte, `i:<identité>` ou `x:<id X>`.
   *
   * Un « non » reste un « non » : `getConsentingOwner` est vide aussi pour un membre qui refuse le
   * partage, ou dont un compte est modéré. La fiche ne vaut donc que si aucune des identités de cette
   * personne (celle de la carte, celles qui portent le X, le Bluesky ou le Mastodon de la fiche) n'a de
   * membre, de compte lié ni de compte modéré. Retirée du feed (`feed_optout_at`, 141) : null.
   * Une clé `x:` ne dit pas « pas un membre » : la carte d'un membre inscrit avec son seul X la porte (175).
   */
  async getUnregisteredPublicAccount(key: string): Promise<string | null> {
    const identityId = key.startsWith('i:') ? key.slice(2) : null
    const twitterId = key.startsWith('x:') ? key.slice(2) : null
    if (!identityId && !twitterId) return null
    try {
      const res = await queryNetwork<{ id: string }>(
        `WITH x_ids AS (
           SELECT $2::text AS id WHERE $2::text IS NOT NULL
           UNION
           SELECT tw.platform_account_id
           FROM identity.platform_accounts tw
           WHERE tw.identity_id = $1::uuid AND tw.platform = 'twitter' AND tw.platform_instance = ''
         ),
         account AS (
           SELECT pa.id, pa.twitter_id::text AS x_id, pa.feed_optout_at,
                  NULLIF(btrim(pa.bluesky_id), '') AS b_id,
                  NULLIF(lower(ltrim(btrim(pa.bluesky_username), '@')), '') AS b_user,
                  NULLIF(split_part(ltrim(btrim(pa.mastodon_username), '@'), '@', 1), '') AS m_user,
                  lower(regexp_replace(regexp_replace(btrim(pa.mastodon_instance), '^https?://', '', 'i'), '/.*$', '')) AS m_host
           FROM x_ids
           -- Le CASE : un transtypage n'est jamais tenté sur un id d'une autre forme.
           JOIN consent.public_accounts pa
             ON pa.twitter_id = CASE WHEN x_ids.id ~ '^-?([0-9]{1,18}|[1-8][0-9]{18})$' THEN x_ids.id::bigint END
         ),
         persons AS (
           SELECT $1::uuid AS identity_id WHERE $1::uuid IS NOT NULL
           UNION
           SELECT p.identity_id FROM account a
           JOIN identity.platform_accounts p
             ON p.platform = 'twitter' AND p.platform_instance = '' AND p.platform_account_id = a.x_id
           UNION
           SELECT p.identity_id FROM account a
           JOIN identity.platform_accounts p ON p.platform = 'bluesky' AND p.platform_account_id = a.b_id
           UNION
           SELECT p.identity_id FROM account a
           JOIN identity.platform_accounts p ON p.platform = 'bluesky' AND p.platform_username = a.b_user
           UNION
           SELECT p.identity_id FROM account a
           JOIN identity.platform_accounts p
             ON p.platform = 'mastodon'
            AND p.platform_username = ANY(ARRAY[a.m_user, '@' || a.m_user, lower(a.m_user), '@' || lower(a.m_user)])
            AND lower(regexp_replace(regexp_replace(p.platform_instance, '^https?://', '', 'i'), '/.*$', '')) = a.m_host
         )
         SELECT a.id::text AS id
         FROM account a
         WHERE a.feed_optout_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM persons s JOIN identity.identities i ON i.id = s.identity_id
             WHERE i.app_user_id IS NOT NULL)
           AND NOT EXISTS (
             SELECT 1 FROM persons s JOIN identity.platform_accounts p ON p.identity_id = s.identity_id
             WHERE p.auth_social_account_id IS NOT NULL OR p.moderation_blocked_at IS NOT NULL)
           AND NOT EXISTS (
             SELECT 1 FROM "next-auth".social_accounts l
             WHERE l.provider = 'twitter' AND l.provider_account_id = a.x_id)
           AND NOT EXISTS (
             SELECT 1 FROM "next-auth".social_accounts l
             WHERE l.provider = 'bluesky' AND l.provider_account_id = a.b_id)
         ORDER BY a.id
         LIMIT 1`,
        [identityId, twitterId]
      )
      return res.rows[0]?.id ?? null
    } catch (error) {
      logger.logError('Repository', 'pgFeedAuthorRepository.getUnregisteredPublicAccount',
        error instanceof Error ? error.message : String(error), 'system')
      throw error
    }
  },
}
