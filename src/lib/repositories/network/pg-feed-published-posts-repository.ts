import { queryNetwork } from '../../database'
import type { FeedPlatform } from '../../types/feedActions'

/**
 * network.feed_published_posts (migration 119) : les posts publiés depuis l'onglet Feeds (bouton
 * +), pour la recherche — 04/11/2026. Jamais le texte ni les images ; sans purge ;
 * supprimés avec le compte.
 */
export const pgFeedPublishedPostsRepository = {
  /**
   * Une même rédaction rejouée (même `composeId`) n'écrit pas une deuxième ligne. `replyRoot` : une
   * réponse, le post de son fil (170, 27/11) ; sans la colonne (170 pas appliquée), la ligne
   * s'écrit sans elle.
   */
  async record(userId: string, platform: FeedPlatform, uri: string | null, url: string | null, images: number, composeId: string, replyRoot: string | null = null): Promise<void> {
    if (replyRoot) {
      try {
        await queryNetwork(
          `INSERT INTO network.feed_published_posts (user_id, platform, uri, url, images, compose_id, reply_root)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id, platform, compose_id) DO NOTHING`,
          [userId, platform, uri, url, images, composeId, replyRoot]
        )
        return
      } catch (error) {
        // 42703 : colonne absente (170 pas appliquée) → la trace d'avant.
        if ((error as { code?: unknown } | null)?.code !== '42703') throw error
      }
    }
    await queryNetwork(
      `INSERT INTO network.feed_published_posts (user_id, platform, uri, url, images, compose_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, platform, compose_id) DO NOTHING`,
      [userId, platform, uri, url, images, composeId]
    )
  },
}
