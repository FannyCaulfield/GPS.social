import { queryNetwork } from '../../database'
import type { FeedPlatform } from '../../types/feedActions'

/**
 * network.feed_published_posts (migration 119) : les posts publiés depuis l'onglet Feeds (bouton
 * +), pour la recherche — 04/11/2026. Jamais le texte ni les images ; sans purge ;
 * supprimés avec le compte.
 */
export const pgFeedPublishedPostsRepository = {
  /** Une même rédaction rejouée (même `composeId`) n'écrit pas une deuxième ligne. */
  async record(userId: string, platform: FeedPlatform, uri: string | null, url: string | null, images: number, composeId: string): Promise<void> {
    await queryNetwork(
      `INSERT INTO network.feed_published_posts (user_id, platform, uri, url, images, compose_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, platform, compose_id) DO NOTHING`,
      [userId, platform, uri, url, images, composeId]
    )
  },
}
