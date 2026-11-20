import { pgFeedReportsRepository } from '../repositories/network/pg-feed-reports-repository'
import type { FeedReadPlatform } from '../types/feed'
import { cleanReportComment, feedReportTarget, type FeedReportReason } from '../v3/feedReport'
import { notifyFeedReport } from './feedReportNotifier'

/**
 * Signaler un post d'un feed (F15 C2a). La ligne de network.feed_reports est écrite d'abord ;
 * le mail et le message Telegram partent ensuite, sans être attendus. Un post déjà signalé par
 * la même personne : rien de plus n'est écrit ni envoyé.
 */
export const feedReportService = {
  /** `true` : un signalement a été créé ; `false` : la personne avait déjà signalé ce post. */
  async report(userId: string, platform: FeedReadPlatform, uri: string, reason: FeedReportReason, rawComment?: string): Promise<boolean> {
    const { postUrl, author } = feedReportTarget(platform, uri)
    const comment = cleanReportComment(rawComment)
    const id = await pgFeedReportsRepository.create({ userId, platform, uri, postUrl, author, reason, comment })
    if (id === null) return false

    // Jamais bloquant : la réponse n'attend ni le SMTP ni Telegram (`notifyFeedReport` ne rejette pas).
    void notifyFeedReport({ id, platform, uri, postUrl, author, reason, comment })
    return true
  },

  /** Ceux de ces `uri` (posts et jumeaux d'une page de feed) que la personne a signalés. */
  async reportedAmong(userId: string, uris: string[]): Promise<Set<string>> {
    return new Set(await pgFeedReportsRepository.listReportedUris(userId, uris))
  },

  /** Ceux de ces `uri` que quelqu'un a signalés (signalements rejetés exclus). */
  async reportedByAnyoneAmong(uris: string[]): Promise<Set<string>> {
    return new Set(await pgFeedReportsRepository.listReportedByAnyone(uris))
  },
}
