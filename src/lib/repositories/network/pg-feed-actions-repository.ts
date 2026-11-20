import { queryNetwork } from '../../database'
import type { FeedAction, FeedPlatform } from '../../types/feedActions'

/**
 * network.feed_actions (migration 058) : les likes et partages faits depuis l'app sur les posts
 * du feed. On n'y trouve PAS ce qui a été fait directement sur le réseau (décidé le 06/10/2026).
 */
export interface DBFeedAction {
  user_id: string
  uri: string
  action: FeedAction
  platform: FeedPlatform
  /** at-uri de l'enregistrement Bluesky créé ; null pour Mastodon. */
  record_uri: string | null
  created_at: Date
}

export const pgFeedActionsRepository = {
  async get(userId: string, uri: string, action: FeedAction): Promise<DBFeedAction | null> {
    const result = await queryNetwork<DBFeedAction>(
      `SELECT user_id, uri, action, platform, record_uri, created_at
       FROM network.feed_actions
       WHERE user_id = $1::uuid AND uri = $2 AND action = $3`,
      [userId, uri, action]
    )
    return result.rows[0] ?? null
  },

  /** Une action déjà notée garde sa date ; son `record_uri` n'est remplacé que par une valeur connue. */
  async record(userId: string, platform: FeedPlatform, uri: string, action: FeedAction, recordUri: string | null): Promise<void> {
    await queryNetwork(
      `INSERT INTO network.feed_actions (user_id, uri, action, platform, record_uri)
       VALUES ($1::uuid, $2, $3, $4, $5)
       ON CONFLICT (user_id, uri, action)
       DO UPDATE SET record_uri = COALESCE(EXCLUDED.record_uri, network.feed_actions.record_uri)`,
      [userId, uri, action, platform, recordUri]
    )
  },

  async remove(userId: string, uri: string, action: FeedAction): Promise<void> {
    await queryNetwork(
      `DELETE FROM network.feed_actions WHERE user_id = $1::uuid AND uri = $2 AND action = $3`,
      [userId, uri, action]
    )
  },

  /**
   * Efface les actions de la personne plus vieilles que `days` jours (13/11/2026 : la table
   * ne sert qu'à colorer ♡ ↻ ; l'historique est dans network.member_history, 136). Les comptes
   * inactifs : `network.purge_feed_actions()`, par cron.
   */
  async purgeOlderThan(userId: string, days: number): Promise<number> {
    const result = await queryNetwork(
      `DELETE FROM network.feed_actions
       WHERE user_id = $1::uuid AND created_at < now() - make_interval(days => $2::int)`,
      [userId, days]
    )
    return result.rowCount ?? 0
  },

  /** Pour une page de feed : ce que la personne a fait sur ces posts (et leurs jumeaux). */
  async listForUris(userId: string, uris: string[]): Promise<Array<Pick<DBFeedAction, 'uri' | 'action'>>> {
    if (uris.length === 0) return []
    const result = await queryNetwork<Pick<DBFeedAction, 'uri' | 'action'>>(
      `SELECT uri, action
       FROM network.feed_actions
       WHERE user_id = $1::uuid AND uri = ANY($2::text[])`,
      [userId, uris]
    )
    return result.rows
  },
}
