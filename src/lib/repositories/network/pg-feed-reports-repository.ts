import { queryNetwork } from '../../database'
import type { FeedReadPlatform } from '../../types/feed'
import type { FeedReportReason } from '../../v3/feedReport'

/**
 * network.feed_reports (migration 061) : les signalements de posts des feeds. Un signalement par
 * personne et par post ; `id` est le numéro du signalement (mail, Telegram).
 */
export interface NewFeedReport {
  userId: string
  platform: FeedReadPlatform
  uri: string
  postUrl: string
  author: string
  reason: FeedReportReason
  comment: string | null
}

export const pgFeedReportsRepository = {
  /** Le numéro du signalement créé, ou null si la personne avait déjà signalé ce post. */
  async create(report: NewFeedReport): Promise<number | null> {
    const result = await queryNetwork<{ id: string }>(
      `INSERT INTO network.feed_reports (reporter_user_id, platform, uri, post_url, author, reason, comment)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (reporter_user_id, uri) DO NOTHING
       RETURNING id`,
      [report.userId, report.platform, report.uri, report.postUrl, report.author, report.reason, report.comment]
    )
    const id = result.rows[0]?.id
    return id === undefined ? null : Number(id)
  },

  /** Pour une page de feed : ceux de ces posts (et de leurs jumeaux) que la personne a signalés. */
  async listReportedUris(userId: string, uris: string[]): Promise<string[]> {
    if (uris.length === 0) return []
    const result = await queryNetwork<{ uri: string }>(
      `SELECT uri
       FROM network.feed_reports
       WHERE reporter_user_id = $1::uuid AND uri = ANY($2::text[])`,
      [userId, uris]
    )
    return result.rows.map((row) => row.uri)
  },

  /**
   * Ceux de ces posts (et de leurs jumeaux) que QUELQU'UN a signalés, quel qu'il soit — pour ne
   * jamais mettre en avant un post signalé (fiche d'une communauté). Un signalement rejeté ne
   * compte pas. Pas d'index sur `uri` seul : la table est petite, à remesurer si elle grossit.
   */
  async listReportedByAnyone(uris: string[]): Promise<string[]> {
    if (uris.length === 0) return []
    const result = await queryNetwork<{ uri: string }>(
      `SELECT DISTINCT uri
       FROM network.feed_reports
       WHERE uri = ANY($1::text[]) AND status <> 'rejected'`,
      [uris]
    )
    return result.rows.map((row) => row.uri)
  },
}
