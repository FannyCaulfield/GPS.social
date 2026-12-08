/**
 * Communauté d'une personne dans la version en cours du graphe (vue `graph.graph_current`, 071),
 * indexé par identifiant X. La liste des communautés : le catalogue (`communityCatalogService`, C6).
 *
 * « Ma communauté » (185, Fanny 08/12/2026) : une seule règle, en base, `network.member_place` —
 * lue par la carte (`map_me`), les pastilles du feed (`resolveViewerCommunity`) et le worker
 * (`fetchMemberCommunities`, par `member_places`) :
 *  0. une personne morale inscrite : le nœud X de la personne morale ;
 *  1. mon compte X lié qui a un nœud : ce nœud ;
 *  2. sinon mes abonnements placés (Bluesky, Mastodon, archive X ; règle de 132) ;
 *  3. sinon rien.
 * La carte de profil (`ownProfileCommunity`, ce que les autres voient) n'en dépend pas : elle reste
 * sur le nœud X de mon identité (Fanny, 08/12).
 */
import { queryGraph, transactionGraph } from '@/lib/database'
import logger from '@/lib/log_utils'

/** `public_account` : le nœud de la personne morale dont j'ai lié le compte ; `node` : mon X lié ; `median` : mes abonnements. */
export type MemberPlaceSource = 'public_account' | 'node' | 'median'
export type MemberPlace = { source: MemberPlaceSource; community: number; sub: string | null }

const MEMBER_PLACE_TIMEOUT_MS = 10_000

const isMemberPlaceSource = (value: unknown): value is MemberPlaceSource =>
  value === 'public_account' || value === 'node' || value === 'median'

/**
 * Réglages (10/11) : la communauté et la sous-communauté que ma carte de profil montre aux
 * autres QUAND je suis visible sur le graphe — celles du nœud X de mon identité (comptes `twitter` de
 * `identity.platform_accounts`, comme la clé `i:` de la carte de profil et 086), le plus gros degré
 * d'abord. Sans le filtre de visibilité : l'écran l'applique lui-même (l'interrupteur « Visibilité
 * sur le graphe », sans recharger). null : pas de nœud X dans la version en cours.
 */
const OWN_PLACE_SQL = (withSub: boolean) => `
  SELECT g.community, ${withSub ? 'g.sub_community' : 'NULL::text'} AS sub
  FROM identity.identities i
  INNER JOIN identity.platform_accounts a
          ON a.identity_id = i.id AND a.platform = 'twitter' AND a.platform_instance = ''
  INNER JOIN graph.graph_current g
          ON g.id = CASE WHEN a.platform_account_id ~ '^([0-9]{1,18}|[1-8][0-9]{18})$' THEN a.platform_account_id::bigint END
  WHERE i.app_user_id = $1::uuid
    AND g.community IS NOT NULL
  ORDER BY ${withSub ? '(g.sub_community IS NULL), ' : ''}g.degree DESC NULLS LAST
  LIMIT 1`

export const pgViewerCommunityRepository = {
  async ownProfileCommunity(userId: string): Promise<{ community: number; sub: string | null } | null> {
    const read = async (withSub: boolean) => {
      const result = await queryGraph<{ community: number | string | null; sub: string | null }>(OWN_PLACE_SQL(withSub), [userId])
      const row = result.rows[0]
      const community = Number(row?.community ?? NaN)
      if (!row || !Number.isInteger(community)) return null
      const sub = row.sub && /^\d{1,4}\.\d{1,4}$/.test(row.sub) ? row.sub : null
      return { community, sub }
    }
    try {
      return await read(true)
    } catch (error) {
      // Une version du graphe sans la colonne sub_community (42703) : la communauté seule.
      if ((error as { code?: unknown } | null)?.code === '42703') return read(false)
      const err = error instanceof Error ? error : new Error(String(error))
      logger.logError('Repository', 'pgViewerCommunityRepository.ownProfileCommunity', err, userId)
      throw err
    }
  },

  /**
   * Ma place (185, `network.member_place`) : sa source, sa communauté, sa sous-communauté (NULL pour
   * `median`). null : pas de place. Ni masquage (159) ni visibilité : à l'appelant.
   */
  async memberPlace(userId: string): Promise<MemberPlace | null> {
    try {
      // Plafonnée comme map_me : à froid, la médiane d'un gros réseau prend quelques secondes.
      const result = await transactionGraph(async (client) => {
        await client.query(`SET LOCAL statement_timeout = ${MEMBER_PLACE_TIMEOUT_MS}`)
        return client.query<{ source: string; community: number | string | null; sub_community: string | null }>(
          `SELECT source, community, sub_community FROM network.member_place($1::uuid)`,
          [userId],
        )
      })
      const row = result.rows[0]
      const community = Number(row?.community ?? NaN)
      if (!row || !Number.isInteger(community) || !isMemberPlaceSource(row.source)) return null
      const sub = row.source !== 'median' && row.sub_community && /^\d{1,4}\.\d{1,4}$/.test(row.sub_community) ? row.sub_community : null
      return { source: row.source, community, sub }
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))
      logger.logError('Repository', 'pgViewerCommunityRepository.memberPlace', err, userId)
      throw err
    }
  },

  /** Ma communauté (pastilles du feed) : celle de ma place (185), masquée comprise ; null sans place. */
  async resolveViewerCommunity(userId: string): Promise<number | null> {
    return (await this.memberPlace(userId))?.community ?? null
  },
}
