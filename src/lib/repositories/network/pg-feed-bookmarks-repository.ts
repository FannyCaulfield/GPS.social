import { queryNetwork } from '../../database'
import type { BookmarkNetworkStatus, BookmarkPlatform } from '../../types/feedBookmarks'

/**
 * network.feed_bookmarks (migration 167, 26/11/2026) : les signets posés depuis l'app, toujours
 * gardés ici, avec ce qu'il en est sur le réseau. Jamais le texte du post.
 * État : docs/etat/ETAT_signets.md.
 */
export interface DBFeedBookmark {
  user_id: string
  uri: string
  platform: BookmarkPlatform
  url: string | null
  cid: string | null
  author: string | null
  network_status: BookmarkNetworkStatus
  network_error: string | null
  created_at: Date
  updated_at: Date
}

export interface FeedBookmarkWrite {
  userId: string
  uri: string
  platform: BookmarkPlatform
  url: string | null
  cid: string | null
  author: string | null
  status: BookmarkNetworkStatus
  error: string | null
}

const COLUMNS = 'user_id, uri, platform, url, cid, author, network_status, network_error, created_at, updated_at'

export const pgFeedBookmarksRepository = {
  async get(userId: string, uri: string): Promise<DBFeedBookmark | null> {
    const result = await queryNetwork<DBFeedBookmark>(
      `SELECT ${COLUMNS} FROM network.feed_bookmarks WHERE user_id = $1::uuid AND uri = $2`,
      [userId, uri]
    )
    return result.rows[0] ?? null
  },

  /**
   * Un signet déjà gardé garde sa date ; l'état de l'envoi est remplacé ; l'adresse, le `cid` et
   * l'auteur ne sont remplacés que par une valeur connue.
   */
  async upsert(row: FeedBookmarkWrite): Promise<DBFeedBookmark> {
    const result = await queryNetwork<DBFeedBookmark>(
      `INSERT INTO network.feed_bookmarks (user_id, uri, platform, url, cid, author, network_status, network_error)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id, uri) DO UPDATE SET
         url = COALESCE(EXCLUDED.url, network.feed_bookmarks.url),
         cid = COALESCE(EXCLUDED.cid, network.feed_bookmarks.cid),
         author = COALESCE(EXCLUDED.author, network.feed_bookmarks.author),
         network_status = EXCLUDED.network_status,
         network_error = EXCLUDED.network_error,
         updated_at = now()
       RETURNING ${COLUMNS}`,
      [row.userId, row.uri, row.platform, row.url, row.cid, row.author, row.status, row.error]
    )
    return result.rows[0]
  },

  /** Rend la ligne effacée (null : il n'y en avait pas). */
  async remove(userId: string, uri: string): Promise<DBFeedBookmark | null> {
    const result = await queryNetwork<DBFeedBookmark>(
      `DELETE FROM network.feed_bookmarks WHERE user_id = $1::uuid AND uri = $2 RETURNING ${COLUMNS}`,
      [userId, uri]
    )
    return result.rows[0] ?? null
  },

  /** Pour une page de feed : les signets de la personne parmi ces posts (et leurs jumeaux). */
  async listForUris(userId: string, uris: string[]): Promise<string[]> {
    if (uris.length === 0) return []
    const result = await queryNetwork<{ uri: string }>(
      `SELECT uri FROM network.feed_bookmarks WHERE user_id = $1::uuid AND uri = ANY($2::text[])`,
      [userId, uris]
    )
    return result.rows.map((row) => row.uri)
  },

  /**
   * La liste des Réglages, du plus récent au plus ancien ; curseur = (date, uri) du dernier rendu.
   * `limit + 1` lignes pour savoir s'il y a une suite.
   */
  async page(userId: string, limit: number, after: { at: string; uri: string } | null): Promise<DBFeedBookmark[]> {
    const result = await queryNetwork<DBFeedBookmark>(
      `SELECT ${COLUMNS} FROM network.feed_bookmarks
       WHERE user_id = $1::uuid
         AND ($2::timestamptz IS NULL OR (created_at, uri) < ($2::timestamptz, $3::text))
       ORDER BY created_at DESC, uri DESC
       LIMIT $4`,
      [userId, after?.at ?? null, after?.uri ?? '', limit + 1]
    )
    return result.rows
  },

  /** Signets en attente d'envoi, par réseau. */
  async pendingCounts(userId: string, statuses: readonly BookmarkNetworkStatus[]): Promise<Record<string, number>> {
    const result = await queryNetwork<{ platform: string; count: string }>(
      `SELECT platform, count(*)::text AS count FROM network.feed_bookmarks
       WHERE user_id = $1::uuid AND network_status = ANY($2::text[])
       GROUP BY platform`,
      [userId, [...statuses]]
    )
    return Object.fromEntries(result.rows.map((row) => [row.platform, Number(row.count)]))
  },

  /** Les plus anciens signets en attente d'un réseau, pour les rejouer par lot. */
  async pendingFor(userId: string, platform: BookmarkPlatform, statuses: readonly BookmarkNetworkStatus[], limit: number): Promise<DBFeedBookmark[]> {
    const result = await queryNetwork<DBFeedBookmark>(
      `SELECT ${COLUMNS} FROM network.feed_bookmarks
       WHERE user_id = $1::uuid AND platform = $2 AND network_status = ANY($3::text[])
       ORDER BY created_at ASC
       LIMIT $4`,
      [userId, platform, [...statuses], limit]
    )
    return result.rows
  },
}
