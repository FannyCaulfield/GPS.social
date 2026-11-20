/**
 * Liker et partager un post du feed (F10) — types partagés entre les routes
 * POST /api/contents/like, POST /api/contents/repost et l'écran (F7).
 */

export const FEED_PLATFORMS = ['bluesky', 'mastodon'] as const
export type FeedPlatform = (typeof FEED_PLATFORMS)[number]

export const FEED_ACTIONS = ['like', 'repost'] as const
export type FeedAction = (typeof FEED_ACTIONS)[number]

/** Corps des deux routes. `uri` = celui du post (ou de son `twin`) dans GET /feed. */
export interface FeedActionRequest {
  platform: FeedPlatform
  uri: string
  /** true : retirer le like / le partage. */
  undo?: boolean
}

/** L'état APRÈS l'action, tel que le réseau l'a confirmé. */
export interface FeedLikeResponse {
  platform: FeedPlatform
  uri: string
  liked: boolean
}

export interface FeedRepostResponse {
  platform: FeedPlatform
  uri: string
  reposted: boolean
}

/** Ce que la personne a fait depuis l'app sur un post (table network.feed_actions). */
export interface FeedActionState {
  liked: boolean
  reposted: boolean
}
