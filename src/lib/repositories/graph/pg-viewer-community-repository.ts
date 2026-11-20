/**
 * Communauté d'une personne dans la version en cours du graphe (vue `graph.graph_current`, 071),
 * indexé par identifiant X. La liste des communautés : le catalogue (`communityCatalogService`, C6).
 *
 * Trois chemins, du plus direct au moins direct — les mêmes que le worker quand il envoie la
 * communauté au service feed (`fetchMemberCommunities`, openportability-worker/src/feedIngest/
 * payload.ts), pour que l'app et le service donnent la même réponse :
 *  1. le compte X lié ;
 *  2. le compte X de l'identité du compte Bluesky lié ;
 *  3. le compte X de l'identité du compte Mastodon lié (identifiant ET instance : les identifiants
 *     numériques se répètent d'une instance à l'autre).
 * Sans pont vers un compte X du graphe : null.
 * Écart avec le worker (06/10) : sa requête ne prend que les identifiants X de 18 chiffres au
 * plus, donc aucun compte créé depuis mi-2018 ; celle-ci en accepte 19.
 *
 * Repris de `feature/content-algo-lab` SANS sous-communauté : la colonne n'existe pas en base et
 * n'est pas créée (pas de sous-communautés en v1).
 */
import { queryGraph } from '@/lib/database'
import logger from '@/lib/log_utils'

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

  async resolveViewerCommunity(userId: string): Promise<number | null> {
    try {
      const result = await queryGraph<{ community: number | string | null }>(
        `WITH candidates AS (
           SELECT sa.provider_account_id AS twitter_id, 1 AS priority
           FROM "next-auth".social_accounts sa
           WHERE sa.user_id = $1::uuid
             AND sa.provider = 'twitter'

           UNION ALL

           SELECT twitter_pa.platform_account_id, 2
           FROM "next-auth".social_accounts sa
           INNER JOIN identity.platform_accounts own_pa
                   ON own_pa.platform = 'bluesky'
                  AND own_pa.platform_account_id = sa.provider_account_id
           INNER JOIN identity.platform_accounts twitter_pa
                   ON twitter_pa.identity_id = own_pa.identity_id
                  AND twitter_pa.platform = 'twitter'
                  AND twitter_pa.platform_instance = ''
           WHERE sa.user_id = $1::uuid
             AND sa.provider = 'bluesky'

           UNION ALL

           SELECT twitter_pa.platform_account_id, 3
           FROM "next-auth".social_accounts sa
           INNER JOIN identity.platform_accounts own_pa
                   ON own_pa.platform = 'mastodon'
                  AND own_pa.platform_account_id = sa.provider_account_id
                  AND own_pa.platform_instance = COALESCE(sa.instance, '')
           INNER JOIN identity.platform_accounts twitter_pa
                   ON twitter_pa.identity_id = own_pa.identity_id
                  AND twitter_pa.platform = 'twitter'
                  AND twitter_pa.platform_instance = ''
           WHERE sa.user_id = $1::uuid
             AND sa.provider = 'mastodon'
         )
         SELECT gn.community
         FROM candidates c
         -- CASE et pas un filtre à part : le planificateur peut évaluer le cast avant un WHERE,
         -- et un identifiant non numérique ferait échouer toute la requête.
         -- 19 chiffres acceptés jusqu'à 8999… : les comptes X créés depuis mi-2018 ont un
         -- identifiant à 19 chiffres, et un bigint s'arrête à 9223372036854775807.
         INNER JOIN graph.graph_current gn
                 ON gn.id = CASE WHEN c.twitter_id ~ '^([0-9]{1,18}|[1-8][0-9]{18})$' THEN c.twitter_id::bigint END
         WHERE gn.community IS NOT NULL
         ORDER BY c.priority ASC
         LIMIT 1`,
        [userId],
      )

      const community = Number(result.rows[0]?.community ?? NaN)
      return Number.isInteger(community) ? community : null
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))
      logger.logError('Repository', 'pgViewerCommunityRepository.resolveViewerCommunity', err, userId)
      throw err
    }
  },
}
