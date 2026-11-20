import logger from '../log_utils'
import { pgVideoAuthorRepository } from '../repositories/network/pg-video-author-repository'

export type PublicAccountChannel = { channel_id: string; title: string | null; description?: string | null }

const NONE: ReadonlyMap<string, PublicAccountChannel[]> = new Map()

/**
 * Les chaînes YouTube des personnes morales parmi ces comptes X (094), par id X, en UN appel —
 * pour des lignes déjà servies (Relations, recherche, comptes influents). Un id X qui n'est pas
 * celui d'une personne morale à chaîne n'a rien. Jamais bloquant.
 */
export async function youtubeChannelsOf(
  userId: string,
  twitterIds: readonly string[],
  caller: string,
): Promise<ReadonlyMap<string, PublicAccountChannel[]>> {
  const ids = [...new Set(twitterIds)]
  if (ids.length === 0) return NONE
  try {
    const channels = new Map<string, PublicAccountChannel[]>()
    for (const { twitter_id, channel_id, title, description } of await pgVideoAuthorRepository.findChannelsByTwitterIds(ids)) {
      channels.set(twitter_id, [...(channels.get(twitter_id) ?? []), { channel_id, title, description }])
    }
    return channels
  } catch (error) {
    logger.logWarning('Service', caller, 'YouTube channels unavailable, served without them', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return NONE
  }
}
