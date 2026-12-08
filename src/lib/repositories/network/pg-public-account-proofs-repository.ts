import { queryNetwork } from '../../database'
import type { PublicAccountProofsRow } from '../../v3/memberBadge'

/**
 * Les preuves du badge « Certifié » / « Vérifié » des personnes morales (08/12 ; migration 179,
 * `network.public_account_proofs`, écrite chaque nuit par `src/scripts/badges-rattrapage.mjs`).
 * Retrouvées par ce que chaque écran connaît d'elles : leur id (posts Bluesky et Mastodon du service),
 * leur id X (lignes et cartes de la recherche, clé `x:`), leur pseudo X (vidéos YouTube). Lève sans 179.
 */
export const pgPublicAccountProofsRepository = {
  async find(query: {
    ids?: readonly string[]
    twitterIds?: readonly string[]
    twitterUsernames?: readonly string[]
  }): Promise<PublicAccountProofsRow[]> {
    const ids = [...new Set(query.ids ?? [])].filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    const twitterIds = [...new Set(query.twitterIds ?? [])].filter(id => /^\d{1,20}$/.test(id))
    const usernames = [...new Set((query.twitterUsernames ?? []).map(name => name.toLowerCase()))]
    if (ids.length === 0 && twitterIds.length === 0 && usernames.length === 0) return []
    const result = await queryNetwork<PublicAccountProofsRow>(
      `SELECT pa.id::text AS public_account_id, pa.twitter_id::text AS twitter_id,
              nullif(lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')), '') AS twitter_username,
              p.network, CASE WHEN p.network = 'mastodon' THEN coalesce(pa.mastodon_instance, '') ELSE '' END AS instance,
              p.proofs
       FROM network.public_account_proofs p
       JOIN consent.public_accounts pa ON pa.id = p.public_account_id
       WHERE pa.id = ANY ($1::uuid[])
          OR pa.twitter_id = ANY ($2::bigint[])
          OR lower(ltrim(btrim(coalesce(pa.twitter_username, '')), '@')) = ANY ($3::text[])`,
      [ids, twitterIds, usernames]
    )
    return result.rows
  },
}
