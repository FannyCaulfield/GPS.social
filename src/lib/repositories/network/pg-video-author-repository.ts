import { queryNetwork } from '../../database'

/**
 * La personne morale derrière une vidéo YouTube du feed (Y3), et sa chaîne dans sa carte de profil.
 * Le service ne donne que son pseudo
 * X (`handle`, celui que le worker lui envoie : `consent.public_accounts.twitter_username`, bords et
 * `@` retirés). Lu dans `consent.public_accounts` joint à `network.public_account_youtube` (094 :
 * seules les personnes morales qui ont une chaîne), SELECT déjà ouverts à `nexus_app_runtime`.
 */
export interface VideoAuthorRow {
  /** Le pseudo X normalisé (minuscules, sans `@`), tel que demandé. */
  username: string
  twitter_id: string
  /** L'identité au dictionnaire, si son compte X y est (22 personnes morales sur nexus, 26/10). */
  identity_id: string | null
}

export interface PublicAccountChannelRow {
  channel_id: string
  title: string | null
  /** La description de la chaîne (113) ; absente des lignes d'avant la migration. */
  description?: string | null
  twitter_id: string
}

export const pgVideoAuthorRepository = {
  /** Une ligne par pseudo trouvé ; plusieurs lignes pour un pseudo : le plus petit id X. */
  async findByXUsernames(usernames: string[]): Promise<VideoAuthorRow[]> {
    if (usernames.length === 0) return []
    const result = await queryNetwork<VideoAuthorRow>(
      `SELECT DISTINCT ON (u.username)
              u.username, pa.twitter_id::text AS twitter_id, x.identity_id::text AS identity_id
       FROM unnest($1::text[]) AS u(username)
       JOIN consent.public_accounts pa ON lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')) = u.username
       JOIN network.public_account_youtube y ON y.public_account_id = pa.id
       LEFT JOIN identity.platform_accounts x
              ON x.platform = 'twitter' AND x.platform_instance = '' AND x.platform_account_id = pa.twitter_id::text
       WHERE pa.twitter_id IS NOT NULL
       ORDER BY u.username, pa.twitter_id`,
      [usernames]
    )
    return result.rows
  },

  /**
   * Les personnes morales de ces ids (`consent.public_accounts.id`, celui que le service pose sur
   * leurs posts Bluesky et Mastodon, migration 029 du service) : leur id X et leur identité, pour la
   * clé de leur carte. Une ligne par id trouvé qui a un id X.
   */
  async findPublicAccountsByIds(ids: string[]): Promise<(VideoAuthorRow & { id: string })[]> {
    if (ids.length === 0) return []
    const result = await queryNetwork<VideoAuthorRow & { id: string }>(
      `SELECT pa.id::text AS id, lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')) AS username,
              pa.twitter_id::text AS twitter_id, x.identity_id::text AS identity_id
       FROM consent.public_accounts pa
       LEFT JOIN identity.platform_accounts x
              ON x.platform = 'twitter' AND x.platform_instance = '' AND x.platform_account_id = pa.twitter_id::text
       WHERE pa.id = ANY($1::uuid[]) AND pa.twitter_id IS NOT NULL`,
      [ids]
    )
    return result.rows
  },

  /**
   * Les chaînes YouTube des personnes morales de ces comptes X (carte de profil ; l'icône d'une
   * ligne de recherche, par `twitter_id`). La description de la chaîne (113) est lue par
   * `to_jsonb` : sans la migration, elle est null au lieu de faire échouer la lecture des chaînes.
   */
  async findChannelsByTwitterIds(twitterIds: string[]): Promise<PublicAccountChannelRow[]> {
    if (twitterIds.length === 0) return []
    const result = await queryNetwork<PublicAccountChannelRow>(
      `SELECT y.channel_id, y.title, to_jsonb(y) ->> 'description' AS description, pa.twitter_id::text AS twitter_id
       FROM network.public_account_youtube y
       JOIN consent.public_accounts pa ON pa.id = y.public_account_id
       WHERE pa.twitter_id = ANY($1::bigint[])
       ORDER BY y.channel_id`,
      [twitterIds]
    )
    return result.rows
  },
}
